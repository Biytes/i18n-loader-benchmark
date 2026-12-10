<script setup>
import { computed } from 'vue'
import { useCore } from '../../composables/useCore'
import OpCard from './OpCard.vue'

const { s, A } = useCore()
const emit = defineEmits(['mod'])
const fullKB = computed(() => s.value.manifest?.full?.[s.value.locale]?.gzKB ?? 0)
const cfTotalKB = computed(() => (s.value, A.counterfactual().totalKB) || fullKB.value)

/** 连续缓存命中聚合成一行细条 —— 否则刷屏，真事件被淹没 */
const blocks = computed(() => {
  const out = []
  for (const o of s.value.ops) {
    const plainHit = o.cacheHit && !o.marker && !o.summary
    const last = out[out.length - 1]
    if (plainHit && last?.type === 'agg') { last.items.push(o); continue }
    out.push(plainHit ? { type: 'agg', items: [o] } : { type: 'op', o })
  }
  return out
})
const aggNames = b => b.items.map(x => x.label.replace(/打开「|」/g, '')).join('/')
</script>

<template>
  <div v-if="!s.ops.length" class="tlempty">点左边的 App，每个操作在这里记一笔账。</div>
  <template v-else>
    <template v-for="(b, i) in blocks" :key="i">
      <div v-if="b.type === 'agg'" class="agg">
        <template v-if="b.items.length > 1">×{{ b.items.length }} 次操作全部缓存命中 · 0 下载（{{ aggNames(b) }}）</template>
        <template v-else>{{ b.items[0].label }} · 缓存命中 · 0 下载</template>
      </div>
      <div v-else-if="b.o.marker" class="opmark">{{ b.o.ts }} · {{ b.o.label }}</div>
      <div v-else-if="b.o.summary" class="op summary">
        <div class="l1"><span class="tm">{{ b.o.ts }}</span><span class="lb2">{{ b.o.label }}</span>
          <span class="sum">{{ b.o.totalKB }} KB · {{ (b.o.totalMs / 1000).toFixed(1) }}s</span></div>
        <div class="sbody">
          <div class="sline"><i :style="{ width: Math.min(b.o.totalKB / cfTotalKB * 100, 100) + '%' }" /></div>
          <div class="snote"><span class="tag">绿框 = 一整段剧本跑完的合计，不是单笔下载</span>
            本剧本 <b>{{ b.o.totalKB }}KB（{{ (b.o.totalKB / cfTotalKB * 100).toFixed(0) }}%）</b>
            · 满轨道 = 老方案同会话 {{ cfTotalKB }}KB</div>
        </div>
      </div>
      <OpCard v-else :op="b.o" :full-k-b="fullKB" :cf-total-k-b="cfTotalKB"
              :default-open="i === blocks.length - 1" @mod="emit('mod', $event)" />
    </template>
  </template>
</template>

<style scoped>
.tlempty { color: var(--dim); font-size: var(--fs-sm); padding: var(--sp-5); text-align: center;
  border: 1px dashed var(--line); border-radius: var(--r-md) }
.agg { font: var(--fs-ms) var(--mono); color: var(--grey); padding: 4px 11px; margin-bottom: 5px;
  border-left: 2px solid var(--line) }
.opmark { font-size: var(--fs-xs); color: var(--violet); padding: 5px 0 5px 9px; margin-bottom: 5px;
  border-left: 2px solid var(--violet) }
.op.summary { border: 1px solid var(--green); border-radius: var(--r-md); background: var(--panel); margin-bottom: 7px }
.l1 { display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-2) 11px; border-bottom: 1px solid var(--line) }
.tm { font: var(--fs-mx) var(--mono); color: var(--grey) }
.lb2 { font-size: var(--fs-sm); font-weight: 600; flex: 1 }
.sum { font: 700 var(--fs-ms) var(--mono); color: var(--green) }
.sbody { padding: var(--sp-2) 11px }
.sline { height: 10px; background: var(--soft); border-radius: 5px; overflow: hidden }
.sline i { display: block; height: 100%; background: var(--green) }
.snote { font: var(--fs-mx) var(--mono); color: var(--dim); margin-top: 4px }
.snote b { color: var(--green) }
/* 绿框在一堆普通卡片里很显眼，但显眼不等于自明 —— 必须说清它凭什么是绿的 */
.snote .tag { display: block; color: var(--dim); margin-bottom: 2px }
</style>
