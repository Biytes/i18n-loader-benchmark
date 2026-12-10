/**
 * loader-bridge —— 用真实 i18nLoader() 实现「按模块懒加载」，接线方式与生产一致。
 *
 * 本文件走的是包的真实调用路径（request seam + cacheKey），不是自己写的 fetch。
 * 所以在这里看到的每个行为，上线后都会原样发生。
 *
 * 曾经在这里做的三个变通已经不需要了 —— 对应缺陷已修进包（见 test/loader-gaps.test.ts）：
 *   · 缓存按模块隔离  →  cacheKey 参数（原来靠往 language 里塞 `en__wallet` 偷）
 *   · 并发去重        →  i18nLoader 内置 in-flight 表（原来在 bridge 里自己维护一张）
 *   · 版本按模块比对  →  随 cacheKey 天然分开
 *
 * 仍然保留的两个开关（namespaceCache / shareModuleVar）不是缺口，是**错误用法演示**：
 * 给接入的人看「不这么写会怎样」，由 scenarios.js 的 D 组场景驱动。
 */
import { i18nLoader, getCache, clearCache } from '@demo/i18n-loader'

const API = {
  version: '/mock-api/i18n/version',
  download: '/mock-api/i18n/download',
  cdn: '/mock-cdn',
}

/** 观测总线：所有场景断言都读这里，而不是读 UI 文本 */
export const probe = {
  requests: [],        // 每次真实发出的模块请求
  merges: [],          // 每次 mergeLocale 回调
  mismatches: [],      // G1：request 拿到的模块 !== 期望的模块
  cacheWrites: [],     // 写缓存记录，用于 G2 覆盖检测
  reset() { this.requests = []; this.merges = []; this.mismatches = []; this.cacheWrites = [] },
}

/** 缓存键：每个「语言 × 模块」一格。不传 cacheKey 时 loader 退回用 language 当键，同语言的模块会互相覆盖 */
export const cacheKeyOf = (locale, mod) => `${locale}__${mod}`

/** 空 fallbackLocales —— 本 bridge 的兜底走「成对加载」（见 §15.9），不用 loader 自带的 */
const NO_FALLBACK = {}

/**
 * 通过真实 i18nLoader 加载单个模块。
 *
 * @param {object}  o
 * @param {string}  o.mod          模块 id
 * @param {string}  o.locale       语言
 * @param {string}  o.dataset      web-portal | demo
 * @param {Function} o.onData      拿到词条后的回调
 * @param {boolean} o.namespaceCache  false=不传 cacheKey，演示同语言模块互相覆盖（错误用法）
 * @param {boolean} o.shareModuleVar  true=用共享变量传 module，演示并发下串号（错误用法）
 */
export function loadModuleViaLoader(o) {
  const { mod, locale, dataset = 'web-portal', onData, namespaceCache = true, shareModuleVar = false } = o

  // G1 复现开关：共享变量 vs 闭包捕获
  if (shareModuleVar) sharedCurrentModule = mod
  const captured = mod

  const ck = namespaceCache ? cacheKeyOf(locale, mod) : locale
  const t0 = performance.now()

  return i18nLoader({
    language: locale,
    cacheKey: ck,
    project: 'playground',
    brand: 'demo-brand',
    cacheType: 'indexedDB',
    requestTimeout: 15000,
    requestRetries: 1,
    openVisibilityChange: false,   // 关掉，否则切标签页会触发额外请求干扰计数

    // ── 唯一的落地入口：完全接管取词条
    request: async () => {
      // G1：opts 里没有 moduleName。朴素做法只能读外部变量 —— 并发时就会读到别人的
      const askFor = shareModuleVar ? sharedCurrentModule : captured
      if (askFor !== captured) {
        probe.mismatches.push({ expected: captured, actual: askFor, at: Date.now() })
      }

      const qs = `dataset=${dataset}&module=${askFor}&language=${locale}`
      const entry = { mod: askFor, locale, at: Date.now(), via: '?', version: '?' }
      probe.requests.push(entry)

      const vr = await fetch(`${API.version}?${qs}`).then(r => r.json())
      if (vr.code !== 200) throw new Error(`version service failed: ${vr.msg || vr.code}`)
      entry.version = vr.data.version

      // 走 CDN，挂了回退直连 —— 与 loader 的 defaultRequest 同构
      let content
      try {
        const cdn = await fetch(`${API.cdn}/${vr.data.filePath}`)
        if (!cdn.ok) throw new Error(`cdn ${cdn.status}`)
        content = await cdn.json()
        entry.via = 'CDN'
      } catch {
        const dl = await fetch(`${API.download}?${qs}`)
        if (!dl.ok) throw new Error(`download ${dl.status}`)
        content = await dl.json()
        entry.via = '直连兜底'
      }
      entry.keys = Object.keys(content).length
      return { content, version: vr.data.version }
    },

    mergeLocale: (lang, data) => {
      // language 现在是纯语言码，模块从闭包拿 —— 不必再从 language 里解码
      probe.merges.push({ mod: captured, keys: Object.keys(data).length, at: Date.now() })
      onData?.(captured, data)
    },

    fallbackLocales: NO_FALLBACK,
  }).then(r => ({
    mod: captured,
    locale,
    keys: Object.keys(r?.data ?? {}).length,
    version: r?.version,
    ms: performance.now() - t0,
    cacheKey: ck,
  }))
}

