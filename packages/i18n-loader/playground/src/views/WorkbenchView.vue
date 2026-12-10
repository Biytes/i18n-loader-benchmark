<script setup>
import { ref, computed, onMounted } from 'vue'
import { useCore, ensureBooted } from '../composables/useCore'
import { useWhy } from '../composables/useWhy'
import FakeApp from '../components/workbench/FakeApp.vue'
import CounterfactualBar from '../components/workbench/CounterfactualBar.vue'
import ModuleMap from '../components/workbench/ModuleMap.vue'
import KeyInspector from '../components/workbench/KeyInspector.vue'
import OpLedger from '../components/workbench/OpLedger.vue'
import ModuleDetailModal from '../components/workbench/ModuleDetailModal.vue'
import MonitorMount from '../components/workbench/MonitorMount.vue'
import Segmented from '../components/ui/Segmented.vue'
import ScenarioDrawer from '../components/workbench/ScenarioDrawer.vue'

const { s, A } = useCore()
const why = useWhy()
const detail = ref(null)
const drawer = ref(false)
onMounted(() => ensureBooted())

const locales = computed(() => Object.keys(s.value.manifest?.full ?? { en: 1 }))
const loadedCount = computed(() =>
  new Set(Object.keys(s.value.loaded).map(k => k.split('::')[1])).size)
const modTotal = computed(() => Object.keys(s.value.manifest?.modules ?? {}).length)
const modsWhy = computed(() => ({
  t: '已加载模块数',
  f: `${loadedCount.value} / ${modTotal.value} 个桶\n已加载：${[...new Set(Object.keys(s.value.loaded).map(k => k.split('::')[1]))].join(', ') || '（无）'}`,
  s: 'core 常驻；其余由路由守卫按需拉起，或在模块地图手动加载',
}))
</script>

<template>
<div class="wbwrap">
  <div class="wbtop">
    <b>观测工作台</b>
    <span class="chip">模式 <em>{{ s.mode === 'legacy' ? '老方案·全量' : '新方案·按需' }}</em></span>
    <span class="chip">语言 <em>{{ s.locale }}{{ s.locale !== 'en' ? ' + en 兜底' : '' }}</em></span>
    <span class="chip clk" @click="why.open($event, modsWhy)">模块 <em>{{ loadedCount }}/{{ modTotal }}</em></span>
    <span class="sp" />
    <label class="sw"><input type="checkbox" v-model="s.devMode" @change="A.emit()"><i /> 显示 key</label>
    <label class="sw"><input type="checkbox" :checked="s.slowMo" @change="A.setSlowMo($event.target.checked)"><i /> 🐢 慢放</label>
    <Segmented :model-value="s.locale" @update:modelValue="A.switchLocale"
      :options="locales.map(l => ({ value: l, label: l }))" />
    <Segmented :model-value="s.mode" @update:modelValue="A.setMode"
      :options="[{ value: 'legacy', label: '老方案' }, { value: 'modular', label: '新方案' }]" />
    <button class="regr" @click="drawer = true" title="27 个场景一次跑完，验证包在各种边界下的真实行为">场景自检 27</button>
  </div>

  <div v-if="!s.manifest" class="boot">正在读取真实词条数据…</div>
  <div v-else class="wrap">
    <div class="pane app">
      <div class="h hl">你在这里操作
        <span class="sub">— 一个假的 CP 后台。点导航切页、切语言，右边逐笔记账</span></div>
      <FakeApp /><MonitorMount />
    </div>
    <div class="pane obs">
      <div class="h">右边是记账 —— 左边每点一次，这些数字就变一次
        <span class="sub">— 所有数字都能点开看算式与来源</span></div>
      <!-- L1 结论：数字自明，不再挂标题 —— 40px 的 −80% 比一行 12px 标签有力得多 -->
      <div class="l1zone"><CounterfactualBar /></div>

      <details class="blk" open>
        <summary class="h">模块地图<span class="cnt">{{ loadedCount }}/{{ modTotal }} 已加载</span>
          <span class="sub">— 点卡片看详情 · hover 右上角手动加载/卸载 · 绿条=本页利用率</span></summary>
        <ModuleMap @open="detail = $event" />
      </details>

      <details class="blk">
        <summary class="h">key 查询<span class="sub">— 任意 key 归谁、加载没、现在返回什么</span></summary>
        <KeyInspector />
      </details>

      <details class="blk">
        <summary class="h">一键剧本<span class="sub">— 每个剧本从干净状态起跑</span></summary>
      <div class="scr">
        <button v-for="(sc, id) in A.SCRIPTS" :key="id" :disabled="!!s.scriptRunning" @click="A.runScript(id)">
          {{ sc.label }}<template v-if="s.scriptRunning === id"> ⏳</template>
        </button>
      </div>
      </details>

      <div class="h">操作账本<span class="sub">— 连续缓存命中自动聚合；点模块名看详情；点任何数字看它怎么来的</span></div>
      <OpLedger @mod="detail = $event" />
    </div>
  </div>

  <ModuleDetailModal :mod="detail" @close="detail = null" />
  <ScenarioDrawer :open="drawer" @close="drawer = false" />
