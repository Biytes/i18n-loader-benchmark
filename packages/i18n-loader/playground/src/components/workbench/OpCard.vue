<script setup>
import { computed, ref } from 'vue'
import { useCore } from '../../composables/useCore'
import { useWhy } from '../../composables/useWhy'

/**
 * 一笔操作账（v9 定型的卡片结构）：
 *   标题行（时间 + 操作 + ⬇总计）→ 明细网格（名|轨道条|%|ms|↳请求）→ footer 三格
 * 铁律：一个数字只出现一次。头部只给总计，明细给各模块占比，footer 给阻塞/老方案/累计。
 */
const p = defineProps({ op: Object, fullKB: Number, cfTotalKB: Number, defaultOpen: Boolean })

/**
 * 一笔操作 = 一个可收起的闭环。默认收起、只留标题行，最新一笔自动展开。
 * 原来每笔都全展开，跑一个剧本就往下堆一屏，真正想看的那笔被淹在中间。
 */
const open = ref(!!p.defaultOpen)
const emit = defineEmits(['mod'])
const { s, A } = useCore()
const why = useWhy()
const o = computed(() => p.op)

const dls = computed(() => o.value.downloads.map(d => {
  const priP = (d.priKB ?? d.gzKB) / p.fullKB * 100
  const fbP = (d.fbKB ?? 0) / p.fullKB * 100
  return { ...d, priP, fbP }
}))
// 慢放注入时本地耗时会远超 4G 折算，标 🐢 并在算式里解释，否则口径看起来打架
const slow = computed(() => s.value.slowMo || (o.value.totalMs - o.value.mergeMs) > (o.value.g4Ms || 1) * 2)

const totalWhy = computed(() => ({
  t: `这一笔：${o.value.label}`,
  f: `下载 = ${o.value.downloads.map(d => `${d.mod} ${d.gzKB.toFixed(1)}`).join(' + ') || '0'}\n`
   + `= ${o.value.totalKB} KB gz\n耗时 ${o.value.totalMs}ms（含并发，非逐项相加）\n`
   + `累计 = 之前累计 + 本笔 = ${o.value.cumKB} KB`,
  s: '体积来自 _manifest.json 逐模块 gzip 实测；耗时为本操作发起到全部就绪的墙钟时间。',
}))
const blockWhy = computed(() => ({
  t: '这一步的页面阻塞',
  f: `阻塞 = 网络等待 + 主线程解析合并\n本地实测：网络 ${Math.max(o.value.totalMs - o.value.mergeMs, 0).toFixed(0)}ms`
   + ` + 解析合并 ${o.value.mergeMs ?? 0}ms${slow.value ? '\n（🐢 含慢放注入的人为延迟，故大于 4G 折算）' : ''}\n`
   + `4G(1.5Mbps) 纯传输折算 = ${o.value.totalKB}KB × 8 ÷ 1500kbps ≈ ${o.value.g4Ms}ms`,
  s: `beforeResolve 守卫 await 词条就位的墙钟时间；解析合并为主线程实测。条形百分比 = 该模块 ÷ 全量单包 ${p.fullKB}KB。`,
}))
/**
 * 「兜底」是全场最需要解释的词：它不是容错，是小语种必须成对加载。
 * 术语出现在哪就在哪解释 —— 让人跑去别的页面查术语表，等于没解释。
 */
const FALLBACK_WHY = {
  t: '「兜底」是什么',
  f: '小语种翻译不全，只拉目标语言会渲染出裸 key。所以拉 kk 的同时必须拉一份 en 兜底，'
   + '缺的那些 key 由 en 顶上。\n实测 kk 覆盖率只有 43.3%，kk/propTrade 仅 2 条而 en 有 482 条。',
  s: '成对加载在 loader-bridge 的 ensureModulePair；覆盖率为 fixtures/web-portal 逐 key 统计',
}
const cumPct = computed(() => p.cfTotalKB ? ((1 - o.value.cumKB / p.cfTotalKB) * 100).toFixed(0) : 0)
const legacyMs = computed(() => Math.round(o.value.legacyStepKB * 8 / 1500 * 1000))
</script>

