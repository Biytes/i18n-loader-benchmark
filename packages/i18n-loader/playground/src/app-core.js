/**
 * app-core —— 假 CP 后台的状态机。
 * 所有词条走真实 i18nLoader（见 loader-bridge），所有指标走 metrics。
 */
import { ensureModulePair, resetLoadState, probe, mockControl, mockHits, mockHitsReset, wipeCache } from './loader-bridge.js'
import { analyzePage, degradeLadder, makeResolver } from './metrics.js'

export const DATASETS = {
  'web-portal': { label: 'web-portal 真实数据', base: './fixtures/web-portal', locales: ['en', 'th', 'kk'] },
  'demo': { label: '轻量 demo 数据', base: './fixtures', locales: ['en', 'zh'] },
}

export const state = {
  dataset: 'web-portal',
  locale: 'en',
  fallbackLocale: 'en',
  route: '/',
  manifest: null,
  prefixMap: null,
  pages: null,
  messages: {},        // locale -> { key: text }
  loaded: {},          // `${locale}::${mod}` -> { keys, ms, gzKB }
  net: [],             // 网络瀑布
  logs: [],
  analysis: null,
  activeTab: null,
  slowMo: false,
  devMode: false,
  ops: [],             // 操作账本：每个用户操作一笔（v3 的主角）
  scriptRunning: null,
  mode: 'modular',     // modular=按需（最终效果） | legacy=老方案（一进来全量）
  toasts: [],
  usedLocales: new Set(),   // 本次会话用过的语言 —— 反事实账：老方案每种语言各付一次全量
}

const listeners = new Set()
export const onChange = fn => { listeners.add(fn); return () => listeners.delete(fn) }
const emit = () => listeners.forEach(f => f())

export function log(msg, cls = '') {
  state.logs.unshift({ msg, cls, ts: new Date().toLocaleTimeString('zh-CN', { hour12: false }) })
  if (state.logs.length > 120) state.logs.pop()
}

/** 模拟 vue-i18n 的 t()：目标语言 → fallback → 裸 key */
export function t(key) {
  const m = state.messages[state.locale]?.[key]
  if (m !== undefined) return m
  const f = state.messages[state.fallbackLocale]?.[key]
  if (f !== undefined) return f
  return key
}
/** 复刻 atlas utils.ts:33-52 的数组式取值 —— 靠「未命中返回 key」终止循环。
 *  模块未加载时第 0 次就 break → 静默空数组。这是 C1 翻车场景的页面级现场。 */
