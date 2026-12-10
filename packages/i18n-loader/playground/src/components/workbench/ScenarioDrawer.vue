<script setup>
import { ref, computed } from 'vue'
import { SCENARIOS, runAll, runOne } from '../../scenarios'
import { useCore } from '../../composables/useCore'

const p = defineProps({ open: Boolean })
const emit = defineEmits(['close'])
const { s, A } = useCore()
const results = ref([])
const running = ref(false)
const filter = ref('all')

const byId = computed(() => Object.fromEntries(results.value.map(r => [r.id, r])))

/**
 * 风险分级 —— 按「出了问题用户会看到什么」，不是按技术维度。
 * 原来的 A基础/B错配/C翻车/… 是实现视角，看不出该先管哪个。
 */
const RISK = {
  P0: { label: 'P0 页面坏给用户看', hint: '用户直接看到空白或裸 key', cls: 'r0' },
  P1: { label: 'P1 数据错乱', hint: '不报错，但内容是错的', cls: 'r1' },
  P2: { label: 'P2 白花钱', hint: '功能正常，浪费流量与时间', cls: 'r2' },
  P3: { label: 'P3 机制保障', hint: '验证架构按预期工作，绿了才敢上线', cls: 'r3' },
  X:  { label: '设计约束', hint: '不是缺陷，是这条路做不到', cls: 'rx' },
}
const ORDER = { P0: 0, P1: 1, P2: 2, X: 3, P3: 4 }
const riskFilter = ref('all')

const list = computed(() => SCENARIOS.map(sc => ({ ...sc, r: byId.value[sc.id] }))
  .filter(x => filter.value === 'all' || x.r?.status === filter.value)
  .filter(x => riskFilter.value === 'all' || (x.risk ?? 'P3') === riskFilter.value)
  // 默认按风险排：P0 顶到最上，P3 沉底 —— 33 条平铺时第一眼该落在最要紧的
  .sort((a, b) => (ORDER[a.risk ?? 'P3'] - ORDER[b.risk ?? 'P3'])
    || a.id.localeCompare(b.id)))

const riskTally = computed(() => {
  const t = {}
  SCENARIOS.forEach(sc => { const k = sc.risk ?? 'P3'; t[k] = (t[k] ?? 0) + 1 })
  return t
})
const tally = computed(() => {
  const t = { pass: 0, 'known-issue': 0, fail: 0 }
  results.value.forEach(r => t[r.status]++)
  return t
})

/**
 * 回归会 wipeCache + resetLoadState + 清故障注入 —— SPA 化后与工作台共享同一个 loader 单例，
 * 不复位的话用户攒的账本会被悄悄清掉。跑完强制 re-boot 让工作台回到可用状态。
 */
const runningId = ref('')
const openId = ref('')

/** 单跑一个 —— 不清空别人的结果，跑完自动展开它的过程 */
async function runSingle(id) {
  if (running.value || runningId.value) return
  runningId.value = id
  try {
    const r = await runOne(id)
    results.value = [...results.value.filter(x => x.id !== id), r]
    openId.value = id
  } finally {
    runningId.value = ''
    await A.boot(s.value.dataset, s.value.locale)
  }
}

async function run() {
  if (running.value) return
  running.value = true; results.value = []
  try { await runAll(rs => { results.value = [...rs] }) }
  finally { running.value = false; await A.boot(s.value.dataset, s.value.locale) }
}
</script>