<template>
  <div class="op" :data-open="open">
    <div class="l1 clk" @click="open = !open">
      <span class="caret">{{ open ? '▾' : '▸' }}</span>
      <span class="tm">{{ o.ts }}</span><span class="lb2">{{ o.label }}</span>
      <span v-if="!open && dls.length" class="peek">{{ dls.map(d => d.mod).join(' · ') }}</span>
      <span class="sum" @click.stop="why.open($event, totalWhy)">⬇ {{ o.downloads.length }} 包 · {{ o.totalKB }} KB</span></div>

    <div v-if="dls.length" class="dls2">
      <div class="dl hd">
        <span class="nm">模块</span>
        <span class="trk lg"><i class="k pri" />目标语言<i class="k fb" />兜底</span>
        <span class="pct">占全量单包</span>
        <span>耗时</span>
        <span class="reqline">↳ 下面每条 = 一次真实请求：语言 · 走 CDN 还是直连兜底 · 拿到多少条词条</span>
      </div>
      <div v-for="d in dls" :key="d.mod" class="dl">
        <span class="nm" @click="emit('mod', d.mod)">{{ d.mod }}</span>
        <span class="trk"><i class="pri" :style="{ width: Math.max(d.priP, 1) + '%' }" />
          <i v-if="d.paired" class="fb" :style="{ width: Math.max(d.fbP, 1) + '%' }" /></span>
        <span class="pct">{{ d.priP.toFixed(1) }}%<span v-if="d.paired" class="fbp clk" title="点看「兜底」是什么"
            @click="why.open($event, FALLBACK_WHY)"> +兜底{{ d.fbP.toFixed(1) }}%</span></span>
        <span>{{ d.ms.toFixed(0) }}ms<span v-if="d.warnText" class="warn"> ⚠ {{ d.warnText }}</span></span>
        <span v-if="d.reqs?.length" class="reqline">
          <template v-for="(r, i) in d.reqs" :key="i">↳ {{ r.locale }} · {{ r.via }} · {{ r.keys ?? '?' }} keys　</template>
        </span>
      </div>
    </div>

    <div v-if="o.fullKB" class="foot3">
      <div class="f3" @click="why.open($event, blockWhy)"><div class="fl">⏱ 本步阻塞</div>
        <div class="fv">{{ o.totalMs }}ms<span v-if="slow" class="slow">🐢</span> <span class="mu">4G≈{{ o.g4Ms }}ms</span></div></div>
      <div class="f3"><div class="fl">⚖ 老方案此步</div>
        <div class="fv"><template v-if="o.legacyStepKB">付全量 {{ o.legacyStepKB }}K <span class="mu">4G≈{{ legacyMs }}ms</span></template>
          <template v-else>0 下载 <span class="mu">全款 {{ fullKB }}K 首屏已付</span></template></div></div>
      <div class="f3"><div class="fl">Σ 会话累计</div>
        <div class="fv">{{ o.cumKB }}K <span class="g">−{{ cumPct }}%</span></div></div>
    </div>
  </div>
</template>

<style scoped>
/* 收起时只留标题行。用 CSS 而不是 v-show 逐块包，避免动到已定型的卡片结构 */
.op[data-open="false"] > *:not(.l1) { display: none }
.l1.clk { cursor: pointer; user-select: none }
.l1.clk:hover { background: var(--soft) }
.caret { color: var(--dim); font-size: var(--fs-xs); width: 12px; flex: none }
/* 收起态给一眼能认出这笔干了什么的线索，否则折叠等于藏起来 */
.peek { font: var(--fs-mx) var(--mono); color: var(--mute); flex: none;
  max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.op { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--panel); margin-bottom: 7px }
.l1 { display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-2) 11px; border-bottom: 1px solid var(--line) }
.tm { font: var(--fs-mx) var(--mono); color: var(--grey) }
.lb2 { font-size: var(--fs-sm); font-weight: 600; flex: 1 }
.sum { font: 700 var(--fs-ms) var(--mono); color: var(--blue); cursor: help }
.dls2 { padding: var(--sp-2) 11px; display: flex; flex-direction: column; gap: 5px }
.dl { display: grid; grid-template-columns: 90px 168px 110px 1fr; align-items: center;
  gap: var(--sp-2); font: var(--fs-ms) var(--mono); color: var(--dim) }
.nm { color: var(--ink); cursor: pointer; text-decoration: underline dotted var(--grey) }
.trk { display: flex; height: 9px; background: var(--soft); border-radius: 5px; overflow: hidden }
.trk i { display: block; height: 100% }
.trk .pri { background: var(--blue) } .trk .fb { background: var(--amber) }
.pct { color: var(--ink) } .pct .fbp { color: var(--amber) }
.fbp.clk { cursor: help; text-decoration: underline dotted var(--amber) }
/* 列头：明细行原本裸着，读者不知道每列是什么、条形的两种颜色分别是谁 */
.dl.hd { color: var(--dim); border-bottom: 1px solid var(--line); padding-bottom: 4px; margin-bottom: 2px }
.dl.hd .nm { color: var(--dim); cursor: default; text-decoration: none }
.dl.hd .trk.lg { display: flex; align-items: center; gap: 4px; height: auto;
  background: none; font-size: var(--fs-mx) }
.dl.hd .trk.lg .k { width: 8px; height: 8px; border-radius: 2px; flex: none }
.dl.hd .reqline { color: var(--dim) }
.warn { color: var(--amber) }
.reqline { grid-column: 1 / -1; font-size: var(--fs-mx); color: var(--grey); padding-left: 90px }
.foot3 { display: grid; grid-template-columns: repeat(3, 1fr); border-top: 1px solid var(--line) }
.f3 { padding: 6px 11px; border-right: 1px solid var(--line) }
.f3:last-child { border-right: 0 }
.f3:first-child { cursor: help }
.fl { font-size: var(--fs-xs); color: var(--grey) }
.fv { font: var(--fs-ms) var(--mono); color: var(--ink); margin-top: 1px }
.fv .mu { color: var(--grey) } .fv .g { color: var(--green) } .fv .slow { margin-left: 2px }
</style>
