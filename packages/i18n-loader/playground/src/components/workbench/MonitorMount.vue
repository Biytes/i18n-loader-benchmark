<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { createI18nMonitor } from '@demo/i18n-loader/monitor'

/**
 * monitor 提到模块级单例：SPA 里离开再回来会重复 new，
 * 而它内部的 PerformanceObserver 从不 disconnect → 字节统计翻倍、浮球叠罗汉。
 */
let mon = null
const el = ref(null)
onMounted(() => {
  mon ??= createI18nMonitor({ baselineKB: 985, match: /mock-cdn|mock-api/, title: 'i18n monitor（嵌入演示）' })
  mon.mount(el.value)
})
onUnmounted(() => { mon?.destroy?.(); mon = null })
</script>

<template><div ref="el" class="monmount" /></template>
<style scoped>.monmount { position: absolute; inset: 0; pointer-events: none }</style>