<template>
  <div v-if="open" class="mask" @click="emit('close')">
    <aside class="drawer" @click.stop>
      <div class="dh"><b>场景自检 · {{ SCENARIOS.length }} 个场景</b><span class="x" @click="emit('close')">✕</span></div>
      <p class="what">把按需加载会遇到的各种情况各跑一遍，看包的真实行为对不对。
        <b>🟡 的是故意演错误用法</b> —— 它们「失败」才算正常，演不出来反而说明这个验证床失真了。</p>
      <p class="warn">⚠️ 跑之前会清空缓存与当前账本，结束后工作台自动复位到干净状态。</p>

      <div class="risks">
        <span class="rf" :class="{ on: riskFilter === 'all' }" @click="riskFilter = 'all'">全部 {{ SCENARIOS.length }}</span>
        <span v-for="(m, k) in RISK" :key="k" class="rf" :class="[m.cls, { on: riskFilter === k }]"
          :title="m.hint" @click="riskFilter = riskFilter === k ? 'all' : k">{{ m.label }} {{ riskTally[k] ?? 0 }}</span>
      </div>

      <div class="bar">
        <button class="run" :disabled="running" @click="run">{{ running ? '运行中…' : '▶ 一键全跑' }}</button>
        <template v-if="results.length">
          <span class="tag pass" :class="{ off: filter !== 'all' && filter !== 'pass' }" @click="filter = filter === 'pass' ? 'all' : 'pass'">{{ tally.pass }} pass</span>
          <span class="tag ki" @click="filter = filter === 'known-issue' ? 'all' : 'known-issue'">{{ tally['known-issue'] }} known-issue</span>
          <span class="tag fail" @click="filter = filter === 'fail' ? 'all' : 'fail'">{{ tally.fail }} fail</span>
          <span class="prog">{{ results.length }} / {{ SCENARIOS.length }}</span>
        </template>
      </div>

      <div class="rows">
        <div v-for="x in list" :key="x.id" class="row" :class="x.r?.status">
          <button class="go" :disabled="running || !!runningId" :title="`只跑 ${x.id}`"
            @click="runSingle(x.id)">{{ runningId === x.id ? '⏳' : '▶' }}</button>
          <span class="id">{{ x.id }}</span>
          <span class="ttl"><span class="rk" :class="RISK[x.risk ?? 'P3'].cls">{{ x.risk ?? 'P3' }}</span>{{ x.title }}<span class="grp">{{ x.group }}</span></span>
          <span class="st">{{ x.r ? ({ pass: '✅', 'known-issue': '🟡', fail: '❌' })[x.r.status] : '·' }}</span>
          <span v-if="x.r" class="dt">{{ x.r.detail }}</span>
          <div v-if="x.r?.steps?.length" class="proc">
            <button class="tg" @click="openId = openId === x.id ? '' : x.id">
              {{ openId === x.id ? '▾' : '▸' }} 过程 {{ x.r.steps.length }} 步 · {{ x.r.ms }}ms</button>
            <div v-if="openId === x.id" class="tl">
              <div v-for="(st, i) in x.r.steps" :key="i" class="tlrow">
                <span class="pipe" :class="st.pipe === '桶' ? 'b' : 'c'">{{ st.pipe }}</span>
                <span class="at">{{ st.at != null ? st.at + 'ms' : '—' }}</span>
                <span class="tx">{{ st.text }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </aside>
  </div>
</template>

<style scoped>
/* 风险筛选：33 条平铺时，第一眼要能落在最要紧的那几条上 */
.risks { display: flex; flex-wrap: wrap; gap: 5px; padding: 0 var(--sp-4) var(--sp-2) }
.rf { font: 600 var(--fs-xs) var(--sans); padding: 3px 9px; border-radius: var(--r-full);
  background: var(--soft); color: var(--dim); cursor: pointer; user-select: none; border: 1px solid transparent }
.rf:hover { color: var(--ink) }
.rf.on { border-color: currentColor }
.rf.r0 { background: var(--danger-bg); color: var(--danger) }
.rf.r1 { background: var(--warn-bg); color: var(--warn) }
.rf.r2 { background: var(--info-bg); color: var(--info) }
.rf.r3 { background: var(--ok-bg); color: var(--ok) }
.rf.rx { background: var(--bucket-bg); color: var(--bucket) }
.rk { font: 700 9px var(--mono); padding: 1px 5px; border-radius: 3px; margin-right: 7px; vertical-align: 1px }
.rk.r0 { background: var(--danger-bg); color: var(--danger) }
.rk.r1 { background: var(--warn-bg); color: var(--warn) }
.rk.r2 { background: var(--info-bg); color: var(--info) }
.rk.r3 { background: var(--ok-bg); color: var(--ok) }
.rk.rx { background: var(--bucket-bg); color: var(--bucket) }
/* 每行单跑：只能一次性全跑 27 个的话，想复现某一个边界得等一整轮 */
.go { grid-column: 1; background: none; border: 1px solid var(--line); color: var(--dim);
  border-radius: var(--r-sm); font-size: 9px; line-height: 1; padding: 4px 0; cursor: pointer }
.go:hover:not(:disabled) { color: var(--ok); border-color: var(--ok) }
.go:disabled { opacity: .3; cursor: not-allowed }
/* 过程：pass/fail 说不清 known-issue「失败得对不对」，得看它中间到底发生了什么 */
.proc { grid-column: 3 / -1; margin-top: 4px }
.tg { background: none; border: 0; color: var(--info); font-size: var(--fs-xs); cursor: pointer; padding: 0 }
.tl { margin-top: 4px; border-left: 2px solid var(--line); padding-left: var(--sp-2) }
.tlrow { display: grid; grid-template-columns: 26px 52px 1fr; gap: 6px;
  font: var(--fs-mx) var(--mono); color: var(--dim); line-height: 1.9 }
.pipe { border-radius: 3px; text-align: center; font-size: 9px; padding: 1px 0 }
.pipe.b { background: var(--bucket-bg); color: var(--bucket) }
.pipe.c { background: var(--info-bg); color: var(--info) }
.at { color: var(--mute); text-align: right }
.tx { color: var(--ink); white-space: pre-wrap; word-break: break-all }
.what { font-size: var(--fs-sm); color: var(--dim); line-height: 1.65; padding: 0 var(--sp-4) var(--sp-2) }
.what b { color: var(--ink) }
.mask { position: fixed; inset: 0; background: rgba(0, 0, 0, .5); z-index: 70; display: flex; justify-content: flex-end }
.drawer { width: 720px; max-width: 92vw; background: var(--panel); border-left: 1px solid var(--line);
  padding: var(--sp-4) var(--sp-5); overflow: auto }
.dh { display: flex; font-size: var(--fs-md) } .dh b { flex: 1 } .dh .x { cursor: pointer; color: var(--dim) }
.warn { font-size: var(--fs-sm); color: var(--amber); margin-top: 6px }
.bar { display: flex; align-items: center; gap: var(--sp-2); margin: var(--sp-4) 0 }
.run { background: var(--blue); color: #fff; border: 0; border-radius: var(--r-sm);
  padding: 7px 18px; font-size: var(--fs-sm); cursor: pointer }
.run:disabled { opacity: .5; cursor: wait }
.tag { font: var(--fs-ms) var(--mono); border-radius: var(--r-sm); padding: 3px 9px; cursor: pointer; border: 1px solid transparent }
.tag.pass { color: var(--green); border-color: var(--green) }
.tag.ki { color: var(--amber); border-color: var(--amber) }
.tag.fail { color: var(--red); border-color: var(--red) }
.prog { margin-left: auto; font: var(--fs-ms) var(--mono); color: var(--dim) }
.rows { display: flex; flex-direction: column; gap: 3px }
.row { display: grid; grid-template-columns: 22px 34px 1fr 24px; gap: var(--sp-2); align-items: baseline;
  font-size: var(--fs-sm); padding: 5px 8px; border-radius: var(--r-sm); border: 1px solid var(--line) }
.row.pass { border-color: color-mix(in srgb, var(--green) 40%, transparent) }
.row.fail { border-color: var(--red) }
.id { font: var(--fs-mx) var(--mono); color: var(--violet) }
.ttl { font-weight: 500 }
.grp { font-size: var(--fs-xs); color: var(--dim); margin-left: 6px; font-weight: 400 }
.dt { grid-column: 3 / -1; font: var(--fs-mx) var(--mono); color: var(--dim) }
</style>
