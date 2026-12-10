<script setup>
import { computed } from 'vue'
import { useCore } from '../../composables/useCore'

/** 一条文案。原生版是 T(key) 拼 HTML 字符串，这里改成组件 —— 拆掉 531 行的关键一步 */
const p = defineProps({ k: String })
const { s, A } = useCore()
const st = computed(() => (s.value, A.keyState(p.k)))   // 读 s.value 建立依赖
const txt = computed(() => (s.value, A.t(p.k)))
</script>

<template>
  <span class="t" :class="st">{{ txt }}</span><span v-if="s.devMode" class="kk">{{ k }}</span>
</template>

<style scoped>
.t.fallback { border-bottom: 1px dashed var(--amber) }
.t.missing { color: var(--red); border-bottom: 1px dashed var(--red); cursor: help }
.kk { font: var(--fs-mx) var(--mono); color: var(--violet); margin-left: 4px; opacity: .8 }
</style>
