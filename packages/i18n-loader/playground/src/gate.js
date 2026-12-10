/**
 * gate —— 单请求粒度的时序闸门。
 *
 * 为什么不复用 mock 后端的 delayMs：那个开关（vite.config.mts）是**全局统一**的，
 * 一开全部请求都慢，造不出「wallet/th 这一次卡住、其余照常」的真实竞态 ——
 * 而「A 还没回来就切到 B」正是要靠这种不对称才能复现。
 *
 * 桶走的是 import.meta.glob 的本地 chunk，不经过网络层，所以闸门只能架在
 * files 的 loader 外面：createLocalBucketRuntime 拿到的每个 loader 都被 wrap 一层。
 */
export function createGate() {
  /** @type {{pattern:string, kind:'delay'|'fail'|'hold', ms?:number, resolve?:Function}[]} */
  let rules = []
  let timeline = []
  let seq = 0
  const t0 = () => performance.now()
  let base = t0()

  const match = (path, pattern) => path.includes(pattern)
  const log = (event, path, extra = {}) =>
    timeline.push({ seq: ++seq, at: +(t0() - base).toFixed(1), event, path, ...extra })

  return {
    /** 包住真实 loader；所有闸门逻辑都在这里生效 */
    wrap(path, loader) {
      return async () => {
        const rule = rules.find(r => match(path, r.pattern))
        log('start', path, rule ? { gated: rule.kind } : {})
        const started = t0()

        if (rule?.kind === 'fail') {
          log('fail', path, { by: 'gate' })
          throw new Error(`gate: ${path} 被注入失败`)
        }
        if (rule?.kind === 'hold') {
          // 卡住不返回，直到外部 release —— 构造「A 悬停时切到 B」
          await new Promise((res) => { rule.resolve = res })
          log('released', path)
        }
        if (rule?.kind === 'delay') await new Promise(r => setTimeout(r, rule.ms))

        const mod = await loader()
        const n = Object.keys(mod.default ?? mod ?? {}).length
        log('end', path, { ms: +(t0() - started).toFixed(1), keys: n })
        return mod
      }
    },

    /** 只让匹配 pattern 的那一次（那几次）请求延迟 ms */
    delay(pattern, ms) { rules.push({ pattern, kind: 'delay', ms }); return this },
    /** 让匹配的请求直接失败 —— 验「空包不入 loaded、下次会重试」 */
    fail(pattern) { rules.push({ pattern, kind: 'fail' }); return this },
    /** 卡住匹配的请求；返回 release()，调用后它才继续 */
    hold(pattern) {
      const rule = { pattern, kind: 'hold' }
      rules.push(rule)
      return () => { rules = rules.filter(r => r !== rule); rule.resolve?.() }
    },

    reset() { rules = []; timeline = []; seq = 0; base = t0() },
    get timeline() { return timeline },
    /** 某个 pattern 实际发起了几次（判去重/判重试用） */
    countStarts(pattern) { return timeline.filter(e => e.event === 'start' && match(e.path, pattern)).length },
  }
}
