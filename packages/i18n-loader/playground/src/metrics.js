/**
 * metrics —— 回答「这次加载到底值不值」。
 *
 * manifest 只报体积，不报「拉进来的东西有多少真被用上」。
 * 模块化的收益不是「切了就赚」，而取决于加载粒度与使用密度的错配程度：
 * 一个页面可能同时拉起 5 个模块，其中 4 个各自只用了几条 key。
 *
 *   模块利用率 = 该模块被实际 t() 到的 key 数 / 模块总 key 数
 *   加载放大比 = 本次下载的总字节 / 真正被读到的那些 key 的字节
 */

/** key → 模块（最长前缀匹配，与 split 侧同构） */
export function makeResolver(prefixMap) {
  const { maxSeg = 1, map = prefixMap } = prefixMap ?? {}
  return key => {
    const seg = key.split('.')
    for (let i = Math.min(seg.length, maxSeg); i > 0; i--) {
      const m = map[seg.slice(0, i).join('.')]
      if (m) return m
    }
    return null   // null = 未认领，落 core
  }
}

const bytesOf = (messages, keys) =>
  keys.reduce((s, k) => s + (k.length + String(messages[k] ?? '').length + 4), 0)

/**
 * @param {string[]} pageKeys       本页真实 t() 到的 key
 * @param {string[]} loadedModules  本次为这个页面加载的模块（含 core）
 * @param {object}   manifest       _manifest.json
 * @param {object}   prefixMap      _prefixMap.json
 * @param {object}   messages       已合并的词条（算真实字节用）
 * @param {string}   locale
 */
export function analyzePage({ pageKeys, loadedModules, manifest, prefixMap, messages, locale = 'en', coreModule = 'core' }) {
  const resolve = makeResolver(prefixMap)
  const gz = m => manifest.modules[m]?.[locale]?.gzKB ?? 0
  const total = m => manifest.modules[m]?.[locale]?.keys ?? 0

  // 每个模块被读到的 key
  const readBy = {}
  for (const k of pageKeys) {
    const m = resolve(k) ?? coreModule
    ;(readBy[m] ??= []).push(k)
  }

  const rows = loadedModules.map(m => {
    const read = readBy[m] ?? []
    const tot = total(m)
    const usage = tot ? read.length / tot : 0
    let verdict = 'ok'
    if (m === coreModule) verdict = 'core'
    else if (read.length === 0) verdict = 'waste'          // 拉了一整个模块，一条都没用
    else if (read.length <= 3 && gz(m) >= 10) verdict = 'bad'   // 为几条 key 拉了大模块
    else if (usage < 0.005) verdict = 'warn'
    return { mod: m, read: read.length, total: tot, usage, gzKB: gz(m), keys: read, verdict }
  }).sort((a, b) => (a.mod === coreModule ? -1 : b.mod === coreModule ? 1 : b.gzKB - a.gzKB))

  const downloadedGzKB = rows.reduce((s, r) => s + r.gzKB, 0)
  const usefulKB = bytesOf(messages, pageKeys) / 1024
  // 放大比按下载的压缩体积 vs 有用内容的原始体积，口径写在 UI 上，避免误读
  const amplification = usefulKB > 0 ? downloadedGzKB / usefulKB : 0

  // 尾部：非 core 且判定不 ok 的模块 —— 这些是「提 key 到 core」的候选
  const tail = rows.filter(r => r.mod !== coreModule && (r.verdict === 'bad' || r.verdict === 'waste' || r.verdict === 'warn'))
  const tailKeys = tail.flatMap(r => r.keys)
  const suggestion = {
    keys: tailKeys,
    saveGzKB: +tail.reduce((s, r) => s + r.gzKB, 0).toFixed(1),
    coreIncreaseKB: +(bytesOf(messages, tailKeys) / 1024 * 0.35).toFixed(2), // gzip 后约 35%，估算
    modules: tail.map(r => r.mod),
  }

  return { rows, downloadedGzKB: +downloadedGzKB.toFixed(1), usefulKB: +usefulKB.toFixed(2), amplification: +amplification.toFixed(1), suggestion }
}

/**
 * 降级阶梯：把尾部模块逐个「提 key 到 core」，看每一步省多少。
 * 这是 tools 里 computeRoiLadder 的反向 —— 那个算「切出去省多少」，这个算「收回来省多少」。
 */
export function degradeLadder(analysis) {
  const tail = analysis.rows.filter(r => r.mod !== 'core' && r.verdict !== 'ok')
    .sort((a, b) => (b.gzKB / Math.max(b.read, 1)) - (a.gzKB / Math.max(a.read, 1)))  // 每条 key 的代价降序
  let acc = 0
  return tail.map(r => {
    acc += r.gzKB
    return { mod: r.mod, keys: r.read, gzKB: r.gzKB, costPerKey: +(r.gzKB / Math.max(r.read, 1)).toFixed(1), cumSaveKB: +acc.toFixed(1) }
  })
}

/** 三种分桶粒度的首屏对比，供 B4 */
export function granularityCompare(manifest, locale = 'en') {
  const mods = Object.entries(manifest.modules)
  const fullGz = manifest.full?.[locale]?.gzKB ?? mods.reduce((s, [, v]) => s + (v[locale]?.gzKB ?? 0), 0)
  const coreGz = manifest.modules.core?.[locale]?.gzKB ?? 0
  return [
    { name: '不切（今天）', firstPaintKB: +fullGz.toFixed(1), modules: 1, note: '进任何页面都吃全量' },
    { name: '切 8 桶（现方案）', firstPaintKB: +coreGz.toFixed(1), modules: mods.length, note: '首屏只要 core' },
    { name: '切太细（假想 15 桶）', firstPaintKB: +(coreGz * 0.8).toFixed(1), modules: 15, note: 'core 更小，但一个页面要发更多次 HTTP' },
  ]
}