export function tArray(name) {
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

export const keyState = key =>
  state.messages[state.locale]?.[key] !== undefined ? 'hit'
    : state.messages[state.fallbackLocale]?.[key] !== undefined ? 'fallback' : 'missing'

const cfg = () => DATASETS[state.dataset]

export async function boot(dataset = state.dataset, locale = state.locale) {
  state.dataset = dataset; state.locale = locale
  state.usedLocales.add(locale)
  state.messages = {}; state.loaded = {}; state.net = []; state.analysis = null
  state.slowMo = false
  resetLoadState(); await mockHitsReset()
  // 故障注入活在 vite 进程里，页面刷新不会清 —— 不复位的话上次的 delayMs:800 会一直生效，
  // 而前端 slowMo 已归零，开关就开始骗人（表现为「越点越慢」但开关显示关闭）。
  // scenarios.js 的 freshState() 早就这么做了，boot 也该一致：干净起跑 = 连服务端状态一起清。
  await mockControl({ delayMs: 0, failVersion: false, failCdn: false, fail404: [], bumpVersion: 0 })

  const base = cfg().base
  const [manifest, prefixMap, pages] = await Promise.all([
    fetch(`${base}/modules/_manifest.json`).then(r => r.json()),
    fetch(`${base}/modules/_prefixMap.json`).then(r => r.json()),
    fetch('./src/pages.gen.json').then(r => r.json()).catch(() => null),
  ])
  state.manifest = manifest; state.prefixMap = prefixMap; state.pages = pages
  log(`数据集 ${cfg().label} · ${Object.keys(manifest.modules).length} 个模块 · 语言 ${locale}`, 'in')

  if (state.mode === 'legacy') {
    await recordOp('打开 App（老方案：首屏一次性全量）', async () => {
      const t0 = performance.now()
      const full = await fetch(`${cfg().base}/locales/${state.locale}.json`).then(r => r.json())
      state.messages[state.locale] = full
      const gzKB = state.manifest.full?.[state.locale]?.gzKB ?? 0
      state.loaded[`${state.locale}::__full`] = { keys: Object.keys(full).length, ms: performance.now() - t0, gzKB, fbGz: 0 }
      state.net.push({ mod: `全量 ${state.locale}.json`, locale: state.locale, ms: performance.now() - t0, gzKB, paired: false, at: Date.now() })
      log(`老方案：${Object.keys(full).length} keys · ${gzKB}KB gz 一次性进来`, 'wn')
      recompute()
    })
  } else {
    await recordOp('打开 App（首屏只下 core）', async () => {
      await loadModules(['core'], '首屏')
      recompute()
    })
  }
  await navigate(state.route)
}

/** 加载模块（成对：目标语言 + fallback 语言） */
export async function loadModules(mods, why) {
  if (state.mode === 'legacy') return   // 老方案：首屏已全量，之后永远 0 下载
  const need = mods.filter(m => !state.loaded[`${state.locale}::${m}`])
  if (!need.length) return
  for (const mod of need) {
    const t0 = performance.now()
    const r = await ensureModulePair(
      { mod, locale: state.locale, dataset: state.dataset, onData: (m, data) => {
          // 词条按 primary / fallback 两路分别归位，见下方循环；这里不做处理
        } },
      state.fallbackLocale,
    )
    // 把两份词条分别落到 messages[locale] 与 messages[fallback]
    let mergeMs = 0
    for (const [which, res] of [['primary', r.primary], ['fallback', r.fallback]]) {
      if (!res) continue
      const loc = which === 'primary' ? state.locale : state.fallbackLocale
      const data = await fetch(`${cfg().base}/modules/${mod}/${loc}.json`).then(x => x.ok ? x.json() : {})
      const tm = performance.now()
      state.messages[loc] = Object.assign(state.messages[loc] ?? {}, data)
      mergeMs += performance.now() - tm
    }
    const ms = performance.now() - t0
    const gzKB = state.manifest.modules[mod]?.[state.locale]?.gzKB ?? 0
    const fbGz = state.locale !== state.fallbackLocale
      ? (state.manifest.modules[mod]?.[state.fallbackLocale]?.gzKB ?? 0) : 0
    state.loaded[`${state.locale}::${mod}`] = { keys: r.primary?.keys ?? 0, ms, gzKB, fbGz, paired: fbGz > 0 }
    state.net.push({ mod, locale: state.locale, ms, mergeMs: +mergeMs.toFixed(1), gzKB: gzKB + fbGz, priKB: gzKB, fbKB: fbGz, paired: fbGz > 0, at: Date.now() })
    log(`✓ ${mod} ${r.primary?.keys ?? 0} keys · ${(gzKB + fbGz).toFixed(1)} KB gz${fbGz ? ` (含 ${state.fallbackLocale} 兜底 ${fbGz})` : ''} · ${ms.toFixed(0)}ms  <${why}>`, 'ok')
    if (r.errors.length) log(`✗ ${mod} 部分失败: ${r.errors[0]}`, 'wn')
  }
  emit()
}

/** 操作账本：把一次用户操作的全部下载聚合成一笔账 */
async function recordOp(label, fn) {
  const before = state.net.length
  const beforeReq = probe.requests.length
  const t0 = performance.now()
  await fn()
  const downloads = state.net.slice(before).map(n => ({ ...n }))
  const reqs = probe.requests.slice(beforeReq).map(r => ({ ...r }))
  // 请求明细挂到对应下载行（同模块可能两条：目标语言 + en 兜底）
  for (const d of downloads) d.reqs = reqs.filter(r => r.mod === d.mod)
  const totalKB = downloads.reduce((s, d) => s + d.gzKB, 0)
  // 错配警告内联到对应下载行（从刚算好的 analysis 取）
  for (const d of downloads) {
    const row = state.analysis?.rows?.find(r => r.mod === d.mod)
    if (row && (row.verdict === 'bad' || row.verdict === 'warn'))
      d.warnText = `只用了 ${row.read} 条`
    if (row && row.verdict === 'waste') d.warnText = '一条都没用'
  }
  const fullKB = state.manifest?.full?.[state.locale]?.gzKB ?? 0
  const cumKB = Object.values(state.loaded).reduce((s, x) => s + x.gzKB + (x.fbGz || 0), 0)
  // 阻塞分解：网络（守卫 await 的墙钟）+ 解析合并（主线程）；4G 折算 = KB×8÷1500kbps
  const mergeMs = +downloads.reduce((s, d) => s + (d.mergeMs ?? 0), 0).toFixed(1)
  const g4Ms = Math.round(totalKB * 8 / 1500 * 1000)
  state.ops.unshift({
    ts: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    label, downloads, totalKB: +totalKB.toFixed(1),
    totalMs: +(performance.now() - t0).toFixed(0),
    mergeMs, g4Ms,
    cacheHit: downloads.length === 0,
    cumKB: +cumKB.toFixed(1), fullKB,
    // 逐笔老方案对比：首笔付全款，之后每步 0（全款已付）
    legacyStepKB: state.ops.filter(o => !o.marker).length === 0 || label.includes('全量') ? fullKB : 0,
  })
  if (state.ops.length > 40) state.ops.pop()
  emit()
}

export function modulesForRoute(path) {
  const hits = Object.entries(state.manifest.routes ?? {})
    .filter(([, re]) => re && new RegExp(re).test(path)).map(([m]) => m)
  return hits
}

/** 页面（不含 tab）要读的全部 key */
export function pageKeys(path) {
  const page = state.pages?.[path]; if (!page) return []
  return (page.sections ?? []).flatMap(s => s.keys)
}

/** 页面真正要读的 key 分布在哪些模块 —— 这才是「应该加载什么」的真值 */
export function modulesForPageKeys(path) {
  const resolve = makeResolver(state.prefixMap)
  return [...new Set(pageKeys(path).map(k => resolve(k) ?? 'core'))]
}

/** tab 级懒加载：点「理财」tab 才拉 walletEarn，这就是细粒度切分的直接收益 */
export async function openTab(path, tabId) {
  const tab = state.pages?.[path]?.tabs?.find(t => t.id === tabId)
  if (!tab) return
  return recordOp(`点击 tab「${tab.label}」`, async () => {
    state.activeTab = tabId
    await loadModules([tab.module], `tab「${tab.label}」`)
    recompute()
  })
}

/** 慢放：注入 800ms 网络延迟，肉眼看见文案从裸 key 变正常 */
export async function setSlowMo(on) {
  state.slowMo = on
  await mockControl({ delayMs: on ? 800 : 0 })
  log(on ? '🐢 慢放开启：所有请求 +800ms，切页面可看到裸 key → 文案的过程' : '慢放关闭', 'in')
  emit()
}

export async function navigate(path) {
  const title = state.pages?.[path]?.title ?? path
  return recordOp(`打开「${title}」`, () => doNavigate(path))
}
async function doNavigate(path) {
  state.route = path
  state.activeTab = null
  const byRoute = modulesForRoute(path)
  const byKeys = modulesForPageKeys(path)
  const extra = byKeys.filter(m => !byRoute.includes(m) && m !== 'core')
  log(`→ ${path} · 路由规则命中 [${byRoute.join(',') || '无'}]${extra.length ? ` · 页面实际还读了 [${extra.join(',')}]` : ''}`, 'in')
  await loadModules([...new Set([...byRoute, ...byKeys])], `路由 ${path}`)
  recompute()
  emit()
}

export function recompute() {
  const page = state.pages?.[state.route]
  if (!page) { state.analysis = null; return }
  const loadedMods = [...new Set(Object.keys(state.loaded).map(k => k.split('::')[1]))]
  const tabKeys = state.activeTab
    ? (page.tabs?.find(t => t.id === state.activeTab)?.keys ?? []) : []
  state.analysis = analyzePage({
    pageKeys: [...pageKeys(state.route), ...tabKeys],
    loadedModules: loadedMods,
    manifest: state.manifest,
    prefixMap: state.prefixMap,
    messages: state.messages[state.locale] ?? {},
    locale: state.locale,
  })
  state.analysis.ladder = degradeLadder(state.analysis)
}

export async function switchLocale(loc) {
  return recordOp(`切换语言 → ${loc}`, () => doSwitchLocale(loc))
}
async function doSwitchLocale(loc) {
  state.locale = loc
  state.usedLocales.add(loc)
  const mods = [...new Set(Object.keys(state.loaded).map(k => k.split('::')[1]))]
  state.loaded = {}
  log(`切换语言 → ${loc}（已加载的 ${mods.length} 个模块需按新语言重取；${state.fallbackLocale} 那半可复用）`, 'in')
  await loadModules(mods.length ? mods : ['core'], `切语言 ${loc}`)
  recompute(); emit()
}

export async function switchDataset(ds) { await boot(ds, DATASETS[ds].locales[0]); emit() }

/** 反事实账：同样这些语言，老方案要付多少（每种用过的语言一次全量） */
export function counterfactual() {
  const parts = [...state.usedLocales].map(l => ({ locale: l, kb: state.manifest?.full?.[l]?.gzKB ?? 0 }))
  return { parts, totalKB: +parts.reduce((s, p) => s + p.kb, 0).toFixed(1) }
}

/** 卸载模块：从 messages 删该模块的 key（v1 能力回归，玩机制用） */
export async function unloadModule(mod) {
  for (const loc of [state.locale, state.fallbackLocale]) {
    const k = `${loc}::${mod}`
    if (!state.loaded[k] && loc !== state.locale) continue
    try {
      const data = await fetch(`${cfg().base}/modules/${mod}/${loc}.json`).then(r => r.ok ? r.json() : {})
      for (const key of Object.keys(data)) delete state.messages[loc]?.[key]
    } catch {}
    delete state.loaded[k]
  }
  resetLoadState()   // 清 bridge done/inflight，允许重新加载
  log(`− 卸载 ${mod}，其词条退回裸 key`, 'wn')
  recompute(); emit()
}

/** key 查询：这条 key 归谁、模块加载没、t() 现在返回什么 */
export function inspectKey(key) {
  const resolve = makeResolver(state.prefixMap)
  const mod = resolve(key) ?? 'core'
  const seg = key.split('.')
  let matched = null
  for (let i = Math.min(seg.length, state.prefixMap?.maxSeg ?? 1); i > 0; i--) {
    if (state.prefixMap?.map?.[seg.slice(0, i).join('.')]) { matched = seg.slice(0, i).join('.'); break }
  }
  return { key, mod, matchedPrefix: matched,
    loaded: !!state.loaded[`${state.locale}::${mod}`] || mod === 'core',
    value: t(key), status: keyState(key) }
}

/** 前后对比：切模式重启（legacy=现状，modular=最终效果） */
export async function setMode(mode) {
  if (state.mode === mode) return
  state.mode = mode
  await boot(state.dataset, state.locale)
}

/** 命令式 toast：文案在调用瞬间定格（C2 的真实现场——包晚到也不会更新这条 toast） */
export function commandToast(key) {
  const text = t(key)                      // ← 此刻定格
  const frozen = keyState(key) === 'missing'
  state.toasts.push({ id: Date.now(), text, frozen, key })
  emit()
  setTimeout(() => { state.toasts.shift(); emit() }, 3200)
}

/** 模块详情：点模块名弹出（key 数 / 3 语言体积 / 前缀 / 样例） */
export async function moduleDetail(mod) {
  const m = state.manifest?.modules?.[mod]
  if (!m) return null
  const prefixes = Object.entries(state.prefixMap?.map ?? {}).filter(([, v]) => v === mod).map(([k]) => k)
  let samples = []
  try {
    const data = await fetch(`${cfg().base}/modules/${mod}/en.json`).then(r => r.json())
    samples = Object.entries(data).slice(0, 10)
  } catch {}
  return { mod, byLocale: m, prefixes, samples,
    routes: state.manifest?.routes?.[mod] ?? null,
    loaded: Object.keys(state.loaded).filter(k => k.endsWith(`::${mod}`)).map(k => k.split('::')[0]) }
}

export const SCRIPTS = {
  s1: { label: '① 新用户首访', steps: [['nav','/'],['nav','/wallet'],['tab','/wallet','earn'],['nav','/deposit']] },
  s2: { label: '② 小语种用户（kk）', steps: [['locale','kk'],['nav','/propTrade']] },
  s3: { label: '③ 弱网体验（慢放）', steps: [['slow',true],['nav','/kyc'],['slow',false]] },
  s4: { label: '④ CDN 故障降级', steps: [['mock',{failCdn:true}],['nav','/copyTrading'],['mock',{failCdn:false}]] },
  s5: { label: '⑤ 二次访问（全缓存）', steps: [['nav','/'],['nav','/wallet'],['nav','/deposit'],['nav','/kyc']] },
}

export async function runScript(id) {
  const sc = SCRIPTS[id]; if (!sc || state.scriptRunning) return
  state.scriptRunning = id; emit()
  // 剧本隔离：干净状态起跑，否则前面的加载会让剧本跑了个寂寞（CDN 故障剧本 0 下载那种）
  resetLoadState(); await wipeCache()
  state.loaded = {}; state.messages = {}; state.net = []
  state.locale = 'en'; state.usedLocales = new Set(['en']); state.activeTab = null
  state.ops.unshift({ ts: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    label: `📜 剧本${sc.label} 开始（状态已重置）`, marker: true, downloads: [], totalKB: 0, totalMs: 0 })
  await recordOp('打开 App（首屏只下 core）', async () => { await loadModules(['core'], '首屏'); recompute() })
  const beforeOps = state.ops.length
  const t0 = performance.now()
  for (const [act, ...args] of sc.steps) {
    if (act === 'nav') await navigate(args[0])
    else if (act === 'tab') await openTab(args[0], args[1])
    else if (act === 'locale') await switchLocale(args[0])
    else if (act === 'slow') await setSlowMo(args[0])
    else if (act === 'mock') await mockControl(args[0])
    await new Promise(r => setTimeout(r, 250))
  }
  const scOps = state.ops.slice(0, state.ops.length - beforeOps)
  const dl = scOps.reduce((s, o) => s + o.totalKB, 0)
  state.ops.unshift({
    ts: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    label: `📜 剧本${sc.label} 小结`, summary: true,
    downloads: [], totalKB: +dl.toFixed(1),
    totalMs: +(performance.now() - t0).toFixed(0),
    note: `${sc.steps.length} 步共下载 ${dl.toFixed(1)}KB；老方案光首屏就要 ${state.manifest?.full?.en?.gzKB ?? 0}KB`,
  })
  state.scriptRunning = null; emit()
}

export { probe, mockControl, mockHits, mockHitsReset, wipeCache, emit }
