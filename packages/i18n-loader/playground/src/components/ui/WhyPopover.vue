<script setup>
import { computed } from 'vue'
import { useWhy } from '../../composables/useWhy'

const { shown, close } = useWhy()
const W = 380
// 贴边翻转：靠右时改为右对齐，避免溢出视口（旧版硬编码 400 宽度且不翻转，窄窗口必溢出）
const pos = computed(() => {
  if (!shown.value) return {}
  const left = Math.max(12, Math.min(shown.value.x, innerWidth - W - 12))
  return { left: left + 'px', top: shown.value.y + 'px', width: W + 'px' }
})
</script>

<template>
  <Teleport to="body">
    <div v-if="shown" class="why-mask" @click="close">
      <div class="why" :style="pos" @click.stop>
        <div class="why-t">{{ shown.t }}</div>
        <div class="why-f">{{ shown.f }}</div>
        <div class="why-s">来源：{{ shown.s }}</div>
      </div>
    </div>
  </Teleport>
</template>

<style>
.why-mask { position: fixed; inset: 0; z-index: 90 }
.why { position: fixed; background: var(--panel); color: var(--ink);
  border: 1px solid var(--line); border-radius: var(--r-md); box-shadow: var(--sh-pop);
  padding: var(--sp-3) var(--sp-4); font-size: var(--fs-sm); line-height: 1.6 }
.why-t { font-weight: 700; margin-bottom: var(--sp-2) }
.why-f { font-family: var(--mono); font-size: var(--fs-ms); background: var(--soft);
  border-radius: var(--r-sm); padding: var(--sp-2) var(--sp-3); white-space: pre-wrap; word-break: break-all }
.why-s { color: var(--dim); font-size: var(--fs-xs); margin-top: var(--sp-2) }
</style>
