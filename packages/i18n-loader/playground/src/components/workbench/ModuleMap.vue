<script setup>
import { computed } from 'vue'
import { useCore } from '../../composables/useCore'

const { s, A } = useCore()
const emit = defineEmits(['open'])
const rows = computed(() => Object.fromEntries((s.value.analysis?.rows ?? []).map(r => [r.mod, r])))
const list = computed(() => {
  const M = s.value.manifest; if (!M) return []
  const loc = s.value.locale, coreName = M.coreModule ?? 'core'
  return Object.entries(M.modules)
    .sort((a, b) => (b[1][loc]?.gzKB ?? 0) - (a[1][loc]?.gzKB ?? 0))
    .map(([m, v]) => {
      const isCore = m === coreName
      const on = isCore || !!s.value.loaded[`${loc}::${m}`]
      const r = rows.value[m]
      return { m, isCore, on, keys: v[loc]?.keys, gzKB: v[loc]?.gzKB, r,
        // ×20 放大：真实利用率常在 1% 以下，不放大条形全是空的看不出差异
        usePct: r && r.total ? Math.min(r.read / r.total * 100 * 20, 100) : 0 }
    })
})
const toggle = (c) => c.on && !c.isCore ? A.unloadModule(c.m) : A.loadModules([c.m])
</script>

<template>
  <div class="mmap">
    <div v-for="c in list" :key="c.m" class="mm" :class="{ on: c.on, core: c.isCore }" @click="emit('open', c.m)">
      <span v-if="!c.isCore" class="act3" @click.stop="toggle(c)">{{ c.on ? '卸载' : '加载' }}</span>
      <span v-else class="act3 static">常驻</span>
      <div class="nm2"><span class="dot" />{{ c.m }}</div>
      <div class="sz">{{ c.keys ?? '–' }} keys · {{ c.gzKB ?? '–' }} KB</div>
      <template v-if="c.r && c.r.read">
        <div class="use">本页用了 {{ c.r.read }} 条<template v-if="['bad','warn'].includes(c.r.verdict)"> ⚠</template></div>
        <div class="ub"><i :style="{ width: c.usePct + '%' }" /></div>
      </template>
      <div v-else-if="c.on && !c.isCore" class="use dim">本页未用到</div>
    </div>
  </div>
</template>

<style scoped>
/* 原来写死 5 列：容器越宽卡片越胖，而卡片里只有「N keys · N KB」一行，全是空白。
   改成按最小宽度铺，容器窄了自动减列。 */
.mmap { display: grid; grid-template-columns: repeat(auto-fill, minmax(186px, 1fr)); gap: 6px }
.mm { position: relative; border: 1px solid var(--line); border-radius: var(--r-md);
  padding: var(--sp-2) 9px; background: var(--panel); cursor: pointer; overflow: hidden }
.mm.on { border-color: var(--green) } .mm.core { border-color: var(--blue) }
.mm .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--grey);
  display: inline-block; margin-right: 5px }
.mm.on .dot { background: var(--green) } .mm.core .dot { background: var(--blue) }
.nm2 { font-size: var(--fs-sm); font-weight: 600 }
.sz { font: var(--fs-mx) var(--mono); color: var(--dim); margin-top: 2px }
.use { font-size: var(--fs-xs); color: var(--amber); margin-top: 3px }
.use.dim { color: var(--grey) }
.ub { height: 3px; background: var(--soft); border-radius: 2px; margin-top: 3px; overflow: hidden }
.ub i { display: block; height: 100%; background: var(--green) }
.act3 { position: absolute; right: 5px; top: 5px; font-size: var(--fs-xs); color: var(--dim);
  border: 1px solid var(--line); border-radius: var(--r-sm); padding: 1px 5px; opacity: 0; transition: opacity .15s }
.mm:hover .act3 { opacity: 1 }
.act3:not(.static):hover { color: var(--ink); border-color: var(--dim) }
.act3.static { cursor: default }
</style>
