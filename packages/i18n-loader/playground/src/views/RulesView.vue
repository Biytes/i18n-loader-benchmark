<script setup>
import { ref, computed, shallowRef } from 'vue'
import { makeBucketOf, buildOwnerIndex, maxPrefixSegments } from '@demo/i18n-loader/splitter'
import { validateKey, suggestKey, buildDomainWords, SCOPE_ENUM } from '@demo/i18n-loader/naming'
import { lintModulesMap } from '@demo/i18n-loader/lint'
import { VERDICTS, CORE_RULE } from '../data/verdicts'

/**
 * 规则与判例。三块内容全部调包里的真实内核（makeBucketOf / validateKey / suggestKey / lintModulesMap），
 * 页面上不重新实现任何判定逻辑 —— 规则改了这里的结果会跟着变，不会说一套做一套。
 */

// ── ① 判例：现场跑真实内核 ──────────────────────────
const pick = ref(Object.fromEntries(VERDICTS.map((v) => [v.id, 0])))

/**
 * 从判定结果反推走了哪条回退路径，只用于展示。
 * 反推而不是重算，是为了不在页面里复制一份判定逻辑。
 */
function pathOf(key, map, bucket, keyGroups) {
  if ((map.crossModuleKeys ?? []).includes(key)) return { n: '①', t: 'crossModuleKeys' }
  const owner = buildOwnerIndex(map)
  const seg = key.split('.')
  for (let i = Math.min(seg.length, maxPrefixSegments(owner)); i > 0; i--) {
    if (owner.get(seg.slice(0, i).join('.'))) return { n: '②', t: `前缀 ${seg.slice(0, i).join('.')}` }
  }
  if (bucket !== map.coreModule && keyGroups?.[key]) return { n: '③', t: `分组 ${keyGroups[key]}` }
  return { n: '④', t: '无人认领' }
}

function runProbe(v) {
  const p = v.probe
  if (!p) return null
  const variant = p.variants?.[pick.value[v.id]] ?? { patch: {} }
  const map = { ...p.map, ...variant.patch }
  const bucketOf = makeBucketOf(map, buildOwnerIndex(map), p.keyGroups)
  return {
    variant,
    rows: p.keys.map((k) => {
      const bucket = bucketOf(k)
      return { key: k, bucket, path: pathOf(k, map, bucket, p.keyGroups) }
    }),
  }
}

function runNamingProbe(v) {
  const p = v.probeNaming
  if (!p) return null
  const on = pick.value[v.id] === 1
  return p.keys.map((k) => ({
    key: k,
    issues: validateKey(k, { dynamicWhitelist: on ? p.whitelist : [] }),
  }))
}

// ── ② 声明表实验：改一行，立刻看分桶怎么变 ──────────
const DEFAULT_MAP = `{
  "coreModule": "core",
  "emitLocales": ["en"],
  "crossModuleKeys": ["wallet.entry.title"],
  "modules": {
    "wallet":     { "prefixes": ["wallet"], "routes": "^/wallet(?!/earn)" },
    "walletEarn": { "prefixes": ["wallet.earn"], "routes": "^/wallet/earn" },
    "promotion":  { "groups": ["promotion"] }
  }
}`
const DEFAULT_KEYS = `wallet.entry.title
wallet.home.balance
wallet.earn.apy.label
walletEarnish.trap
campNext.step.one
orphan.nobody.owns`

const mapText = ref(DEFAULT_MAP)
const keysText = ref(DEFAULT_KEYS)
// 演示分组回退：这几条在平台上归 promotion 组
const labKeyGroups = { 'campNext.step.one': 'promotion' }

const lab = computed(() => {
  let map
  try {
    map = JSON.parse(mapText.value)
  } catch (e) {
    return { error: `声明表不是合法 JSON：${e.message}` }
  }
  const issues = lintModulesMap(map)
  if (issues.some((i) => i.severity === 'error')) return { map, issues, rows: [] }

  const bucketOf = makeBucketOf(map, buildOwnerIndex(map), labKeyGroups)
  const rows = keysText.value
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((key) => {
      const bucket = bucketOf(key)
      return { key, bucket, path: pathOf(key, map, bucket, labKeyGroups) }
    })
  return { map, issues, rows }
})

// ── ③ key 工作台 ─────────────────────────────────
const text = ref('My Wallet')
const scope = ref('cp')
const domain = ref('wallet')
const feature = ref('entry')
const isLegal = ref(false)

