<script setup>
import { ref } from 'vue'

/**
 * 四张架构图就是 docs/arch/ 下的自包含 HTML，vite 侧用 serveArchDocs 中间件
 * 托管到 /arch/*，这里 iframe 直接开 —— 不重画、不转格式，改图改 docs 那边即可。
 */
const DIAGRAMS = [
  { id: 'loading-sequence', label: '加载时序', desc: '进入页面 / 切语种 / 切页面三条链路的先后顺序，每步可点开看源码' },
  { id: 'locale-sources', label: '语种来源', desc: '四个取值点分别从哪拿语种：两个 localStorage key、浏览器语言、服务端档案' },
  { id: 'architecture', label: '系统全景', desc: '四层职责边界、两条管道、宿主接入三档' },
  { id: 'loading-flow', label: '三层防线', desc: 'core 内联 / 守卫 await / missing 自愈，以及两个裸 key 窗口' },
]
const cur = ref(DIAGRAMS[0].id)
const src = id => `/arch/${id}/index.html`
</script>

<template>
  <div class="arch">
    <div class="bar">
      <button v-for="d in DIAGRAMS" :key="d.id" :class="{ on: cur === d.id }"
              :title="d.desc" @click="cur = d.id">{{ d.label }}</button>
      <span class="desc">{{ DIAGRAMS.find(d => d.id === cur)?.desc }}</span>
      <a class="ext" :href="src(cur)" target="_blank" rel="noopener">↗ 新窗口打开</a>
    </div>
    <div class="stage">
      <iframe :key="cur" :src="src(cur)" title="架构图" />
    </div>
  </div>
</template>

<style scoped>
.arch { display: flex; flex-direction: column; height: calc(100vh - var(--h-topnav)); overflow: hidden }
.bar { display: flex; align-items: center; gap: 8px; padding: 10px 16px; border-bottom: 1px solid var(--line) }
.bar button {
  padding: 6px 14px; border: 1px solid var(--line); background: var(--panel);
  color: var(--dim); border-radius: 7px; cursor: pointer; font-size: 13px;
}
.bar button:hover { color: var(--ink) }
.bar button.on { background: var(--info); border-color: var(--info); color: var(--panel) }
.desc { color: var(--dim); font-size: 12px; margin-left: 6px }
.ext { margin-left: auto; color: var(--dim); font-size: 12px; text-decoration: none }
.ext:hover { color: var(--ink) }
/* 不硬编码底色：图自身跟随系统主题，这里用 token 保持与外框一致 */
/* 图自己不带宽度约束（archify 产的两张是全宽的），所以在这里兜住：
   限宽 + 居中 + 两侧留白，别让内容顶到屏幕边 */
.stage { flex: 1; min-height: 0; padding: var(--sp-4) var(--sp-5) var(--sp-5);
  display: flex; justify-content: center }
iframe { width: 100%; max-width: var(--w-wide); height: 100%; border: 1px solid var(--line);
  border-radius: var(--r-lg); background: var(--panel) }
</style>
