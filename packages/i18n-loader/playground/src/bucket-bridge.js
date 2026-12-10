/**
 * bucket-bridge —— 把 playground 接到**真实的** createLocalBucketRuntime 上。
 *
 * 为什么要单独一条桥（而不是改 loader-bridge）：真实 web-portal 本来就是**两条独立管道**
 *   ① i18nLoader()            整语言，走 CDN + IndexedDB —— loader-bridge.js 已接
 *   ② createLocalBucketRuntime 本地桶，走 import.meta.glob 的 chunk —— 就是这里
 * 两条并存不是妥协，是如实反映架构。现有 27 个场景继续走 ①，一条都不动。
 *
 * 在此之前 playground 的分桶逻辑是 app-core.js 自己手写的（makeResolver/loadModules），
 * 于是 bucketsAlreadyMerged 快路径、missing 自愈、桶 inFlight 去重、preloadLocale
 * 这些**包里真正的行为**一个都没被验证过 —— 测的是 playground 自己的实现。
 */
import { createLocalBucketRuntime, createBucketResolver } from '@demo/i18n-loader'
import { createGate } from './gate.js'

const BASE = './fixtures/web-portal'

// 与 host-app 侧 loadBuckets.ts:31 同构：懒 glob，key 由 vite 在构建期定死
const RAW = import.meta.glob('../fixtures/web-portal/modules/*/*.json')

/** glob 的 key 是 '../fixtures/.../wallet/en.json'，包期望 './modules/wallet/en.json' */
function remap(gate) {
  const files = {}
  for (const [p, loader] of Object.entries(RAW)) {
    const m = p.match(/modules\/([^/]+)\/([^/]+)\.json$/)
    if (!m) continue
    const key = `./modules/${m[1]}/${m[2]}.json`
    files[key] = gate ? gate.wrap(`${m[1]}/${m[2]}`, loader) : loader
  }
  return files
}

export const gate = createGate()

/** 假 vue-i18n 词条表：{ [localeKey]: { key: 文案 } } */
export const messages = {}
/** 桶 merge 的调用流水，供断言「谁被 merge 了、什么时候」 */
export const mergeLog = []
/** missing handler 的上报流水 */
export const missLog = []

let curLocale = 'en_US'
export const setLocale = (l) => { curLocale = l }
export const getLocale = () => curLocale

/**
 * 桶 merge —— **照抄 host-app lang/index.ts:36-45 的「只补空、不覆盖」**。
 * 桶是构建期快照，CDN 全量才是运行时真值；桶若覆盖 CDN 已 merge 的新文案，
 * 热更新会被打回旧值（G8 场景专验这条）。
 */
function bucketMerge(localeKey, data) {
  const existing = (messages[localeKey] ??= {})
  let fresh = 0
  for (const k in data) {
    if (!(k in existing)) { existing[k] = data[k]; fresh++ }
  }
  mergeLog.push({ localeKey, incoming: Object.keys(data).length, fresh, at: performance.now() })
}

/** 模拟「CDN 全量已 merge 进表」—— 覆盖语义，与真实 loadI18nMessage.ts:100 一致 */
export function mergeFullFromCdn(localeKey, data) {
  const t = (messages[localeKey] ??= {})
  Object.assign(t, data)                      // 覆盖：CDN 是运行时真值
  mergeLog.push({ localeKey, incoming: Object.keys(data).length, fresh: -1, cdn: true, at: performance.now() })
}

let runtime = null
let prefixMap = null
let declMap = null

export async function initBucketRuntime({ debug = false } = {}) {
  const [pm, dm] = await Promise.all([
    fetch(`${BASE}/modules/_prefixMap.json`).then(r => r.json()),
    fetch(`${BASE}/modules/_manifest.json`).then(r => r.json()),
  ])
  prefixMap = pm
  // _manifest 里带 routes 的模块声明，形状与 modules.<app>.json 的 modules 段一致
  declMap = { coreModule: 'core', modules: dm.modules ?? dm }

  runtime = createLocalBucketRuntime({
    files: remap(gate),
    prefixMap,
    declMap,
    merge: bucketMerge,
    currentLocale: () => curLocale,
    localeToFile: (lk) => lk.split('_')[0],     // en_US → en，与 fixtures 文件名对齐
    fallback: { file: 'en', localeKey: 'en_US' },
    onMiss: (key, locale, bucket) => missLog.push({ key, locale, bucket, at: performance.now() }),
    debug,
  })
  return runtime
}

export const getRuntime = () => runtime
export const getPrefixMap = () => prefixMap
/** 包内的 resolver，供 G3 与 playground 手写的 makeResolver 对拍 */
export const pkgResolver = () => createBucketResolver(prefixMap)

/** 每个场景开跑前清干净：词条表、流水、闸门、已加载记忆 */
export async function freshBuckets(opts) {
  for (const k of Object.keys(messages)) delete messages[k]
  mergeLog.length = 0
  missLog.length = 0
  gate.reset()
  curLocale = 'en_US'
  return initBucketRuntime(opts)       // 重建 runtime = 清空 loaded/inFlight
}

/** 读某个 locale 表里某个 key（模拟 t()） */
export const t = (key, localeKey = curLocale) => messages[localeKey]?.[key] ?? key
export const keyCount = (localeKey = curLocale) => Object.keys(messages[localeKey] ?? {}).length
