<script setup>
import { ref, shallowRef, computed } from 'vue'
import StructureTree from '../components/sandbox/StructureTree.vue'

/**
 * 接入检测 —— 同事把自己 app 的词条表丢进来，出一份「该怎么拆、能省多少、拆到哪停」的报告。
 *
 * 只需要 full.json。modules.json 是可选的：没有就由检测端按前缀频次自动建议一份，
 * 让他有个能立刻跑起来的起点，而不是对着一万条 key 从零写配置。
 */
// shallowRef 不是优化，是必需：一份万条 key 的词条表进 ref() 会被 Vue 逐层做成响应式代理，
// 实测 10,937 条直接把渲染进程跑崩。这三份数据只整体替换、不逐字段改，浅层引用足够。
const full = shallowRef(null)       // { name, data }
const map = shallowRef(null)
const groups = shallowRef(null)     // { name, data } —— key → 平台分组
const report = shallowRef(null)
const busy = ref(false)
const err = ref('')
const dragging = ref(false)

const readJson = (file) =>
  new Promise((ok, no) => {
    const r = new FileReader()
    r.onload = () => { try { ok({ name: file.name, data: JSON.parse(r.result) }) } catch (e) { no(new Error(`${file.name} 不是合法 JSON：${e.message}`)) } }
    r.onerror = () => no(new Error(`读不了 ${file.name}`))
    r.readAsText(file)
  })

/** 声明表靠字段认。词条表与分组映射的 JSON 形状一样（都是扁平 {key: string}），只能靠文件名分 */
const looksLikeMap = (d) => d && typeof d === 'object' && ('modules' in d || 'coreModule' in d)
const looksLikeGroups = (name) => /group/i.test(name)

async function take(files) {
  err.value = ''
  try {
    for (const f of files) {
      const j = await readJson(f)
      if (looksLikeMap(j.data)) map.value = j
      else if (looksLikeGroups(j.name)) groups.value = j
      else full.value = j
    }
  } catch (e) { err.value = e.message }
}

const onDrop = (e) => { dragging.value = false; take([...e.dataTransfer.files]) }
const onPick = (e) => take([...e.target.files])

/** 两档内置样例：小的用来快速看清流程，大的用来看真实业务量级下的数字 */
const SAMPLES = {
  min: { path: './fixtures/locales/en.json', label: '最小样例 · 30 条' },
  real: { path: './fixtures/web-portal/locales/en.json', label: '真实样例 · 1 万条' },
}

async function useSample(kind) {
  const sp = SAMPLES[kind]
  err.value = ''
  busy.value = true
  try {
    const r = await fetch(sp.path)
    if (!r.ok) throw new Error(`${sp.path} 不存在${kind === 'real' ? '，先跑 fixtures/web-portal/sync-from-host-app.mjs' : ''}`)
    full.value = { name: sp.label, data: await r.json() }
    map.value = null
    groups.value = null
    report.value = null
  } catch (e) { err.value = e.message } finally { busy.value = false }
}

async function run() {
  if (!full.value) return
  busy.value = true; err.value = ''; report.value = null
  try {
    const r = await fetch('/mock-api/__analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full: full.value.data,
        map: map.value?.data ?? null,
        keyGroups: groups.value?.data ?? null,
      }),
    })
    const j = await r.json()
    if (!r.ok || j.ok === false) { err.value = j.message || j.error?.message || '检测失败'; report.value = j.error ? j : null }
    else report.value = j
  } catch (e) { err.value = String(e) } finally { busy.value = false }
}

const fullKeys = computed(() => (full.value ? Object.keys(full.value.data).length : 0))

const download = (name, text) => {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click(); URL.revokeObjectURL(url)
}

/**
 * 用本次检测结果生成的接入代码。分三段是因为落点不同：
 * 配置写在一个文件里、路由守卫在 router、组件级在业务组件内。
 */
const heavyMod = computed(() => {
  const r = report.value
  if (!r?.ok) return null
  // 挑一个「重型 + 有独立路由」的桶当组件级示例 —— 这类才值得单独按需拉
  return [...r.modules].sort((a, b) => b.gzKB - a.gzKB).find(m => m.gzKB >= 5 && m.routes) ?? r.modules[0] ?? null
})