const domains = buildDomainWords()
const suggestion = computed(() =>
  suggestKey({
    text: text.value,
    scope: scope.value,
    domain: domain.value,
    features: feature.value ? feature.value.split('.').filter(Boolean) : [],
    legal: isLegal.value,
  })
)

const batch = ref('cp.wallet.entry.title\nwallet.entry.title\ncommon.wallet.balance\ncp.wallet.entry_title\ncp.a.privacyNotice\ncp.wallet.error410')
const batchResult = computed(() =>
  batch.value
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((key) => ({ key, issues: validateKey(key) }))
)
const copy = (t) => navigator.clipboard?.writeText(t)
</script>

<template>
<div class="rv">
  <!-- 判据 -->
  <section class="rule">
    <h2>{{ CORE_RULE.title }}</h2>
    <p class="lead">{{ CORE_RULE.body }}</p>
    <div class="ladder">
      <div v-for="l in CORE_RULE.ladder" :key="l.n" class="lr">
        <span class="n">{{ l.n }}</span>
        <span class="k">{{ l.k }}</span>
        <span class="v">{{ l.v }}</span>
        <span class="note">{{ l.note }}</span>
      </div>
    </div>
  </section>

  <!-- 判例 -->
  <h3 class="sec">判例 <span>每条都能现场跑真实内核，不是把结论写死在页面上</span></h3>
  <div v-for="v in VERDICTS" :key="v.id" class="vd">
    <div class="vh"><b>{{ v.title }}</b><span class="ans">→ {{ v.answer }}</span></div>
    <p class="story">{{ v.story }}</p>

    <div class="dims">
      <div v-for="(d, i) in v.dims" :key="i" class="dim" :class="{ hit: d[1].includes('←') }">
        <span class="dk">{{ d[0] }}</span><span class="dv">{{ d[1] }}</span>
      </div>
    </div>

    <p class="rv-why"><b>为什么</b>{{ v.why }}</p>

    <template v-if="v.probe">
      <div class="rv-seg">
        <button v-for="(x, i) in v.probe.variants" :key="i"
                :class="{ on: pick[v.id] === i }" @click="pick[v.id] = i">{{ x.label }}</button>
      </div>
      <table class="pt">
        <thead><tr><th>key</th><th>落到哪个桶</th><th>走的哪条路</th></tr></thead>
        <tbody>
          <tr v-for="r in runProbe(v).rows" :key="r.key">
            <td class="mono">{{ r.key }}</td>
            <td class="mono b" :class="{ core: r.bucket === 'core' }">{{ r.bucket }}</td>
            <td class="mono dim2">{{ r.path.n }} {{ r.path.t }}</td>
          </tr>
        </tbody>
      </table>
    </template>

    <template v-if="v.probeNaming">
      <div class="rv-seg">
        <button :class="{ on: pick[v.id] === 0 }" @click="pick[v.id] = 0">没登记 dynamicWhitelist</button>
        <button :class="{ on: pick[v.id] === 1 }" @click="pick[v.id] = 1">登记之后</button>
      </div>
      <table class="pt">
        <thead><tr><th>key</th><th>校验结果</th></tr></thead>
        <tbody>
          <tr v-for="r in runNamingProbe(v)" :key="r.key">
            <td class="mono">{{ r.key }}</td>
            <td>
              <span v-if="!r.issues.length" class="ok mono">通过</span>
              <span v-for="(i, k) in r.issues" :key="k" class="tag" :class="i.severity">{{ i.code }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </template>

    <pre v-if="v.code" class="code">{{ v.code }}</pre>
    <p v-if="v.seeAlso" class="also">↗ {{ v.seeAlso }}</p>
  </div>

  <!-- 声明表实验 -->
  <h3 class="sec">声明表实验 <span>改左边，右边立刻变。规则不是文档里的段落，是能手玩的东西</span></h3>
  <div class="lab">
    <div class="labcol">
      <label>modules.&lt;app&gt;.json</label>
      <textarea v-model="mapText" spellcheck="false" rows="14" />
      <label>拿这些 key 试</label>
      <textarea v-model="keysText" spellcheck="false" rows="6" />
      <p class="hint">campNext.step.one 在平台上归 promotion 组，用来演示③分组回退</p>
    </div>
    <div class="labcol">
      <p v-if="lab.error" class="err">{{ lab.error }}</p>
      <template v-else>
        <div v-if="lab.issues.length" class="issues">
          <div v-for="(i, k) in lab.issues" :key="k" class="iss" :class="i.severity">
            <span class="tag" :class="i.severity">{{ i.code }}</span>{{ i.message }}
          </div>
        </div>
        <p v-else class="ok mono">声明表体检通过</p>
        <table class="pt" v-if="lab.rows.length">
          <thead><tr><th>key</th><th>桶</th><th>走的哪条路</th></tr></thead>
          <tbody>
            <tr v-for="r in lab.rows" :key="r.key">
              <td class="mono">{{ r.key }}</td>
              <td class="mono b" :class="{ core: r.bucket === lab.map.coreModule }">{{ r.bucket }}</td>
              <td class="mono dim2">{{ r.path.n }} {{ r.path.t }}</td>
            </tr>
          </tbody>
        </table>
      </template>
    </div>
  </div>

  <!-- key 工作台 -->
  <h3 class="sec">key 工作台 <span>起名字 · 批量体检。规则依据一并给出，不只给结论</span></h3>
  <div class="kw">
    <div class="labcol">
      <label>文案</label>
      <input v-model="text" class="inp" placeholder="My Wallet">
      <div class="row3">
        <div><label>scope</label>
          <select v-model="scope" class="inp">
            <option v-for="s in SCOPE_ENUM" :key="s" :value="s">{{ s }}</option>
          </select>
        </div>
        <div><label>domain</label>
          <input v-model="domain" class="inp" list="domains">
          <datalist id="domains"><option v-for="d in domains" :key="d" :value="d" /></datalist>
        </div>
        <div><label>feature（可选）</label><input v-model="feature" class="inp" placeholder="entry"></div>
      </div>
      <label class="sw"><input type="checkbox" v-model="isLegal"> 协议 / 法务类文案</label>

      <div class="out">
        <code class="key">{{ suggestion.key }}</code>
        <button class="btn" @click="copy(suggestion.key)">复制</button>
      </div>
      <ol class="reasons">
        <li v-for="(r, i) in suggestion.reasons" :key="i">{{ r }}</li>
      </ol>
      <p v-if="suggestion.issues.length" class="err mono">
        生成的 key 自检没过：{{ suggestion.issues.map(i => i.code).join(', ') }}
      </p>
    </div>

    <div class="labcol">
      <label>粘一批已有 key 体检</label>
      <textarea v-model="batch" spellcheck="false" rows="8" />
      <table class="pt">
        <thead><tr><th>key</th><th>结果</th></tr></thead>
        <tbody>
          <tr v-for="r in batchResult" :key="r.key">
            <td class="mono">{{ r.key }}</td>
            <td>
              <span v-if="!r.issues.length" class="ok mono">通过</span>
              <span v-for="(i, k) in r.issues" :key="k" class="tag" :class="i.severity"
                    :title="i.message">{{ i.code }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</div>
</template>

<style scoped>
.rv { padding: var(--sp-6) var(--sp-5); max-width: var(--w-content); margin: 0 auto }

.rule { border-radius: var(--r-lg); padding: var(--sp-5); background: var(--panel); box-shadow: var(--sh-card) }
.rule h2 { font: 650 var(--fs-h2)/1.4 var(--sans); letter-spacing: -.2px; margin: 0 0 var(--sp-2) }
.lead { color: var(--dim); font-size: var(--fs-base); margin: 0 0 var(--sp-4) }
.ladder { display: flex; flex-direction: column; gap: 2px }
.lr { padding: 7px var(--sp-2); border-radius: var(--r-sm) }
.lr:nth-child(odd) { background: var(--soft) }
.lr { display: grid; grid-template-columns: 24px 190px 110px 1fr; align-items: baseline;
  gap: var(--sp-2); font-size: var(--fs-sm) }
.lr .n { color: var(--blue); font-weight: 700 }
.lr .k { font-family: var(--mono); font-size: var(--fs-xs) }
.lr .v { color: var(--green); font-family: var(--mono); font-size: var(--fs-xs) }
.lr .note { color: var(--dim); font-size: var(--fs-xs) }

.sec { font: 650 var(--fs-h2)/1.4 var(--sans); letter-spacing: -.2px; margin: var(--sp-6) 0 var(--sp-4) }
.sec span { font-weight: 400; color: var(--dim); font-size: var(--fs-sm); margin-left: 10px }

.vd { border-radius: var(--r-lg); padding: var(--sp-5); margin-bottom: var(--sp-5);
  background: var(--panel); box-shadow: var(--sh-card) }
.vh { display: flex; align-items: baseline; gap: var(--sp-2) }
.vh b { font: 650 17px/1.4 var(--sans); letter-spacing: -.2px }
.ans { font: 700 var(--fs-sm) var(--mono); color: var(--green) }
.story { color: var(--dim); font-size: var(--fs-base); margin: 6px 0 var(--sp-4); line-height: 1.65 }
.dims { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: var(--sp-2); margin-bottom: var(--sp-4) }
.dim { background: var(--soft); border-radius: var(--r-sm); padding: 8px 11px; font-size: var(--fs-sm);
  border-left: 3px solid transparent }
/* 命中项用语义底色 + 左侧色条，比一圈绿描边更容易一眼锁定 */
.dim.hit { background: var(--ok-bg); border-left-color: var(--ok) }
.dk { color: var(--dim); margin-right: 6px }
.dv { font-family: var(--mono) }
.rv-why { font-size: var(--fs-base); line-height: 1.7; margin: 0 0 var(--sp-4) }
.rv-why b { margin-right: 6px; color: var(--blue) }

.rv-seg { display: flex; gap: 6px; margin-bottom: var(--sp-2) }
.rv-seg button { border: 1px solid var(--line); background: var(--soft); color: var(--dim);
  border-radius: var(--r-sm); padding: 4px 10px; font-size: var(--fs-xs); cursor: pointer }
.rv-seg button.on { border-color: var(--blue); color: var(--blue); background: var(--panel) }

table.pt { width: 100%; border-collapse: collapse; font-size: var(--fs-sm) }
.pt th { text-align: left; font-weight: 600; color: var(--mute); font-size: var(--fs-xs);
  text-transform: uppercase; letter-spacing: .4px; border-bottom: 1px solid var(--line); padding: 7px 10px }
.pt td { padding: 8px 10px; border-bottom: 1px solid var(--line) }
.pt tr:last-child td { border-bottom: 0 }
.mono { font-family: var(--mono); font-size: var(--fs-xs) }
.b { font-weight: 700; color: var(--green) }
.b.core { color: var(--amber) }
.dim2 { color: var(--dim) }
.ok { color: var(--green) }
.tag { display: inline-block; font: var(--fs-mx) var(--mono); border-radius: 3px;
  padding: 1px 5px; margin-right: 4px }
.tag.error { background: var(--danger-bg); color: var(--danger) }
.tag.warn { background: var(--warn-bg); color: var(--warn) }

.code { background: var(--soft); border-radius: var(--r-md);
  padding: var(--sp-3) var(--sp-4); font: var(--fs-xs)/1.7 var(--mono); overflow-x: auto; margin: var(--sp-3) 0 0 }
.also { font-size: var(--fs-xs); color: var(--violet); margin: var(--sp-2) 0 0 }

.lab, .kw { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-4) }
@media (max-width: 1000px) { .lab, .kw { grid-template-columns: 1fr } }
.labcol label { display: block; font-size: var(--fs-xs); color: var(--dim); margin: var(--sp-2) 0 4px }
.labcol textarea, .inp { width: 100%; box-sizing: border-box; background: var(--soft);
  border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--ink);
  font: var(--fs-xs)/1.6 var(--mono); padding: var(--sp-2) }