</div>
</template>

<style scoped>
.wbtop { display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-2) var(--sp-4);
  border-bottom: 1px solid var(--line); background: var(--panel); font-size: var(--fs-sm) }
.wbtop .sp { flex: 1 }
.chip { font: var(--fs-xs)/1 var(--mono); border: 1px solid var(--line); border-radius: var(--r-sm);
  padding: 5px 9px; color: var(--dim); white-space: nowrap }
.chip em { font-style: normal; color: var(--ink) }
.chip.clk { cursor: help }
/* 原生 checkbox 在深色顶栏上是个白方块，非常扎眼。手写开关 —— 不值得为此引组件库 */
.sw { display: flex; align-items: center; gap: 5px; font-size: var(--fs-sm); color: var(--dim);
  cursor: pointer; user-select: none }
.sw input { position: absolute; opacity: 0; width: 0; height: 0 }
.sw i { width: 26px; height: 15px; border-radius: var(--r-full); background: var(--line);
  position: relative; transition: background .16s; flex: none }
.sw i::after { content: ''; position: absolute; left: 2px; top: 2px; width: 11px; height: 11px;
  border-radius: 50%; background: var(--panel); transition: transform .16s }
.sw input:checked + i { background: var(--blue) }
.sw input:checked + i::after { transform: translateX(11px) }
.sw input:focus-visible + i { outline: 2px solid var(--blue); outline-offset: 2px }
.regr { background: none; border: 1px solid var(--line); color: var(--dim);
  border-radius: var(--r-sm); padding: 6px 12px; font-size: var(--fs-sm); cursor: pointer }
.regr:hover { color: var(--violet); border-color: var(--violet) }
.boot { padding: var(--sp-6); text-align: center; color: var(--dim) }
.wrap { display: grid; grid-template-columns: 420px minmax(0, 1fr); align-items: start;
  max-width: var(--w-board); margin: 0 auto }
.pane.app { position: relative; border-right: 1px solid var(--line); min-height: calc(100vh - var(--h-topnav) - 48px) }
/* 左栏原本裸着一个假 App，右栏每块都有标题 —— 不对称让左边看起来像另一个网站。
   补一个同形标题，顺带把「左边操作 → 右边记账」这层因果说出来 */
.h.hl { padding: 0 var(--sp-3); margin: var(--sp-4) 0 var(--sp-2) }
.h.sub2 { margin-top: var(--sp-3) }
.obs { padding: var(--sp-4) var(--sp-4) var(--sp-6) }
.h { display: flex; align-items: center; font-size: var(--fs-sm); font-weight: 700; letter-spacing: .5px;
  margin: var(--sp-5) 0 var(--sp-3); color: var(--ink) }
.h:first-child { margin-top: 0 }

/* L1 结论区：给足留白，让 −80% 独占一块视觉重心 */
.l1zone { background: var(--panel); border-radius: var(--r-lg); padding: var(--sp-4) var(--sp-5);
  box-shadow: var(--sh-card); margin-bottom: var(--sp-2) }

/* L2/L3 分区可折叠：key 查询与剧本是工具不是观测结果，默认收起，屏幕留给数据 */
.blk { border-top: 1px solid var(--line); padding-top: var(--sp-2) }
.blk > summary { cursor: pointer; user-select: none; list-style: none }
.blk > summary::-webkit-details-marker { display: none }
.blk > summary::before { content: '▸'; color: var(--dim); margin-right: 6px; font-size: var(--fs-xs);
  transition: transform .15s; display: inline-block }
.blk[open] > summary::before { transform: rotate(90deg) }
.blk > summary:hover { color: var(--info) }
.cnt { font: 600 var(--fs-xs) var(--mono); color: var(--ok); background: var(--ok-bg);
  border-radius: var(--r-full); padding: 2px 8px; margin-left: 8px; letter-spacing: 0 }
.h .sub { letter-spacing: 0; font-weight: 400; color: var(--dim); margin-left: 6px; font-size: var(--fs-xs) }
.scr { display: flex; gap: 7px; flex-wrap: wrap }
.scr button { font-size: var(--fs-sm); border: 1px solid var(--line); border-radius: var(--r-sm);
  padding: 6px 11px; color: var(--dim); background: var(--soft); cursor: pointer }
.scr button:hover:not(:disabled) { border-color: var(--violet); color: var(--violet) }
.scr button:disabled { opacity: .4; cursor: wait }
</style>