const SNIPPETS = computed(() => {
  const r = report.value
  if (!r?.ok) return []
  const core = r.map.coreModule
  const heavy = heavyMod.value
  const pre = r.modules.slice(0, 2).map(m => `'${m.id}'`).join(', ') || "'…'"

  return [
    {
      id: 'setup', label: '① 配置（配一次）', file: 'src/i18n/modules.ts',
      code: `import { createModuleLoader } from '@demo/i18n-loader'
import MAP from './modules.${r.map.app ?? 'app'}.json'

export const i18nModules = createModuleLoader({
  map: MAP,                          // 拼错模块名 TS 直接报错，不用生成任何代码
  locale: () => store.locale,        // 每次读，不是快照 —— 切语言不用重建
  fallbackLocale: 'en',              // 小语种必须设，否则缺翻译的 key 渲染成裸 key
  loaderOptions: {
    project: 'YOUR_PROJECT',
    brand: 'YOUR_BRAND',
    cacheType: 'indexedDB',
    mergeLocale: (lang, data) => i18n.global.mergeLocaleMessage(lang, data),
    fallbackLocales: {},
    downloadI18nUrl: '/app-api/i18n/i18n/downloadI18n',
    getLatestVersionInfoUrl: '/app-api/i18n/i18n/getLatestVersionInfo',
  },
})`,
    },
    {
      id: 'router', label: '② 路由守卫（主路径）', file: 'src/router/index.ts',
      code: `import { i18nModules } from '@/i18n/modules'

// ${core} 常驻，其余按 routes 正则拉。await 在渲染之前，所以不会闪裸 key
router.beforeEach(async (to) => {
  await i18nModules.ensureByPath(to.path)
})

// 想预热：首屏渲染完趁空闲把高频页拉了
onMounted(() => requestIdleCallback(() => i18nModules.ensure([${pre}])))`,
    },
    ...(heavy ? [{
      id: 'vue', label: '③ 重型组件按需拉', file: 'main.ts + 业务组件',
      code: `// main.ts 注册一次
import { createI18nModulesPlugin } from '@demo/i18n-loader/vue'
import { i18nModules } from '@/i18n/modules'
app.use(createI18nModulesPlugin(i18nModules))

// 业务组件：${heavy.id} 有 ${heavy.keys} 条 / ${heavy.gzKB}KB，打开才该拉
<I18nModules :names="['${heavy.id}']">
  <${heavy.id[0].toUpperCase() + heavy.id.slice(1)}Dialog />
  <template #fallback><Skeleton /></template>
</I18nModules>

// 词条没到位插槽内容根本不会渲染 —— 比自己写 v-if="ready" 更难忘
// 只给重型(>10KB) + 低频 + 有明确开关的组件用，常规页面组件走 ②`,
    }] : []),
  ]
})

const tab = ref('setup')
const curSnippet = computed(() => SNIPPETS.value.find(s => s.id === tab.value) ?? SNIPPETS.value[0])
const copy = (t) => navigator.clipboard?.writeText(t)
</script>

