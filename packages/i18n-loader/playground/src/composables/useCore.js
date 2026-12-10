import { shallowRef, triggerRef } from 'vue'
import * as A from '../app-core'

/**
 * app-core（可变 state 对象 + listener）↔ Vue 响应式 的桥。模块级单例，订阅一次。
 *
 * 为什么是 shallowRef + triggerRef 而不是 reactive(A.state)：
 *   app-core 内部所有写入走的是 raw 对象（`state.route = path`），不经过 Proxy，
 *   reactive 的 trigger 永不触发 —— 首屏看着对，之后全不更新，且不报错（静默失效）。
 *   triggerRef 无视值相等强制触发，与 emit() 的「有东西变了，全量重渲染」语义 1:1 对应。
 *   粒度是「整个 state 脏了」，等价于原生版的 renderAll()，Vue 的 diff 只会比它更省。
 */
const snap = shallowRef(A.state)
A.onChange(() => triggerRef(snap))

let booted = false
/** 幂等：只有工作台需要 boot，首页不 boot（它只要 manifest，boot 会白打网络并重置状态） */
export async function ensureBooted(dataset = 'web-portal', locale = 'en') {
  if (booted) return
  booted = true
  await A.boot(dataset, locale)
}

/** s = state 快照（模板里直接 s.route / s.ops）。注意：s.route 是假 App 的路由，与 SPA 的 spaRoute 是两回事 */
export function useCore() {
  return { s: snap, A }
}
