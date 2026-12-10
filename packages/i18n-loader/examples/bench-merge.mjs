#!/usr/bin/env node
/**
 * 实测：多模块按需加载时，「merge 时机」对重渲染次数的影响。
 *
 * 背景 —— 已核实的两条 vue-i18n 源码事实（迁移自 host-app scripts/i18n/bench-merge.mjs）：
 *   1. vue-i18n.mjs  `const _ref = inBrowser ? ref : shallowRef`
 *      浏览器里 messages 是 ref() 深度响应式，不是 shallowRef。
 *   2. vue-i18n.mjs  mergeLocaleMessage 走 deepCopy 逐 key 写入 reactive 对象。
 *
 * 这是参考实现，不是 i18n-loader 的正式导出 API —— 结论是"批量 merge 是安全侧"，
 * 已经通过 i18nLoader 的 mergeLocale 回调设计落地，不需要库内置合并策略判断。
 * 不参与 unbuild 打包，不进 package.json exports，随源码仓库走 git。
 *
 * 用法: node examples/bench-merge.mjs
 */
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reactive, effect } from '@vue/reactivity'

const here = dirname(fileURLToPath(import.meta.url))
const MOD = join(here, '../playground/fixtures/modules')
const FULL = join(here, '../playground/fixtures/locales/en.json')

const load = (m) => JSON.parse(readFileSync(join(MOD, m, 'en.json'), 'utf8'))
const core = load('core')
const mods = ['wallet', 'payment', 'promotion', 'kyc']
const data = Object.fromEntries(mods.map((m) => [m, load(m)]))
const probe = 'common.button.confirm'

function mountComponent(messages, keys) {
  let renders = 0
  let queued = false
  const runner = effect(
    () => {
      for (const k of keys) void messages[k]
      renders++
    },
    {
      scheduler() {
        if (queued) return
        queued = true
        Promise.resolve().then(() => {
          queued = false
          runner()
        })
      },
    }
  )
  return { get renders() { return renders } }
}

function mergeInto(target, src) {
  for (const k in src) target[k] = src[k]
}

const tick = () => new Promise((r) => setTimeout(r, 0))

const walletKeys = Object.keys(data.wallet).slice(0, 3)
const paymentKeys = Object.keys(data.payment).slice(0, 3)

async function scenario(name, fn) {
  const messages = reactive({ ...core })
  const header = mountComponent(messages, [probe])
  const walletPage = mountComponent(messages, walletKeys)
  const payPage = mountComponent(messages, paymentKeys)
  await tick()
  const b = [header.renders, walletPage.renders, payPage.renders]
  const t0 = performance.now()
  await fn(messages)
  await tick()
  await tick()
  const ms = performance.now() - t0
  const d = [header.renders - b[0], walletPage.renders - b[1], payPage.renders - b[2]]
  console.log(`  ${name.padEnd(36)} Header ${d[0]}  Wallet页 ${d[1]}  Payment页 ${d[2]}   ${ms.toFixed(1).padStart(6)} ms`)
  return d
}

console.log('\n══ 关键问题：merge 会波及无关组件吗？══')
console.log('  三个"组件"分别读 core / wallet / payment 的 key，看各自被重渲染几次\n')

const A = await scenario('A 逐个 merge（错开 12ms 到达）', async (msg) => {
  await Promise.all(mods.map(async (m, i) => {
    await new Promise((r) => setTimeout(r, i * 12))
    mergeInto(msg, data[m])
  }))
})
const B = await scenario('B 同一 tick 内连续 merge', async (msg) => {
  for (const m of mods) mergeInto(msg, data[m])
})
const C = await scenario('C 批量：全部到齐后 merge 一次 ✅', async (msg) => {
  await Promise.all(mods.map((_, i) => new Promise((r) => setTimeout(r, i * 12))))
  mergeInto(msg, Object.assign({}, ...mods.map((m) => data[m])))
})

console.log(`
  → Header（只读 core，与新模块无关）: A=${A[0]}  B=${B[0]}  C=${C[0]} 次
  → Wallet 页（读 wallet 文案）      : A=${A[1]}  B=${B[1]}  C=${C[1]} 次
  → Payment 页（读 payment 文案）    : A=${A[2]}  B=${B[2]}  C=${C[2]} 次`)

console.log(`
── 口径说明（别把这份数据用超范围）──
  测的是：写 reactive 对象 + Vue 微任务调度 → 重渲染次数。这是问题的本质，结论可用。
  数据规模是 playground 手写示例（远小于真实业务），绝对耗时不代表真实数值，只看相对大小关系。
  可以确定的：merge 次数越多、跨的 tick 越多，重渲染次数越多。批量 merge 是安全侧。
`)