<template>
<div class="sb" :class="{ drag: dragging }"
     @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="onDrop">

  <div class="intake">
    <div class="slot" :class="{ on: full }">
      <b>词条表 <em>必需</em></b>
      <span>{{ full ? `${full.name} · ${fullKeys.toLocaleString()} keys` : '扁平的 { "a.b.c": "文案" }' }}</span>
    </div>
    <div class="slot" :class="{ on: map }">
      <b>模块声明 <em>可选</em></b>
      <span>{{ map ? map.name : '不给就按前缀频次自动建议一份' }}</span>
    </div>
    <div class="slot" :class="{ on: groups }">
      <b>分组映射 <em>可选</em></b>
      <span>{{ groups ? groups.name : '文件名带 group 即识别 · 给了就能接管没被前缀认领的 key' }}</span>
    </div>
    <label class="btn">选文件<input type="file" accept=".json" multiple @change="onPick" hidden></label>
    <button class="btn" @click="useSample('min')" :disabled="busy">最小样例</button>
    <button class="btn" @click="useSample('real')" :disabled="busy">真实样例</button>
    <button class="btn go" @click="run" :disabled="!full || busy">{{ busy ? '检测中…' : '开始检测' }}</button>
  </div>

  <p class="hint">也可以把 json 直接拖进这个页面。词条只经过本机 dev server，不出网。</p>
  <p v-if="err" class="err">{{ err }}</p>

  <template v-if="report?.error">
    <div class="panel bad">
      <b>{{ report.error.name }}</b>
      <p>{{ report.error.message }}</p>
      <p v-if="report.error.lostKeys?.length" class="mono">丢失的 key：{{ report.error.lostKeys.slice(0, 20).join(', ') }}</p>
    </div>
  </template>

  <template v-if="report?.ok">
    <div class="kpis">
      <div class="k"><div class="n">{{ report.totals.keys.toLocaleString() }}</div><div class="l">总 key 数</div></div>
      <div class="k"><div class="n">{{ report.totals.fullGzKB }}<small>KB</small></div><div class="l">今天首屏（全量 gz）</div></div>
      <div class="k"><div class="n g">{{ report.core.gzKB }}<small>KB</small></div><div class="l">拆完首屏（core gz）</div></div>
      <div class="k"><div class="n g">−{{ report.core.savedPercent }}%</div><div class="l">首屏词条体积</div></div>
    </div>

    <div v-if="report.issues?.length || report.health?.length" class="checkup">
      <h3>声明表体检 <span>有问题也照常出报告，不拦着你</span></h3>
      <div v-for="(i, k) in report.issues" :key="'i' + k" class="ck" :class="i.severity">
        <span class="tg" :class="i.severity">{{ i.code }}</span>{{ i.message }}
      </div>
      <div v-for="(h, k) in report.health" :key="'h' + k" class="ck" :class="h.severity">
        <span class="tg" :class="h.severity">{{ h.code }}</span>{{ h.message }}
      </div>
    </div>

    <p v-if="report.byGroup > 0" class="note ok">
      其中 <b>{{ report.byGroup }}</b> 条 key 是靠<b>平台分组</b>归位的 —— 没有分组映射的话，
      它们会全部掉进 core 等人工裁决。
    </p>

    <p v-if="report.suggested" class="note">
      你没给 modules.json，这份报告用的是<b>自动建议的分桶</b>（按一级前缀 key 数取前 10）。
      真实业务边界只有你自己知道 —— 照着下面的数字改，改完导出再跑一次。
    </p>

    <div class="cols">
      <section>
        <h3>模块账 <span>拆出来的每个桶多大</span></h3>
        <table>
          <thead><tr><th>模块</th><th class="r">keys</th><th class="r">gz KB</th><th>前缀</th></tr></thead>
          <tbody>
            <tr v-for="m in report.modules" :key="m.id">
              <td class="mono b">{{ m.id }}</td>
              <td class="r mono">{{ m.keys.toLocaleString() }}</td>
              <td class="r mono">{{ m.gzKB }}</td>
              <td class="mono dim">{{ m.prefixes.join(' · ') }}</td>
            </tr>
            <tr class="core">
              <td class="mono b">{{ report.map.coreModule }}</td>
              <td class="r mono">{{ report.core.keys.toLocaleString() }}</td>
              <td class="r mono">{{ report.core.gzKB }}</td>
              <td class="dim">常驻首屏，不参与懒加载</td>
            </tr>
          </tbody>
        </table>

        <template v-if="report.routes.length">
          <h3>路由首屏 <span>进这个路由要拉 core + 它，共多大</span></h3>
          <table>
            <thead><tr><th>路由</th><th>拉哪几个</th><th class="r">gz KB</th></tr></thead>
            <tbody>
              <tr v-for="r in report.routes" :key="r.route">
                <td class="mono">{{ r.route }}</td>
                <td class="mono dim">{{ r.modules.join(' + ') }}</td>
                <td class="r mono">{{ r.gzKB }}</td>
              </tr>
            </tbody>
          </table>
        </template>
      </section>

      <section>
        <h3>该建哪些桶 <span>落进 core 但没被任何模块认领的前缀</span></h3>
        <table v-if="report.unclaimed.length">
          <thead><tr><th>前缀</th><th class="r">key 数</th><th>建议</th></tr></thead>
          <tbody>
            <tr v-for="u in report.unclaimed" :key="u.prefix">
              <td class="mono b">{{ u.prefix }}</td>
              <td class="r mono">{{ u.count.toLocaleString() }}</td>
              <td class="dim">{{ u.count > 200 ? '值得单独成桶' : u.count > 50 ? '可并入相邻业务桶' : '留在 core' }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else class="dim">没有未认领前缀 —— 全部 key 都有归属。</p>

        <h3>拆到第几个够了 <span>按体积从大到小逐个切出，看剩余首屏</span></h3>
        <div class="roi">
          <div v-for="(s, i) in report.roi" :key="i" class="step">
            <div class="bar"><i :style="{ width: (s.remainingGzKB / report.totals.fullGzKB * 100) + '%' }" /></div>
            <div class="txt">
              <span class="mono b">+{{ s.cumulativeModules[s.cumulativeModules.length - 1] }}</span>
              <span class="mono">剩 {{ s.remainingGzKB }}KB</span>
              <span class="mono g">−{{ s.savedPercent }}%</span>
              <span class="mono dim" v-if="i > 0">本步多省 {{ (s.savedPercent - report.roi[i - 1].savedPercent).toFixed(1) }}%</span>
            </div>
          </div>
        </div>
      </section>
    </div>

    <h3>结构 <span>桶 → 认领规则 → 二级前缀 → key。点开看每条 key 到底被哪条规则划走的</span></h3>
    <StructureTree v-if="report.tree" :tree="report.tree" :full="full.data" :map="report.map" />

    <h3>拿走 <span>导出配置 + 可直接粘的接入代码</span></h3>
    <div class="out">
      <button class="btn" @click="download('modules.json', JSON.stringify(report.map, null, 2))">下载 modules.json</button>
      <button class="btn" @click="download('i18n-snippets.txt', SNIPPETS.map(x => '// ' + x.file + '\n' + x.code).join('\n\n'))">下载全部代码</button>
    </div>
    <div class="tabs">
      <button v-for="x in SNIPPETS" :key="x.id" :class="{ on: tab === x.id }" @click="tab = x.id">{{ x.label }}</button>
      <span class="sp" />
      <span class="fname mono">{{ curSnippet?.file }}</span>
      <button class="btn sm" @click="copy(curSnippet.code)">复制</button>
    </div>
    <pre class="code">{{ curSnippet?.code }}</pre>
  </template>
</div>
</template>

<style scoped>
.sb { padding: var(--sp-4) var(--sp-5) var(--sp-6); max-width: 1240px; margin: 0 auto; min-height: calc(100vh - var(--h-topnav)) }
.sb.drag { outline: 2px dashed var(--blue); outline-offset: -10px }

.intake { display: flex; gap: var(--sp-2); align-items: stretch; flex-wrap: wrap }
.slot { flex: 1; min-width: 240px; border: 1px solid var(--line); border-radius: var(--r-md);
  padding: var(--sp-2) var(--sp-3); background: var(--panel) }
.slot.on { border-color: var(--green) }
.slot b { display: block; font-size: var(--fs-sm) }
.slot b em { font-style: normal; font-weight: 400; color: var(--dim); font-size: var(--fs-xs) }
.slot span { font: var(--fs-xs)/1.5 var(--mono); color: var(--dim) }

.btn { border: 1px solid var(--line); background: var(--soft); color: var(--ink); cursor: pointer;
  border-radius: var(--r-sm); padding: 0 var(--sp-3); font-size: var(--fs-sm); white-space: nowrap }
.btn:hover:not(:disabled) { border-color: var(--violet); color: var(--violet) }
.btn:disabled { opacity: .4; cursor: not-allowed }
.btn.go { background: var(--blue); border-color: var(--blue); color: #fff; font-weight: 600 }
.btn.go:hover:not(:disabled) { color: #fff }

.hint { font-size: var(--fs-xs); color: var(--dim); margin: var(--sp-2) 0 0 }
.err { color: var(--red); font-size: var(--fs-sm); margin: var(--sp-3) 0 0 }
.note { font-size: var(--fs-sm); color: var(--dim); background: var(--soft); border-left: 3px solid var(--amber);
  padding: var(--sp-2) var(--sp-3); margin: var(--sp-4) 0 0; border-radius: 0 var(--r-sm) var(--r-sm) 0 }
.note.ok { border-left-color: var(--green) }
.note b { color: var(--ink) }
.checkup { margin-top: var(--sp-4) }
.checkup h3 { margin-bottom: var(--sp-2) }
.ck { font-size: var(--fs-xs); color: var(--dim); line-height: 1.7 }
.tg { display: inline-block; font: var(--fs-mx) var(--mono); border-radius: 3px; padding: 1px 5px; margin-right: 6px }
.tg.error { background: rgba(255, 99, 105, .16); color: var(--red) }
.tg.warn { background: rgba(232, 176, 75, .16); color: var(--amber) }
.panel.bad { border: 1px solid var(--red); border-radius: var(--r-md); padding: var(--sp-3); margin-top: var(--sp-4) }
.panel.bad b { color: var(--red) }

.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--sp-2); margin-top: var(--sp-4) }
.k { border: 1px solid var(--line); border-radius: var(--r-md); padding: var(--sp-3); background: var(--panel) }
.k .n { font: 700 var(--fs-xl)/1.1 var(--mono) }
.k .n small { font-size: var(--fs-sm); font-weight: 400; color: var(--dim); margin-left: 2px }
.k .n.g { color: var(--green) }
.k .l { font-size: var(--fs-xs); color: var(--dim); margin-top: 4px }

.cols { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-5); margin-top: var(--sp-2) }
@media (max-width: 1000px) { .cols { grid-template-columns: 1fr } .kpis { grid-template-columns: repeat(2, 1fr) } }

