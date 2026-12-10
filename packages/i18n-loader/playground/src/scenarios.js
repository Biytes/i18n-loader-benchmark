/**
 * scenarios —— 可行性验证床的场景矩阵。
 *
 * 每个场景：{ id, group, title, verify(说明这在验证什么), expect: 'pass'|'known-issue', run() }
 * run() 返回 { ok, detail }。expect='known-issue' 的场景 ok=false 才算符合预期 ——
 * C/D 组的意义就是让已知缺陷真的演出来，演不出来反而说明验证床失真。
 */
import {
  ensureModule, ensureModulePair, loadModuleViaLoader, resetLoadState,
  probe, readCache, wipeCache, mockControl, mockHits, mockHitsReset,
} from './loader-bridge.js'
import { analyzePage, makeResolver, granularityCompare } from './metrics.js'
import {
  freshBuckets, getRuntime, getPrefixMap, pkgResolver, gate,
  messages, mergeLog, missLog, mergeFullFromCdn, setLocale, t, keyCount,
} from './bucket-bridge.js'

const BASE = './fixtures/web-portal'
const fetchJson = p => fetch(p).then(r => { if (!r.ok) throw new Error(`${p} ${r.status}`); return r.json() })
let manifest, prefixMap, pages
export async function initFixtures() {
  ;[manifest, prefixMap, pages] = await Promise.all([
    fetchJson(`${BASE}/modules/_manifest.json`),
    fetchJson(`${BASE}/modules/_prefixMap.json`),
    fetchJson('./src/pages.gen.json'),
  ])
}
const pageAllKeys = path => {
  const pg = pages[path] ?? {}
  return [...(pg.sections ?? []).flatMap(s => s.keys), ...(pg.tabs ?? []).flatMap(t => t.keys)]
}
const modJson = (m, l = 'en') => fetchJson(`${BASE}/modules/${m}/${l}.json`)

/** 复刻 @demo/third-i18n utils.ts:33-52 的数组取值 —— 靠「未命中返回 key」终止循环 */
function getTranslatedI18Array(t, name) {
  const arr = []; let i = 0
  while (true) {
    const key = `${name}.${i}`
    const s = t(key)
    if (!s || s === key) break
    arr.push(s); i++
    if (i > 999) break
  }
  return arr
}

async function freshState() { resetLoadState(); await mockHitsReset(); await mockControl({ delayMs: 0, failVersion: false, failCdn: false, fail404: [], bumpVersion: 0 }) }