/** G1 演示用的共享变量 —— 故意做成模块级，就是要让并发写坏它 */
let sharedCurrentModule = null

// ────────────────────────────────────────────────────────────────
// 已完成缓存。飞行中的并发由 i18nLoader 内部去重，这里管的是「已经拉过的不再走一遍 loader」——
// 省掉一次版本查询往返，也是真实工程会做的事（loader 的缓存命中仍需查版本）。
// ────────────────────────────────────────────────────────────────
const done = new Map()      // cacheKey -> result

export function ensureModule(o) {
  const key = `${o.locale}::${o.mod}`
  if (done.has(key)) return Promise.resolve({ ...done.get(key), fromMemo: true })

  return loadModuleViaLoader(o)
    .then(r => {
      // E6 实测：i18nLoader 彻底失败时不 reject，而是 resolve 空包（version=-1）。
      // 空包不入 done，否则失败被永久 memo、不再重试 —— 正是 host-app loader.ts:21 的老毛病
      if (r.keys > 0) done.set(key, r)
      return r
    })
}

/**
 * 成对加载（plan §15.9）—— 小语种翻译不全，目标语言的模块必须和 fallback 语言的同名模块一起拉，
 * 否则缺失的 key 没有兜底，直接渲染裸 key。
 * 实测 kk 覆盖率仅 43.3%，kk/propTrade 只有 2 条而 en 有 482 条。
 */
export async function ensureModulePair(o, fallbackLocale = 'en') {
  const tasks = [ensureModule(o)]
  if (o.locale !== fallbackLocale) {
    tasks.push(ensureModule({ ...o, locale: fallbackLocale }))
  }
  // allSettled：任一失败都不能阻塞导航
  const rs = await Promise.allSettled(tasks)
  return {
    primary: rs[0].status === 'fulfilled' ? rs[0].value : null,
    fallback: rs[1]?.status === 'fulfilled' ? rs[1].value : null,
    errors: rs.filter(r => r.status === 'rejected').map(r => String(r.reason)),
  }
}

export function resetLoadState() {
  done.clear(); sharedCurrentModule = null; probe.reset()
}
export const loadedKeys = () => [...done.keys()]

// ── 缓存工具，供场景直接检查
export const readCache = key => getCache(key, 'indexedDB')
export const wipeCache = () => clearCache({ cacheType: 'indexedDB' })

/** 控制 mock 后端的故障注入 */
export const mockControl = patch =>
  fetch('/mock-api/__control', { method: 'POST', body: JSON.stringify(patch) }).then(r => r.json())
export const mockHits = () => fetch('/mock-api/__hits').then(r => r.json())
export const mockHitsReset = () => fetch('/mock-api/__hits', { method: 'DELETE' }).then(r => r.json())