h3 { font-size: var(--fs-sm); font-weight: 700; letter-spacing: .4px; margin: var(--sp-5) 0 var(--sp-2) }
h3 span { font-weight: 400; letter-spacing: 0; color: var(--dim); font-size: var(--fs-xs); margin-left: 6px }

table { width: 100%; border-collapse: collapse; font-size: var(--fs-sm) }
th { text-align: left; font-weight: 400; color: var(--dim); font-size: var(--fs-xs);
  border-bottom: 1px solid var(--line); padding: 4px 8px }
td { padding: 5px 8px; border-bottom: 1px solid var(--line) }
tr.core td { background: var(--soft) }
.r { text-align: right }
.b { font-weight: 700 }
.g { color: var(--green) }
.dim { color: var(--dim) }
.mono { font-family: var(--mono); font-size: var(--fs-xs) }

.roi .step { margin-bottom: 7px }
.roi .bar { height: 8px; background: var(--soft); border-radius: var(--r-sm); overflow: hidden }
.roi .bar i { display: block; height: 100%; background: var(--blue) }
.roi .txt { display: flex; gap: var(--sp-2); font-size: var(--fs-xs); margin-top: 3px; align-items: baseline }

.out { display: flex; gap: var(--sp-2) }
.out .btn { padding: 6px var(--sp-3) }
.tabs { display: flex; align-items: center; gap: 6px; margin-top: var(--sp-3); flex-wrap: wrap }
.tabs > button { border: 1px solid var(--line); background: var(--soft); color: var(--dim);
  border-radius: var(--r-sm); padding: 5px 11px; font-size: var(--fs-xs); cursor: pointer }
.tabs > button.on { border-color: var(--blue); color: var(--blue); background: var(--panel) }
.tabs .sp { flex: 1 }
.fname { color: var(--dim) }
.btn.sm { padding: 4px 10px; font-size: var(--fs-xs) }
.code { background: var(--soft); border: 1px solid var(--line); border-radius: var(--r-md);
  padding: var(--sp-3); font: var(--fs-xs)/1.6 var(--mono); overflow-x: auto; margin-top: var(--sp-2) }
</style>