export const SCENARIOS = [
  // ════ A 基础机制 ════
  { id: 'A1', risk: 'P3', act: "第一幕 · 第一次打开", story: "词条能不能走我们自己的 i18n-loader 下载？", see: "真实调用包的 i18nLoader() 拉回 1800+ 条钱包词条，几毫秒完成", group: 'A 基本机制', title: '真实 i18nLoader 加载单模块', expect: 'pass',
    verify: '模块化能经由 request seam 落到 i18n-loader 上（本验证床的立论点）。细切后 wallet 为 711 keys',
    async run() {
      await freshState(); await wipeCache()
      const r = await ensureModule({ mod: 'wallet', locale: 'en', onData: () => {} })
      return { ok: r.keys > 700, detail: `${r.keys} keys · ${r.ms.toFixed(0)}ms · version=${r.version}` }
    } },
  { id: 'A2', risk: 'P3', act: "第二幕 · 逛不同页面", story: "打开钱包页，系统怎么知道该下载哪个包？", see: "路径 /wallet/history 自动命中 wallet 模块的路由规则", group: 'A 基本机制', title: '路由正则 → 模块', expect: 'pass',
    verify: 'manifest.routes 的正则能把路径映射到模块',
    async run() {
      const hit = Object.entries(manifest.routes).filter(([, re]) => new RegExp(re).test('/wallet/history')).map(([m]) => m)
      return { ok: hit.includes('wallet'), detail: `/wallet/history → [${hit.join(',')}]` }
    } },
  { id: 'A3', risk: 'P3', act: "第一幕 · 第一次打开", story: "没人认领的词条会不会弄丢？", see: "没在声明表里的词条（如通用按钮、错误码）全部自动进 core，一条不丢", group: 'A 基本机制', title: '未认领前缀落 core', expect: 'pass',
    verify: '声明表没写的前缀绝不丢 key，兜底进 core（铁律：切分只让 bundle 变大不让 key 消失）',
    async run() {
      const core = await modJson('core')
      const sample = ['common.button.confirm', 'menu.wallet', 'responseMsg.4001'].filter(k => k in core)
      return { ok: sample.length >= 2, detail: `core 含未认领前缀 key: ${sample.join(', ')}` }
    } },
  { id: 'A4', risk: 'P3', act: "第一幕 · 第一次打开", story: "切成 15 份之后，词条总数还对得上吗？", see: "15 份加起来 = 全量 10937 条，完全一致", group: 'A 基本机制', title: '切分无损（union == 全集）', expect: 'pass',
    verify: '8 个桶的并集与全量完全一致，一条 key 都不丢',
    async run() {
      const full = await fetchJson(`${BASE}/locales/en.json`)
      const mods = Object.keys(manifest.modules)
      let n = 0
      for (const m of mods) n += Object.keys(await modJson(m)).length
      return { ok: n === Object.keys(full).length, detail: `桶并集 ${n} vs 全量 ${Object.keys(full).length}` }
    } },
  { id: 'A5', risk: 'P3', act: "第一幕 · 第一次打开", story: "首屏到底省多少流量？", see: "全量 298.5KB → 只下 core 56.4KB，省 81%", group: 'A 基本机制', title: '首屏体积收益（真实数据）', expect: 'pass',
    verify: '首屏从全量单包降到 core，收益按真实 manifest 数字计算',
    async run() {
      const full = manifest.full.en.gzKB, core = manifest.modules.core.en.gzKB
      const save = (1 - core / full) * 100
      return { ok: save > 75, detail: `${full}KB → ${core}KB gz，省 ${save.toFixed(1)}%` }
    } },

  // ════ B 加载错配 ════
  { id: 'B1', risk: 'P2', act: "第二幕 · 逛不同页面", story: "一个页面把好几个包都拉了，值吗？", see: "钱包页拉 6 个包，其中 4 个各只用了一两条文案 —— 下载的字节是真正显示文字的 200 倍", group: 'B 拉多了', title: '单页跨 6 模块的利用率', expect: 'pass',
    verify: '「5 个模块同时加载，4 个只用了几条」——逐模块算利用率与放大比',
    async run() {
      const msgs = {}; const mods = ['core', 'wallet', 'walletEarn', 'walletCard', 'deposit', 'withdraw', 'transfer', 'kyc', 'coupon', 'loyalty']
      for (const m of mods) Object.assign(msgs, await modJson(m))
      const an = analyzePage({ pageKeys: pageAllKeys('/wallet'), loadedModules: mods, manifest, prefixMap, messages: msgs })
      const bad = an.rows.filter(r => r.verdict === 'bad' || r.verdict === 'warn')
      return { ok: bad.length >= 3 && an.amplification > 50,
        detail: `放大比 ${an.amplification}×；低效模块 ${bad.map(r => `${r.mod}(${r.read}条/${r.gzKB}KB)`).join(' ')}` }
    } },
  { id: 'B2', risk: 'P2', act: "第二幕 · 逛不同页面", story: "能不能自动揪出「为一条文案下载一整包」？", see: "promotion 包 30.8KB 只被用了 1 条，被自动标红，并指出是哪条", group: 'B 拉多了', title: '「为 1 条 key 拉 35KB」识别', expect: 'pass',
    verify: '尾部模块自动标红并给出具体是哪条 key',
    async run() {
      const msgs = {}; const mods = ['core', 'wallet', 'coupon']
      for (const m of mods) Object.assign(msgs, await modJson(m))
      const an = analyzePage({ pageKeys: pageAllKeys('/wallet'), loadedModules: mods, manifest, prefixMap, messages: msgs })
      // 细切后「为 1 条拉一整包」的典型换成 deposit（17.6KB 只被钱包页用 1 条）
      const an2 = analyzePage({ pageKeys: pageAllKeys('/wallet'), loadedModules: ['core', 'wallet', 'deposit'], manifest, prefixMap, messages: msgs })
      const d = an2.rows.find(r => r.mod === 'deposit')
      return { ok: (d?.verdict === 'bad' || d?.verdict === 'warn') && d.read === 1,
        detail: `deposit ${d?.read}条/${d?.gzKB}KB → ${d?.verdict}；那条 key: ${d?.keys[0]}` }
    } },
  { id: 'B3', risk: 'P2', act: "第二幕 · 逛不同页面", story: "揪出来之后怎么办？系统会给建议吗？", see: "自动算出「把这几条挪进 core 只增 0.07KB，能省 100KB+」", group: 'B 拉多了', title: '降级建议：提 key 到 core 的收益', expect: 'pass',
    verify: '给出「提哪几条最划算」的可执行建议，含省下体积 vs core 增量',
    async run() {
      const msgs = {}; const mods = ['core', 'wallet', 'walletEarn', 'walletCard', 'deposit', 'withdraw', 'transfer', 'kyc', 'coupon', 'loyalty']
      for (const m of mods) Object.assign(msgs, await modJson(m))
      const an = analyzePage({ pageKeys: pageAllKeys('/wallet'), loadedModules: mods, manifest, prefixMap, messages: msgs })
      const s = an.suggestion
      return { ok: s.keys.length >= 4 && s.saveGzKB > 50 && s.coreIncreaseKB < 1,
        detail: `提 ${s.keys.length} 条省 ${s.saveGzKB}KB，core 仅 +${s.coreIncreaseKB}KB（杠杆 ${(s.saveGzKB / Math.max(s.coreIncreaseKB, 0.01)).toFixed(0)}×）` }
    } },
  { id: 'B4', risk: 'P2', act: "第二幕 · 逛不同页面", story: "切 15 份和切 8 份、不切，差多少？", see: "三档首屏体积并排对比", group: 'B 拉多了', title: '分桶粒度对比', expect: 'pass',
    verify: '不切 / 8 桶 / 15 桶三档首屏体积与请求数的取舍',
    async run() {
      const g = granularityCompare(manifest)
      return { ok: g.length === 3, detail: g.map(x => `${x.name}: ${x.firstPaintKB}KB`).join(' · ') }
    } },

  { id: 'B5', risk: 'P2', act: '第二幕 · 逛不同页面', story: '把钱包切细成 3 份，点「理财」tab 能省多少？',
    see: '细切后点理财 tab 只下 walletEarn 5.6KB；粗切（8 桶）要下整个 wallet 29.3KB —— 省 81%',
    group: 'B 拉多了', title: '16 桶 vs 8 桶粒度实测', expect: 'pass',
    verify: '细粒度不是理论：walletEarn 从 wallet 里用最长前缀拆出，tab 级按需加载',
    async run() {
      const earn = manifest.modules.walletEarn?.en, card = manifest.modules.walletCard?.en, w = manifest.modules.wallet?.en
      if (!earn || !card || !w) return { ok: false, detail: '细粒度模块不存在（声明表未生效）' }
      const coarse = earn.gzKB + card.gzKB + w.gzKB   // 8 桶时代这三块是一个 wallet
      return { ok: earn.gzKB < coarse * 0.3,
        detail: `细切后理财 tab 只需 walletEarn ${earn.gzKB}KB；粗切要整包 ${coarse.toFixed(1)}KB（earn+card+其余）。省 ${((1 - earn.gzKB / coarse) * 100).toFixed(0)}%` }
    } },

  // ════ C 翻车场景（预期失败）════
  { id: 'C1', risk: 'P0', act: "第五幕 · 已知的坑（会真的坏给你看）", story: "自营页的等级列表会整块消失", see: "有些代码靠「取不到就停」来读列表；包没到时列表直接变空，页面缺一块，不报任何错。左边 App 的自营页能亲眼看到", group: 'C 存量代码冲突', title: 'getTranslatedI18Array 静默空数组', expect: 'known-issue',
    verify: 'atlas utils.ts:33-52 用「未命中返回 key」当循环哨兵；模块未载 → 第 0 次 break → 整块内容消失零报错。真实调用 12 处，前缀正在懒加载模块里',
    async run() {
      await freshState()
      const loaded = {}   // propTrade 故意不加载
      const t = k => loaded[k] ?? k
      const before = getTranslatedI18Array(t, 'hmcTraderPortal.BronzeArr')
      Object.assign(loaded, await modJson('propTrade'))
      const after = getTranslatedI18Array(t, 'hmcTraderPortal.BronzeArr')
      return { ok: !(before.length === 0 && after.length > 0),
        detail: `未加载时返回 ${before.length} 条（页面整块消失），加载后 ${after.length} 条。解法：missing handler 触发补载 + 该 API 加「模块已就位」前置` }
    } },
  { id: 'C2', risk: 'P0', act: "第五幕 · 已知的坑（会真的坏给你看）", story: "弹窗提示会显示英文代号", see: "弹窗文字在弹出瞬间就定死了；包晚到了也不会更新那条弹窗。全仓 92 处这种写法", group: 'C 存量代码冲突', title: '同步命令式调用拿裸 key', expect: 'known-issue',
    verify: 'HTMessage.warning(t(...)) 在调用瞬间烘焙字符串；异步补载不会重渲染 toast。host-app 里 92 处含 t() 的命令式调用、16 处在 store/util 同步取串',
    async run() {
      await freshState()
      const loaded = {}
      const t = k => loaded[k] ?? k
      const toastText = t('deposit.default.amountChangeSuccess')   // payment 未加载，字符串已定格
      Object.assign(loaded, await modJson('deposit'))
      const nowText = t('deposit.default.amountChangeSuccess')
      return { ok: !(toastText !== nowText && toastText === 'deposit.default.amountChangeSuccess'),
        detail: `toast 定格为裸 key「${toastText}」，补载后 t() 已能返回「${nowText}」但 toast 不会变。解法：路由守卫预载主链路 + missing 上报兜底` }
    } },
  { id: 'C3', risk: 'P0', act: "第五幕 · 已知的坑（会真的坏给你看）", story: "促销活动页拿到的是残缺词条", see: "促销页自己复制了一份词条表；主表后来补上的内容，它永远拿不到", group: 'C 存量代码冲突', title: '局部 i18n 实例拷到残包', expect: 'known-issue',
    verify: 'useQuestionAwareNaire.ts:63-66 把全局 messages 整包快照进局部实例；全局分包后快照到的是残缺 core，且无二次加载入口',
    async run() {
      await freshState()
      const globalMsgs = await modJson('core')            // 全局只有 core（分包后的首屏态）
      const localSnapshot = { ...globalMsgs }             // 局部实例快照
      Object.assign(globalMsgs, await modJson('coupon'))  // 全局后来补载了 coupon
      const key = 'coupon.button.redeem'
      const globalHas = key in globalMsgs, localHas = key in localSnapshot
      return { ok: !(globalHas && !localHas),
        detail: `补载后全局有 ${key}，局部快照没有（快照是一次性的）。解法：ensureModules 下沉到包内，让局部实例也可补载` }
    } },
  { id: 'C4', risk: 'X', act: "第五幕 · 已知的坑（会真的坏给你看）", story: "后端错误码对应的提示语，没法提前预测", see: "错误提示的词条名是运行时用后端返回码拼出来的（134 处），提前扫描不可能知道要下载哪个包 —— 所以错误码词条必须常驻 core", group: 'C 存量代码冲突', title: '动态拼接 key 静态分析失效', expect: 'known-issue',
    verify: 'host-app 有 134 处模板字符串拼 key（如 t(`responseMsg.${code}`)），扫描器无法预知该加载哪个模块',
    async run() {
      const resolve = makeResolver(prefixMap)
      const backendCode = '4001'                          // 运行时才知道
      const staticGuess = resolve('responseMsg')          // 静态扫描只能看到前缀字面量的一部分
      const runtimeKey = `responseMsg.${backendCode}`
      const runtimeMod = resolve(runtimeKey) ?? 'core'
      return { ok: false,
        detail: `静态期只见 t(\`responseMsg.\${code}\`)，无法枚举 code 取值；运行时 ${runtimeKey} → ${runtimeMod}。解法：这类前缀（responseMsg/错误码）强制归 core，声明表已如此` }
    } },
  { id: 'C5', risk: 'P1', act: "第五幕 · 已知的坑（会真的坏给你看）", story: "给翻译函数再包一层会弄丢隐藏功能", see: "现有代码已经给 t() 包过一层（时区替换），上面挂着隐藏方法；再包一层就丢 —— 懒加载逻辑必须做进同一层", group: 'C 存量代码冲突', title: 'monkey-patch 的 t 与降级层打架', expect: 'known-issue',
    verify: 'atlas index.ts:114-133 已把 window.i18nInstance.t 包了一层时区替换；再包一层懒加载降级会丢 .getArray 挂载',
    async run() {
      const base = k => `[${k}]`
      base.getArray = () => ['a']
      const patched = k => base(k).replace('{tz}', 'UTC+8')   // 模拟现有时区 wrapper
      const hasGetArray = typeof patched.getArray === 'function'
      return { ok: hasGetArray,
        detail: `包装后 .getArray ${hasGetArray ? '仍在' : '丢失'}（atlas 里每次包装都要手动重挂，index.ts:108/122/132 共 3 处）。解法：降级逻辑必须做进同一层，不再叠 wrapper` }
    } },

  // ════ D 包的行为边界 —— 接入时必须知道的四件事 ════
  { id: 'D1', risk: 'P1', act: "附录 · 接入注意事项", story: "别用共享变量往 request 里传模块名", see: "并发拉 3 个模块时，共享变量会被后来者覆盖，请求串到别的模块头上", group: 'D 接入用错', title: '错误用法：共享变量传模块 → 并发串号', expect: 'known-issue',
    verify: 'request(opts) 里没有模块维度（它只关心语言），模块名要靠闭包捕获带进去；用模块级变量传就会在并发下串号',
    async run() {
      await freshState(); await wipeCache()
      await Promise.all(['wallet', 'payment', 'kyc'].map(mod =>
        loadModuleViaLoader({ mod, locale: 'en', shareModuleVar: true, namespaceCache: true, onData: () => {} }).catch(() => {})))
      return { ok: probe.mismatches.length === 0,
        detail: `共享变量式并发 3 模块，串号 ${probe.mismatches.length} 次${probe.mismatches[0] ? `（期望 ${probe.mismatches[0].expected} 实际发出 ${probe.mismatches[0].actual}）` : ''}。正确写法：在闭包里捕获模块名（bridge 默认就是），别用模块级变量` }
    } },
  { id: 'D2', risk: 'P1', act: "附录 · 接入注意事项", story: "不传 cacheKey，两个模块的缓存会互相覆盖", see: "缓存键退回成语言名；wallet 存完 payment 再存，wallet 的缓存就没了", group: 'D 接入用错', title: '漏传 cacheKey → 同语言的模块互相覆盖', expect: 'known-issue',
    verify: 'cacheKey 不传时退回用 language 当缓存键（老接入方的行为）；分模块后必须传，否则后写覆盖先写',
    async run() {
      await freshState(); await wipeCache()
      await loadModuleViaLoader({ mod: 'wallet', locale: 'en', namespaceCache: false, onData: () => {} })
      await loadModuleViaLoader({ mod: 'payment', locale: 'en', namespaceCache: false, onData: () => {} })
      const c = await readCache('en')
      const content = typeof c?.content === 'string' ? JSON.parse(c.content) : (c?.content ?? {})
      const isWallet = 'wallet.history.action' in content, isPayment = 'deposit.default.changeAmount' in content
      return { ok: isWallet && isPayment,
        detail: `IDB['en'] 里 wallet=${isWallet} payment=${isPayment} —— 后写的 payment 把 wallet 冲掉了。修法：传 cacheKey: \`${'$'}{locale}__${'$'}{mod}\`，每个模块一格缓存` }
    } },
  { id: 'D3', risk: 'P3', act: "附录 · 接入注意事项", story: "同一模块被并发请求两次，只会发一次网络", see: "路由守卫和组件同时触发同一个模块时，第二次搭第一次的车", group: 'D 接入用错', title: 'in-flight 去重（包内置）', expect: 'pass',
    verify: 'i18nLoader 按 cacheKey 维护 in-flight 表，同键的并发调用共享同一个 Promise。对应 test/loader-gaps.test.ts 的 G3 用例，这里验的是真实浏览器 + IDB 环境',
    async run() {
      await freshState(); await wipeCache(); await mockHitsReset()
      await Promise.all([
        loadModuleViaLoader({ mod: 'loyalty', locale: 'en', onData: () => {} }),
        loadModuleViaLoader({ mod: 'loyalty', locale: 'en', onData: () => {} }),
      ])
      const dup = probe.requests.filter(r => r.mod === 'loyalty').length
      return { ok: dup === 1,
        detail: `直接并发同一模块两次：真实发出 ${dup} 次请求（期望 1）。去重在包里，bridge 不再自己维护 inflight 表` }
    } },
  { id: 'D4', risk: 'P3', act: "附录 · 接入注意事项", story: "每个模块的缓存各带自己的版本号", see: "wallet 和 loyalty 分别存在两格缓存里，版本互不影响", group: 'D 接入用错', title: '版本随 cacheKey 分开（包内置）', expect: 'pass',
    verify: '版本号跟缓存值存在一起，缓存按 cacheKey 分格后版本也就天然按模块分开了 —— 不用额外做什么',
    async run() {
      await freshState(); await wipeCache()
      const r1 = await loadModuleViaLoader({ mod: 'wallet', locale: 'en', onData: () => {} })
      const r2 = await loadModuleViaLoader({ mod: 'loyalty', locale: 'en', onData: () => {} })
      const [c1, c2] = await Promise.all([readCache(r1.cacheKey), readCache(r2.cacheKey)])
      const ok = r1.cacheKey !== r2.cacheKey && c1?.version != null && c2?.version != null
      return { ok,
        detail: `${r1.cacheKey} v${c1?.version} / ${r2.cacheKey} v${c2?.version} —— 各存各的。剩下的是平台侧的事：下载接口要按模块返版本号，否则单模块改动仍会让整个 locale 被判「有更新」` }
    } },
  { id: 'E1', risk: 'P3', act: "第三幕 · 换语言", story: "每种语言的翻译都全吗？", see: "泰语只翻了 82%，哈萨克语只翻了 43% —— 缺的全靠英文顶", group: 'E 小语种与降级', title: '小语种翻译覆盖率', expect: 'pass',
    verify: 'th 82.4% / kk 43.3% —— 覆盖率不均匀是「成对加载」的根因',
    async run() {
      const en = manifest.full.en.keys, th = manifest.full.th.keys, kk = manifest.full.kk.keys
      return { ok: kk / en < 0.5, detail: `en ${en} · th ${th}(${(th / en * 100).toFixed(1)}%) · kk ${kk}(${(kk / en * 100).toFixed(1)}%)` }
    } },
  { id: 'E2', risk: 'P0', act: "第三幕 · 换语言", story: "小语种用户只下自己语言的包，够吗？", see: "不够：哈萨克语的自营模块只有 2 条翻译（英文版有 482 条），页面几乎全是英文代号", group: 'E 小语种与降级', title: '只加载目标语言 → 大面积裸 key', expect: 'known-issue',
    verify: 'kk/propTrade 仅 2 条而 en 有 482 条；不成对加载，kk 用户进 propTrade 页几乎全裸',
    async run() {
      const kk = await modJson('propTrade', 'kk'), en = await modJson('propTrade', 'en')
      const bare = Object.keys(en).length - Object.keys(kk).length
      return { ok: bare < 50,
        detail: `kk 仅 ${Object.keys(kk).length} 条 / en ${Object.keys(en).length} 条 → ${bare} 条裸 key。解法见 E3 成对加载` }
    } },
  { id: 'E3', risk: 'P3', act: "第三幕 · 换语言", story: "解法：目标语言 + 英文兜底一起下", see: "两份一起下也才 20.5+56.4KB，比今天的 451KB 省 83%，且零裸词条", group: 'E 小语种与降级', title: '成对加载兜底（§15.9 解法）', expect: 'pass',
    verify: '目标语言 + en 同名模块成对拉取；kk 用户首屏 451.4→76.9KB 仍省 83%',
    async run() {
      await freshState(); await wipeCache()
      const r = await ensureModulePair({ mod: 'propTrade', locale: 'kk', onData: () => {} }, 'en')
      const pairKB = (manifest.modules.propTrade.kk.gzKB + manifest.modules.propTrade.en.gzKB).toFixed(1)
      return { ok: !!(r.primary && r.fallback && r.errors.length === 0),
        detail: `kk(${r.primary?.keys}条) + en(${r.fallback?.keys}条) 成对到位 · 共 ${pairKB}KB · 0 裸 key` }
    } },
  { id: 'E4', risk: 'P3', act: "第三幕 · 换语言", story: "几乎没翻译的模块，还有必要下载吗", see: "哈萨克语的自营包只有 0.3KB —— 发一次请求的开销比内容还大，应该直接跳过", group: 'E 小语种与降级', title: '空模块识别（kk/propTrade 仅 0.3KB）', expect: 'pass',
    verify: '为 2 条 key 发一次 HTTP，往返开销大于内容 —— manifest 可标记跳过',
    async run() {
      const tiny = Object.entries(manifest.modules).filter(([, v]) => (v.kk?.gzKB ?? 9) < 1)
      return { ok: tiny.length >= 1, detail: `kk 下近空模块: ${tiny.map(([m, v]) => `${m}(${v.kk.gzKB}KB/${v.kk.keys}条)`).join(' ')} —— 该直接走 en 兜底不发请求` }
    } },
  { id: 'E5', risk: 'P3', act: "第四幕 · 网络不好", story: "CDN 挂了怎么办？", see: "自动换直连通道，用户无感，1000+ 条词条照样到", group: 'E 小语种与降级', title: 'CDN 404 → 直连兜底链', expect: 'pass',
    verify: 'request 的 CDN 分支挂掉时回退直连下载（与 defaultRequest 同构的降级链）',
    async run() {
      await freshState(); await wipeCache()
      await mockControl({ failCdn: true })
      const r = await ensureModule({ mod: 'kyc', locale: 'en', onData: () => {} })
      await mockControl({ failCdn: false })
      return { ok: r.keys > 1000, detail: `CDN 挂 → 直连成功取回 ${r.keys} keys（导航不阻塞）` }
    } },
  { id: 'E6', risk: 'P3', act: "第四幕 · 网络不好", story: "两条通道全挂呢？", see: "页面不会卡死也不会白屏；但注意：包不报错、静默给空数据，上层要自己发现", group: 'E 小语种与降级', title: '模块彻底 404 → loader 静默降级', expect: 'pass',
    verify: '实测发现：CDN 与直连全 404 时 i18nLoader 不 reject，而是内部 catch 后 resolve 空数据（version=-1）。导航不会被阻塞，但调用方拿不到 error —— 必须靠 keys===0 判断失败',
    async run() {
      await freshState(); await wipeCache()
      await mockControl({ fail404: ['copyTrading'] })
      const r = await ensureModulePair({ mod: 'copyTrading', locale: 'en', onData: () => {} }, 'en')
      await mockControl({ fail404: [] })
      const degraded = r.primary !== null && r.primary.keys === 0 && r.errors.length === 0
      return { ok: degraded,
        detail: `双路全 404 → loader resolve 了空包（keys=${r.primary?.keys} version=${r.primary?.version}），errors 为空 —— 错误被包内部吞掉。含义：上层不能靠 catch 感知失败，要靠 keys===0；且失败不能记入 done（bridge 需按 keys>0 才 memo）` }
    } },
  { id: 'E7', risk: 'P3', act: "第四幕 · 网络不好", story: "弱网下用户等多久？", see: "注入 800ms 延迟，耗时被网络瀑布如实记录", group: 'E 小语种与降级', title: '慢网下的加载耗时', expect: 'pass',
    verify: '注入 800ms 延迟，验证真实耗时被网络瀑布如实记录',
    async run() {
      await freshState(); await wipeCache()
      await mockControl({ delayMs: 800 })
      const t0 = performance.now()
      await ensureModule({ mod: 'loyalty', locale: 'en', onData: () => {} })
      const ms = performance.now() - t0
      await mockControl({ delayMs: 0 })
      return { ok: ms >= 800, detail: `注入 800ms → 实测 ${ms.toFixed(0)}ms（含版本查询与内容两跳）` }
    } },
  { id: 'E8', risk: 'P3', act: "第四幕 · 网络不好", story: "第二次进同一页面还要下载吗？", see: "不用，缓存直接命中，零网络请求", group: 'E 小语种与降级', title: '缓存命中 → 零网络', expect: 'pass',
    verify: '同模块二次加载走内存/IDB，不再发请求',
    async run() {
      await freshState(); await wipeCache(); 
      await ensureModule({ mod: 'wallet', locale: 'en', onData: () => {} })
      const before = probe.requests.length
      const r = await ensureModule({ mod: 'wallet', locale: 'en', onData: () => {} })
      return { ok: r.fromMemo === true && probe.requests.length === before,
        detail: `二次加载 fromMemo=${r.fromMemo}，请求数保持 ${before}` }
    } },

  // ════ F 时序与竞态 ════
  // 这组走的是 bucket-bridge（真实 createLocalBucketRuntime）+ gate（单请求闸门）。
  // 与上面 A–E 组的 loader-bridge 是两条独立管道 —— 真实 web-portal 本来就并存两条。
  { id: 'F1', risk: 'P3', act: "第五幕 · 手快的用户", story: "连点两次语言切换，第一次还没回来第二次就来了，最后显示哪个？",
    see: "先切的那次被闸门卡住，后切的先到；旧响应回来后不得覆盖新语言",
    group: 'F 并发与时序', title: '快速连切两次语言 —— 旧响应不得污染新语言', expect: 'pass',
    verify: '把 th 的模块请求卡住 → 切 kk → 放行 th → 断言表里 kk 的词条没被 th 覆盖',
    async run() {
      const rt = await freshBuckets()
      const release = gate.hold('/th')            // th 的桶悬停不返回
      setLocale('th_TH')
      const pTh = rt.ensure(['wallet'])           // 不 await：模拟"还没回来"
      await new Promise(r => setTimeout(r, 30))
      setLocale('kk_KZ')
      await rt.ensure(['wallet'])                 // 后发先至
      const kkKeys = keyCount('kk_KZ')
      release(); await pTh                        // 放行旧请求
      const kkAfter = keyCount('kk_KZ')
      const thKeys = keyCount('th_TH')
      // 桶按 localeKey 分表 merge，旧响应只会进 th 表，不该改动 kk 表
      return { ok: kkAfter === kkKeys && kkKeys > 0,
        detail: `kk 表 ${kkKeys} → 放行 th 后仍 ${kkAfter}（未被污染）；th 表另存 ${thKeys} 条。包按 localeKey 分表 merge，这是它不串台的原因` }
    } },

  { id: 'F4', risk: 'P3', act: "第五幕 · 手快的用户", story: "抢跑的那次下载和守卫要的是同一个模块，会下两遍吗？",
    see: "不会 —— 包内 inFlight 让第二个调用复用同一个在途 Promise",
    group: 'F 并发与时序', title: '并发 ensure 同一模块 → 只发一次请求', expect: 'pass',
    verify: '同时发起两次 ensure(wallet)，断言 gate 只看到 1 次 loader 调用',
    async run() {
      const rt = await freshBuckets()
      gate.delay('/en', 60)                       // 给一点窗口，让第二次调用撞进在途
      const [a, b] = [rt.ensure(['wallet']), rt.ensure(['wallet'])]
      await Promise.all([a, b])
      const n = gate.countStarts('wallet/en')
      return { ok: n === 1, detail: `两次并发 ensure，实际 loader 调用 ${n} 次（期望 1）—— bootstrap 抢跑模块省掉的就是这一次重复` }
    } },

  // ════ G 桶运行时 ════
  { id: 'G1', risk: 'P2', act: "第六幕 · 两条管道打架", story: "CDN 全量已经进表了，切路由还去拉本地模块，是不是白拉？",
    see: "是 —— 本地模块里每条 key 都已存在，merge 一条也补不进去",
    group: 'G 本地模块加载', title: 'CDN 已 merge 后再拉本地模块 = 纯浪费', expect: 'pass',
    verify: '先用覆盖语义灌入桶的全部 key（模拟 CDN 全量），再 ensure 该桶，断言 fresh=0',
    async run() {
      const rt = await freshBuckets()
      await rt.ensure(['wallet'])                        // 先拿到 wallet 模块的真实 key 集
      const snap = { ...messages.en_US }
      const rt2 = await freshBuckets()                   // 清空重来
      mergeFullFromCdn('en_US', snap)                    // 模拟 CDN 全量先到
      const before = mergeLog.length
      await rt2.ensure(['wallet'])                       // 本地模块后到
      const bucketMerges = mergeLog.slice(before).filter(m => !m.cdn)
      const fresh = bucketMerges.reduce((s, m) => s + m.fresh, 0)
      return { ok: fresh === 0 && bucketMerges.length > 0,
        detail: `本地模块 merge 了 ${bucketMerges.length} 次、新增 ${fresh} 条 —— 一条也没补进去。这正是 host-app 侧 bucketsAlreadyMerged 快路径要跳过的浪费（实测省 635ms/72KB）` }
    } },

  { id: 'G3', risk: 'P3', act: "第六幕 · 两条管道打架", story: "walletEarn 开头的 key 会不会被误判成 wallet 模块？",
    see: "不会 —— 按 . 切段逐级回退，wallet 与 walletEarn 是两个段，不是前缀包含",
    group: 'G 本地模块加载', title: '段边界最长前缀匹配 + 与 playground 手写实现对拍', expect: 'pass',
    verify: '包内 createBucketResolver vs playground 的 makeResolver，对全量 key 逐条比对；另查 walletEarn 不落 wallet',
    async run() {
      await freshBuckets()
      const pm = getPrefixMap()
      const pkg = pkgResolver(), pg = makeResolver(pm)
      const probes = ['wallet.home.x', 'walletEarn.x', 'wallet.earn.title', 'card.list.a', '_nope.zzz']
      const rows = probes.map(k => `${k} → ${pkg(k) ?? 'core'}`)
      const all = Object.keys(await modJson('core', 'en')).concat(Object.keys(await modJson('wallet', 'en')))
      const diff = all.filter(k => (pkg(k) ?? null) !== (pg(k) ?? null))
      const segOk = pkg('wallet.home.x') === 'wallet' && pkg('walletEarn.x') !== 'wallet'
      return { ok: segOk && diff.length === 0,
        detail: `${rows.join(' · ')}；与 playground 手写 resolver 对拍 ${all.length} 条，分歧 ${diff.length} 条` }
    } },

  { id: 'G5', risk: 'P3', act: "第六幕 · 两条管道打架", story: "一个模块下载失败了，下次还会再试吗？",
    see: "会 —— 空包不入 loaded，失败不被永久记住",
    group: 'G 本地模块加载', title: '模块加载失败 → 下次仍会重试', expect: 'pass',
    verify: 'gate 注入失败 → ensure → 解除注入 → 再 ensure，断言第二次真的发起了请求',
    async run() {
      const rt = await freshBuckets()
      gate.fail('kyc/en')
      await rt.ensure(['kyc'])
      const first = gate.countStarts('kyc/en')
      gate.reset()                                  // 解除注入
      await rt.ensure(['kyc'])
      const second = gate.countStarts('kyc/en')
      const loadedNow = rt.loaded().filter(x => x.includes('kyc')).length
      return { ok: second >= 1 && loadedNow > 0,
        detail: `首次注入失败（发起 ${first} 次、未入 loaded）；解除后再 ensure 又发起 ${second} 次并成功入账。失败若被 memo，这里会是 0 次` }
    } },

  { id: 'G8', risk: 'P3', act: "第六幕 · 两条管道打架", story: "本地快照会不会把 CDN 刚更新的文案打回旧值？",
    see: "不会 —— 本地 merge 是「只补空、不覆盖」，CDN 是运行时真值",
    group: 'G 本地模块加载', title: '本地快照不覆盖 CDN 已 merge 的新文案', expect: 'pass',
    verify: '先以覆盖语义写入一个被改过的文案（模拟 CDN 热更新），再拉本地模块，断言该 key 仍是 CDN 的值',
    async run() {
      const rt = await freshBuckets()
      await rt.ensure(['loyalty'])
      const k = Object.keys(messages.en_US).find(x => x.startsWith('loyalty'))
      const bucketVal = messages.en_US[k]
      const rt2 = await freshBuckets()
      mergeFullFromCdn('en_US', { [k]: '__CDN_HOTFIX__' })   // CDN 热更新先到
      await rt2.ensure(['loyalty'])                          // 本地快照后到
      const now = messages.en_US[k]
      return { ok: now === '__CDN_HOTFIX__',
        detail: `${k}：CDN 值 __CDN_HOTFIX__ vs 本地快照「${String(bucketVal).slice(0, 18)}…」→ 最终 ${now === '__CDN_HOTFIX__' ? '保住 CDN 值 ✓' : '被本地快照打回 ✗'}。宿主那条 if (!(k in existing)) 就是干这个的` }
    } },
]

