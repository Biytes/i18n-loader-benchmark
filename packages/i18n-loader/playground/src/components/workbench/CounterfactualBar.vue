<script setup>
import { computed } from 'vue'
import { useCore } from '../../composables/useCore'
import { useWhy } from '../../composables/useWhy'

const { s, A } = useCore()
const why = useWhy()
const cf = computed(() => (s.value, A.counterfactual()))
const cur = computed(() => (s.value,
  +Object.values(s.value.loaded).reduce((a, x) => a + x.gzKB + (x.fbGz || 0), 0).toFixed(1)))
const pct = computed(() => cf.value.totalKB ? ((1 - cur.value / cf.value.totalKB) * 100).toFixed(0) : 0)
// 老方案各语言段：同色系递减，用 color-mix 跟随主题，不写死 hex
const COLORS = [
  'var(--danger)',
  'color-mix(in srgb, var(--danger) 70%, var(--panel))',
  'color-mix(in srgb, var(--danger) 45%, var(--panel))',
]
/** 每一段条形自己的解释 —— 用户盯的是彩色块，不是右边那个总数 */
const partWhy = (p) => ({
  t: `老方案要为 ${p.locale} 付 ${p.kb} KB`,
  f: `老方案把整包词条焊进首屏。本次会话用过 ${p.locale}，就得为它付一次全量 ${p.kb} KB —— `
   + `用过几种语言就付几次，哪怕只用到其中几条。`,
  s: `_manifest.json 的 full.${p.locale} gzip 实测值`,
})
const curWhy = computed(() => ({
  t: `新方案实际下载 ${cur.value} KB`,
  f: `只下载当前页面真正用到的模块，累计 ${cur.value} KB。`
   + `\n同一模块第二次进不再下载（IndexedDB 命中）。`,
  s: '把本次会话每笔下载的 gz 体积相加，含小语种的 en 兜底那一份',
}))
const payload = computed(() => ({
  t: '反事实对账：省了多少',
  f: `老方案 = ${cf.value.parts.map(p => `${p.locale} 全量 ${p.kb}`).join(' + ')} = ${cf.value.totalKB} KB\n`
   + `新方案 = 按需下载累计 = ${cur.value} KB\n省 = 1 − ${cur.value} ÷ ${cf.value.totalKB} = ${pct.value}%`,
  s: '老方案对本次会话用过的每种语言各付一次全量（因为它把整包焊进首屏）；体积为 _manifest.json gzip 实测值',
}))
</script>

<template>
  <div class="cmp">
    <div class="row"><span class="lb">老方案要付</span>
      <div class="bar">
        <i v-for="(p, i) in cf.parts" :key="p.locale" class="clk"
           :title="`${p.locale} 全量 ${p.kb} KB —— 点看为什么老方案要付这一份`"
           :style="{ flex: p.kb, background: COLORS[i % 3] }"
           @click="why.open($event, partWhy(p))">{{ p.locale }} {{ p.kb }}</i>
      </div>
      <span class="val bad" @click="why.open($event, payload)">{{ cf.totalKB }} KB</span></div>
    <div class="row"><span class="lb">新方案实付</span>
      <div class="bar">
        <i class="clk" title="本次会话实际下载的累计体积 —— 点看构成"
           :style="{ flex: cur, background: 'var(--ok)' }"
           @click="why.open($event, curWhy)">{{ cur }}</i>
        <i class="saved" :style="{ flex: Math.max(cf.totalKB - cur, 0.001) }"
           :title="`省下 ${(cf.totalKB - cur).toFixed(1)} KB —— 老方案这一段是白付的`">省 {{ (cf.totalKB - cur).toFixed(1) }} KB</i>
      </div>
      <span class="val ok" @click="why.open($event, payload)">{{ cur }} KB</span></div>
    <div class="saving"><span class="big" @click="why.open($event, payload)">−{{ pct }}%</span>
      <span class="abs">{{ cf.totalKB }} → {{ cur }} KB</span>
      <span class="note">老方案 = 用过的每种语言各付一次全量（{{ cf.parts.map(p => p.locale).join('+') || 'en' }}）；新方案 = 实际按需下载累计。点任一数字看完整算式。</span></div>
  </div>
</template>

<style scoped>
.cmp { display: flex; flex-direction: column; gap: var(--sp-3) }
.row { display: grid; grid-template-columns: 84px 1fr 86px; align-items: center; gap: var(--sp-3) }
.lb { font-size: var(--fs-sm); color: var(--dim) }
/* 22px 太矮，对比撑不起来；两根条等高等宽才能直接比长度 */
.bar { display: flex; height: 34px; border-radius: var(--r-sm); overflow: hidden; background: var(--soft) }
.bar i { display: flex; align-items: center; justify-content: center; font: 600 var(--fs-ms) var(--mono);
  color: #fff; font-style: normal; overflow: hidden; white-space: nowrap }
/* 省下的那段：斜纹 + 文字，让「没付的钱」可见 —— 原来是 transparent，等于没表达 */
.bar i.saved { background: repeating-linear-gradient(135deg,
    var(--ok-bg) 0 7px, transparent 7px 14px);
  color: var(--ok); font-weight: 700 }
/* 彩色块本身就是用户的视线落点，必须自己可点 —— 只让右边的总数可点等于没接 */
.bar i.clk { cursor: help }
.bar i.clk:hover { outline: 1px solid #fff; outline-offset: -2px }
.val { font: 700 var(--fs-sm) var(--mono); text-align: right; cursor: help }
.val.bad { color: var(--red) } .val.ok { color: var(--green) }
.saving { display: flex; align-items: baseline; gap: var(--sp-3); margin-top: var(--sp-3);
  flex-wrap: wrap }
/* 结论数字要压得住场：26 → 40，跟正文拉开一个量级 */
.saving .big { font: 800 var(--fs-kpi)/1 var(--mono); color: var(--ok); letter-spacing: -2px; cursor: help }
.saving .abs { font: 600 var(--fs-md) var(--mono); color: var(--dim) }
.saving .note { font-size: var(--fs-xs); color: var(--mute); line-height: 1.55; flex: 1 1 320px }
</style>
