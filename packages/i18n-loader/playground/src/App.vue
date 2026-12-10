<script setup>
import { ref, computed, onMounted } from 'vue'
import WorkbenchView from './views/WorkbenchView.vue'
import SandboxView from './views/SandboxView.vue'
import RulesView from './views/RulesView.vue'
import ArchView from './views/ArchView.vue'
import WhyPopover from './components/ui/WhyPopover.vue'

/**
 * 四个页面，一个 ref 就够，不值一个路由层。
 * 保留 hash 是为了刷新不丢页、也方便把 #/sandbox 直接发给要接入的同事。
 */
const TABS = [
  { id: 'workbench', label: '观测工作台', desc: '看 loader 真实跑起来是什么样', c: WorkbenchView },
  { id: 'sandbox', label: '接入检测', desc: '丢进你的词条表，出拆分方案', c: SandboxView },
  { id: 'rules', label: '规则与判例', desc: '边缘 case 怎么判 · key 怎么起 · 声明表怎么改', c: RulesView },
  { id: 'arch', label: '架构图', desc: '加载时序 / 系统全景 / 三层防线', c: ArchView },
]
// 只存 id 不存组件对象 —— 把组件塞进 ref 会被 Vue 做成响应式代理并告警
const curId = ref(TABS.find(t => t.id === location.hash.slice(2))?.id ?? TABS[0].id)
const cur = computed(() => TABS.find(t => t.id === curId.value) ?? TABS[0])
const go = (t) => { curId.value = t.id; location.hash = '#/' + t.id }
addEventListener('hashchange', () => {
  const t = TABS.find(t => t.id === location.hash.slice(2))
  if (t) curId.value = t.id
})

/**
 * 主题：默认跟随系统（不写 data-theme），手动切时才落 localStorage 覆盖。
 * 必须跟 docs/arch 那三张图统一策略 —— 它们是 prefers-color-scheme 的，
 * playground 若强制暗色，系统为亮色时 iframe 会白底撞暗框。
 */
const theme = ref(localStorage.getItem('pg-theme') || '')   // '' = 跟随系统
const sysDark = () => matchMedia('(prefers-color-scheme: dark)').matches
const isDark = computed(() => theme.value ? theme.value === 'dark' : sysDark())
const applyTheme = () => {
  if (theme.value) document.documentElement.setAttribute('data-theme', theme.value)
  else document.documentElement.removeAttribute('data-theme')
}
const toggleTheme = () => {
  theme.value = isDark.value ? 'light' : 'dark'
  localStorage.setItem('pg-theme', theme.value)
  applyTheme()
}
onMounted(applyTheme)
</script>

<template>
  <div class="app">
    <nav class="topnav">
      <span class="brand">i18n<i>-</i>loader</span>
      <a v-for="t in TABS" :key="t.id" href="javascript:void 0"
         :class="{ on: curId === t.id }" :title="t.desc" @click="go(t)">{{ t.label }}</a>
      <span class="sp" />
      <button class="icon" :title="isDark ? '切到亮色' : '切到暗色'" @click="toggleTheme">
        {{ isDark ? '☀' : '☾' }}
      </button>
    </nav>
    <component :is="cur.c" />
    <WhyPopover />
  </div>
</template>

<style scoped>
.app { min-height: 100vh; background: var(--bg); color: var(--ink) }
</style>