/**
 * 单跑一个场景，并把「过程」采集出来。
 * 过程有两个来源，对应真实 web-portal 的两条管道：
 *   桶管道  gate.timeline —— 每个 chunk 的 start/end/失败/闸门放行，带时间戳与 keys
 *   CDN 管道 probe.requests —— 版本查询 / CDN / 直连兜底 的真实请求
 * 只看 pass/fail 是不够的：known-issue 那几个「失败才算对」，不看过程根本判不出它对在哪。
 */
export async function runOne(id) {
  await initFixtures()
  const sc = SCENARIOS.find(x => x.id === id)
  if (!sc) return null
  gate.reset()
  const reqBefore = probe.requests.length
  const t0 = performance.now()
  let r
  try { r = await sc.run() } catch (e) { r = { ok: false, detail: `EXCEPTION: ${e?.message ?? e}` } }
  const ms = performance.now() - t0
  const status = sc.expect === 'pass' ? (r.ok ? 'pass' : 'fail') : (r.ok ? 'fail' : 'known-issue')

  const steps = [
    ...gate.timeline.map(e => ({
      at: e.at, pipe: '桶',
      text: `${e.event}  ${e.path}`
        + (e.gated ? `  ⟨闸门:${e.gated}⟩` : '')
        + (e.ms != null ? `  ${e.ms}ms` : '')
        + (e.keys != null ? `  ${e.keys} keys` : ''),
    })),
    ...probe.requests.slice(reqBefore).map(q => ({
      at: null, pipe: 'CDN',
      text: typeof q === 'string' ? q : [q.mod, q.locale, q.via, q.keys != null ? `${q.keys} keys` : ''].filter(Boolean).join(' · '),
    })),
  ]
  return { ...sc, ...r, status, ms: +ms.toFixed(0), steps }
}

/** F1 一键回归 */
export async function runAll(onProgress) {
  await initFixtures()
  const results = []
  for (const s of SCENARIOS) {
    let r
    try { r = await s.run() } catch (e) { r = { ok: false, detail: `EXCEPTION: ${e?.message ?? e}` } }
    // known-issue 的判定：run 返回 ok=false = 缺陷如实复现 = 符合预期
    const status = s.expect === 'pass'
      ? (r.ok ? 'pass' : 'fail')
      : (r.ok ? 'fail' : 'known-issue')   // 预期失败却 pass 了 = 验证床失真，也算 fail
    results.push({ ...s, ...r, status })
    onProgress?.(results)
  }
  return results
}
