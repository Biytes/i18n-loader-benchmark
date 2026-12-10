import { ref } from 'vue'

/**
 * 「数字可追溯」铁律的载体：任何上屏的数字都能点开看算式与来源。
 * 模块级单例 —— 全站只有一个浮层实例，挂在 App.vue 根上。
 */
const shown = ref(null)   // { t: 标题, f: 算式, s: 来源, x, y }

export function useWhy() {
  const open = (ev, payload) => {
    if (!payload) return
    ev.stopPropagation()
    const r = ev.currentTarget.getBoundingClientRect()
    shown.value = { ...payload, x: r.left, y: r.bottom + 8 }
  }
  const close = () => { shown.value = null }
  return { shown, open, close }
}