.inp { padding: 6px var(--sp-2) }
.hint { font-size: var(--fs-xs); color: var(--dim); margin: 4px 0 0 }
.err { color: var(--red); font-size: var(--fs-sm) }
.issues { display: flex; flex-direction: column; gap: 4px; margin-bottom: var(--sp-2) }
.iss { font-size: var(--fs-xs); color: var(--dim); line-height: 1.5 }
.row3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--sp-2) }
.sw { display: flex; align-items: center; gap: 6px; font-size: var(--fs-xs); color: var(--dim); cursor: pointer }
.out { display: flex; align-items: center; gap: var(--sp-2); margin-top: var(--sp-3) }
.key { flex: 1; background: var(--soft); border: 1px solid var(--green); border-radius: var(--r-sm);
  padding: 7px var(--sp-2); font: 700 var(--fs-sm) var(--mono); color: var(--green) }
.btn { border: 1px solid var(--line); background: var(--soft); color: var(--ink); cursor: pointer;
  border-radius: var(--r-sm); padding: 7px var(--sp-3); font-size: var(--fs-sm) }
.btn:hover { border-color: var(--violet); color: var(--violet) }
.reasons { margin: var(--sp-2) 0 0; padding-left: 18px; font-size: var(--fs-xs); color: var(--dim); line-height: 1.7 }
</style>
