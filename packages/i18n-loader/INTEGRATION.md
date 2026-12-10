# 接入 i18n-loader 的模块化加载

> 给要接入的前端同事。想知道**为什么这么设计**看 [DESIGN.md](./DESIGN.md)。
>
> 最后核对：2026-10-28，逐条对照 host-app `release` 上线中的 web-portal（`apps/web-portal/src/lang/loadBuckets.ts`、`lang/index.ts`、`routers/middleware.ts`）。本文代码与线上不一致时以线上为准，并回来改这里。

## 0. 先选路：你的词条从哪来？

两条路的**运行时 API 完全不同**，先选对再往下看。

```
词条只存在于构建产物（跑 i18n:pull 拉下来的 json）
  └─ 走「本地 chunk 桶」→ createLocalBucketRuntime + i18nBucketsPlugin
     ✅ web-portal 生产验证：首屏 301.2 → 68.3 KB gz（−77.3%）

平台接口支持按 moduleName 下发（P2 规划中，接口尚未上线）
  └─ 走「网络桶」→ createModuleLoader
     ⚠️ 未在任何项目生产验证，接口就位后再用

只想要整语言维度的加载，不切桶
  └─ 只用 i18nLoader，本文不用看，你什么都不用改
```

本文主线是**第一条**（本地 chunk 桶）。第二条见 [§6](#6-网络桶createmoduleloader)。

---

## 1. 最小 MVP

四步，跑通「首屏只装 core、进路由才拉对应桶」。以 vite + vue-i18n 为例。

### 先分清：哪些是你写的，哪些是机器生成的

**你只写 3 个文件，其余全是构建产物**（跑一次 dev / build 就有，删了会重新生成）：

| 文件 | 谁产生 | 进 git | 作用 |
|---|---|---|---|
| `i18n/modules.<app>.json` | ✍️ **你手写** | ✅ 提交 | **声明表**：哪些 key 前缀归哪个模块、配什么路由。唯一需要人工维护的文件 |
| `host-app.config.ts` 的插件配置 | ✍️ **你手写** | ✅ 提交 | 两行接线：告诉插件声明表在哪、词条目录在哪 |
| `src/lang/loadBuckets.ts` | ✍️ **你手写** | ✅ 提交 | ~30 行配置壳，提供 4 件包拿不到的本地事实 |
| `src/lang/json/*.json` | 🤖 `i18n:pull` 拉取 | ❌ gitignore | 平台下发的全量词条（本来就有，非本方案引入） |
| `src/lang/modules/<桶名>/*.json` | 🤖 **插件切分** | ❌ gitignore | 按声明表切出来的桶 |
| `src/lang/modules/_prefixMap.json` | 🤖 **插件派生** | ❌ gitignore | 「key 前缀 → 桶名」反查表，运行时 `missing` 自愈用 |
| `src/lang/modules/_manifest.json` | 🤖 **插件派生** | ❌ gitignore | 每模块 × 每语言的 key 数与 gz 体积，体检用 |

> 下划线开头的文件（`_prefixMap.json` / `_manifest.json`）是产物标记，**永远不要手写**。它们从声明表自动派生，手改下次构建就被覆盖。

### ① 写声明表 `i18n/modules.<app>.json`

**声明表**是整套方案里**唯一需要人工维护的文件**：它声明「哪些 key 前缀归哪个模块、每个模块对应什么路由」。切桶产物、前缀反查表、路由映射全部从它派生，改模块划分只改这一个文件。

```json
{
  "$schema": "../node_modules/@demo/i18n-loader/schema/modules.schema.json",
  "app": "web-portal",
  "coreModule": "core",
  "emitLocales": ["all"],
  "modules": {
    "wallet": { "prefixes": ["wallet"], "routes": "^/wallet" }
  }
}
```

`emitLocales: ["all"]` = 扫词条目录，有几个语种切几个（各 app 语种数不同，不用手写）。

### ② vite 配置挂插件

```ts
import { i18nBucketsPlugin } from '@demo/i18n-loader/vite'

export default {
  plugins: [
    i18nBucketsPlugin({
      declPath: '../../i18n/modules.web-portal.json',  // 相对 vite root
      langDir: 'src/lang/json',                    // 平台词条目录
      missingLangHint: '先跑 npm run gen:i18n 拉词条',
    }),
  ],
  json: { stringify: true },   // 桶 json 走 JSON.parse 而非对象字面量，解析更快
}
```

> ⚠️ **`declPath` / `langDir` 是文件系统路径，不能用 `@` 别名。**
> 它们走 Node 的 `path.resolve(viteRoot, ...)` 直接读盘，而 `@` 是 vite 的 `resolve.alias`——只在模块 `import` 时生效。插件跑在 `config` 钩子里（比 alias 定型还早），拿不到别名表。
>
> **基准点是 vite root**，通常就是放 vite/host-app 配置的那个 app 目录。以 web-portal 为例：root = `apps/web-portal`，所以 `'../../i18n/modules.web-portal.json'` 指向仓库根的 `i18n/`。
>
> 嫌 `../../` 容易数错，可以传绝对路径：
> ```ts
> import { fileURLToPath } from 'node:url'
> import { dirname, resolve } from 'node:path'
> const here = dirname(fileURLToPath(import.meta.url))
> // …
> declPath: resolve(here, '../../i18n/modules.web-portal.json'),
> ```
> 路径写错时插件会直接抛 `[i18n-buckets] 声明表不存在: <解析后的绝对路径>`，报错里带算出来的完整路径，照着看一眼就知道差几层。

插件在 `config` 钩子同步执行，dev 冷启动和 build 前都跑，产出：

```
src/lang/modules/          ← 🤖 整个目录都是插件生成的，一个文件都不用你写
├─ core/    en.json  zh-CN.json …     常驻桶，被 index.ts 静态 import，跟首屏走
├─ wallet/  en.json  zh-CN.json …     业务桶，进对应路由才懒加载
├─ _manifest.json                      派生：每模块 × 每语言的 key 数与 gz 体积，体检用
└─ _prefixMap.json                     派生：key 前缀 → 桶名 的反查表，missing 自愈用
```

**这个目录要 gitignore**（`/src/lang/modules/`）—— 和 `i18n:pull` 拉下来的词条 json 同性质，都是构建期生成物，删掉跑一次 dev 就回来。**改声明表后不用手动同步这里的任何文件**，下次构建自动重切。

### ③ 建 runtime

```ts
// src/lang/loadBuckets.ts
import { createLocalBucketRuntime } from '@demo/i18n-loader'
// declMap = 声明表：你手写维护的那个 json，声明哪些 key 前缀归哪个模块
import declMap from '../../../../i18n/modules.web-portal.json'
// prefixMap = 构建产物，插件自动生成，不用你维护（见下表）
import prefixMap from './modules/_prefixMap.json'

// third-i18n 把 i18n.global 本身挂到 window.i18nInstance，这里不存在第二层 .global；
// `?? inst` 兜住将来改成挂整个实例的情况
const i18nGlobal = (): any => {
  const inst = (window as any).i18nInstance
  return inst?.global ?? inst
}

const runtime = createLocalBucketRuntime({
  files: import.meta.glob('./modules/*/*.json'),
  prefixMap,
  declMap,
  // 当前语言的 locale key，如 'en_US'。每次调用时读，不是快照。
  // ⚠️ 别在这里 import i18n 实例：lang/index.ts 要 import 本文件拿 missing，
  // 本文件再 import index.ts 就成环（加载顺序决定谁拿到 undefined）。
  // 读 third-i18n 挂在 window 上的实例，见下方 i18nGlobal
  currentLocale: () => i18nGlobal()?.locale ?? 'en_US',
  // locale key 转成产物文件名：'en_US' → 'en'，按你的平台约定
  localeToFile: (localeKey) => LOCALE_TO_FILE[localeKey] || 'en',
  debug: import.meta.env.DEV,
})

export const bindBucketMerge = (mergeFn) => runtime.bindMerge(mergeFn)
export const createMissingHandler = () => runtime.missing
// path 是路由路径，如 '/wallet/home'
export const ensureBucketsForPath = (path: string) => runtime.ensureForPath(path)
// localeKey 如 'zh_CN'：切语言前把桶按目标语言预拉就位
export const preloadLocaleBuckets = (localeKey: string) => runtime.preloadLocale(localeKey)
```

这四样必须由宿主提供，包替不了 —— 逐个说明它们是什么、要不要你维护：

| 参数 | 是什么 | 谁生成 / 要不要维护 |
|---|---|---|
| `files` | `import.meta.glob` 扫出来的桶文件表，形如 `{ './modules/wallet/en.json': () => import(...) }` | vite 编译期语法自动展开。写一行就行，不用维护。**包拿不到它**——glob 必须写在宿主源码里才能被 vite 编译 |
| `declMap`（**声明表**） | 就是你手写的 `i18n/modules.web-portal.json`：声明哪些 key 前缀归哪个模块、每个模块配什么路由正则 | **唯一需要人工维护的文件**。新增模块就改它，其余一切都从它派生 |
| `prefixMap`（`_prefixMap.json`） | 「key 前缀 → 桶名」的反查表，形如 `{ maxSeg: 2, map: { wallet: 'wallet', kyc: 'kyc' } }`。运行时 `missing` 自愈靠它 O(1) 算出一个陌生 key 属于哪个桶 | ❗ **构建产物，插件从声明表自动派生**，跟桶 json 一起生成。不要手写、不要提交 git。之所以派生而不是运行时直接读声明表，是为了避免构建期与运行期两套匹配逻辑漂移 |
| `currentLocale` | 一个函数，返回当前语言的 locale key（如 `'en_US'`） | 你的 i18n 实例挂在哪、locale 怎么读，包不替你假设。写成函数而非值，因为切语言后要能读到新值；**从 window 读实例，不要 import `lang/index.ts`**（会和它形成循环依赖） |
| `localeToFile` | locale key 转产物文件名：`'en_US'` → `'en'`、`'zh_CN'` → `'zh-CN'` | 平台词条文件的命名约定，各项目不同。不传则原样返回（产物按 locale key 命名时零配置） |

### ④ 接进 i18n 实例

```ts
// src/lang/index.ts
import coreLocale from './modules/core/en.json'   // ← 从全量 json 换成 core 桶
import { bindBucketMerge, createMissingHandler } from './loadBuckets'

const i18n = createI18n({
  messages: { en_US: { ...coreLocale } },
  fallbackLocale: 'en_US',
  missing: createMissingHandler(),    // 动态拼接 key 的自愈兜底
})

// 迟绑定解循环依赖：实例要 missing、missing 要 runtime、runtime 要实例的 merge。
// 【只补空、不覆盖】桶是构建期快照，i18nLoader 拉的远端全量才是运行时真值。
// 远端一旦 merge 进表，之后任何桶加载（进新路由 / 切语言预拉 / miss 自愈）都不许把 key 打回快照值，
// 否则平台改了文案，用户跳个路由又变回旧的（热更新失效）。远端那条链仍用 mergeLocaleMessage 覆盖，真值永远赢。
// 依赖 vue-i18n 扁平存点分 key（third-i18n 未开 flatJson），`k in existing` 才成立
bindBucketMerge((localeKey, data) => {
  const existing = i18n.global.getLocaleMessage(localeKey) ?? {}
  const fresh: Record<string, string> = {}
  for (const k in data) {
    if (!(k in existing))
      fresh[k] = data[k]
  }
  if (Object.keys(fresh).length)
    i18n.global.mergeLocaleMessage(localeKey, fresh)
})
```

> ❌ 不要写成 `bindBucketMerge((k, d) => i18n.global.mergeLocaleMessage(k, d))`。功能上能跑、测试也会绿，
> 但会让平台热更新静默失效 —— 这是本方案最隐蔽的一个坑。

```ts
// 路由守卫：进页面前把该页的桶 await 就位。
// 放在鉴权 / 重定向等步骤【之后】—— 要被重定向走的导航不该为词条买单。
// 先判热路径（远端全量已 merge 时桶是纯冗余，见 §3），没命中才等桶
router.beforeEach(async (to) => {
  // …鉴权、重定向等既有步骤…
  if (!bucketsAlreadyMerged(to.path))
    await ensureBucketsForPath(to.path)
})
```

web-portal 的守卫是一条步骤链（`routers/middleware.ts` 的 `portalIdentityGuardSteps`），这一步排在 `handleAuthorityStep` 之后、`handleStartLoadingStep` 之前。

**到这里就能跑了。** 验收：起 dev，控制台应出现 `[i18n-buckets] ✓ N 语种 × M 桶`；进 `/wallet` 时 Network 出现独立的 `wallet` chunk 且只请求一次。

---

## 2. 划边界：`modules.<app>.json`

```json
{
  "app": "web-portal",
  "platformProject": "au-prod-cp",
  "coreModule": "core",
  "emitLocales": ["all"],
  "crossModuleKeys": ["wallet.entry.title"],
  "modules": {
    "wallet":     { "prefixes": ["wallet"], "routes": "^/wallet(?!/earn)" },
    "walletEarn": { "prefixes": ["wallet.earn"], "routes": "^/wallet/earn" },
    "promotion":  { "groups": ["promotion"], "routes": "^/promotion" },
    "worldCup":   { "prefixes": ["worldCupUnited"], "routes": "^/worldCup",
                    "note": "2026 世界杯活动，赛后可整块删除" }
  },
  "health": { "warnCoreGzKB": 90, "warnModuleGzKB": 50 }
}
```

配上 `$schema` 后编辑器有补全，字段写错当场标红。以 `_` 开头的字段（`_doc` 等）是给人读的注释，工具忽略。

### prefixes 还是 groups？

| | 用途 | 变更成本 | 生命周期 |
|---|---|---|---|
| `groups` | 平台上的业务组，粗归属兜底 | 高（跨项目、含后端 key） | 组织架构 |
| `prefixes` | 项目内细切分，**优先级更高** | ≈0（改一行 json） | 一个活动 |

**默认用 `groups`**，让平台分组接管归属。只在平台分组表达不了的时候加 `prefixes` —— 典型场景是把一个短期活动从大组里拆出来。

### 归属判定：四级回退

```
① crossModuleKeys 命中     → core        人工白名单
② 项目前缀最长匹配          → 对应模块     显式意图，压过分组
③ 平台分组已在表中注册      → 对应模块     粗归属兜底
④ 都没命中                 → core        铁律：切分绝不让 key 消失
```

⚠️ **分组必须在表里注册才生效**。平台上标了 `growth`，但没有任何模块声明 `groups: ["growth"]`，这些 key 照样落 core。

⚠️ 前缀按**段边界**匹配：`wallet` 命中 `wallet.home.x`，但**不**命中 `walletEarn.x`。

### 什么该进 core

判据只有一个：**这条 key 什么时候要被渲染**。

```
首屏就要（菜单/导航/全局错误码/Toast/兜底文案）  → crossModuleKeys 显式列举
只在某个路由或弹窗出现                          → 对应模块
多处都要但都不在首屏                            → 少于 20 条就提进 core，别纠结
```

维护者是谁、代码在哪个包、属于哪个业务域，**都不参与这个判断**。

### 定期体检

```js
import { checkHealth, lintModulesMap } from '@demo/i18n-loader/tools'
checkHealth({ map, manifest, results })
```

四条：`core-too-big` / `module-too-big` / `dead-prefix` / `empty-module`。

**`dead-prefix` 最值得看** —— 它告诉你哪些前缀声明认领了 0 条 key，多半是手打拼错（真实案例：`transcationHistory`，transaction 少个 a）。

---

## 3. 完整接入：防裸 key 的三层

MVP 只做了第二层。生产环境三层都要，缺一层就是某个场景下用户看到裸 key。

| 层 | 做什么 | 漏了会怎样 |
|---|---|---|
| L1 core 静态内联 | 首屏与全站公共文案跟着入口走 | 首屏白屏 |
| L2 路由守卫 `ensureForPath` | 进路由前 await 该页桶，**fail-open**（默认 800ms 超时照样放行） | 冷缓存深链首帧裸 key |
| L3 `missing` 自愈 | 反查 key 归属桶 → 异步补拉 → 到达后响应式重渲染 | 动态拼接的 key（`t(\`wallet.\${type}.title\`)`）构建期抓不到，落错桶就是永久裸 key |

L3 是整套方案能落地的关键：**它把声明表从「正确性契约」降级为「性能优化」**。漏配一条的代价是一帧旧行为，不是白屏 —— 所以不需要穷举所有前缀 × 路由的映射。

### 热路径：远端全量已到时跳过桶

桶是远端全量按前缀的无损切片。远端全量命中 IndexedDB 并 merge 进表后，再拉桶是纯冗余 —— web-portal 实测 `/home → /wallet` 点击链路上这一步白等 **635ms / 72KB**。包目前没有提供这个判断，宿主自己写在 `loadBuckets.ts`：

```ts
const routeBuckets: Array<[string, RegExp]> = []
for (const [mod, def] of Object.entries(declMap.modules)) {
  if (!def.routes) continue
  try { routeBuckets.push([mod, new RegExp(def.routes)]) }
  catch { /* 坏正则由构建期 lint 报 */ }
}
const bucketsForPath = (path: string) =>
  routeBuckets.filter(([, re]) => re.test(path)).map(([mod]) => mod)

/** 目标路由的词条是否已在表里 —— 命中即跳过本地桶 */
export function bucketsAlreadyMerged(path: string): boolean {
  const buckets = bucketsForPath(path)
  if (!buckets.length) return true                       // 该路由没有桶，无可等待
  const prefixes = buckets.flatMap(mod => (declMap.modules as any)[mod]?.prefixes ?? [])
  if (!prefixes.length) return false                     // 桶没声明前缀，保守回退去拉
  const g = i18nGlobal()
  const messages = g?.getLocaleMessage?.(g?.locale)
  if (!messages) return false
  const keys = Object.keys(messages)
  return prefixes.every(p => keys.some(k => k === p || k.startsWith(`${p}.`)))
}
```

判据刻意查「表里有没有这批词」，不查「IndexedDB 有没有缓存」：`i18nLoader` 先异步读缓存再 merge，**缓存存在 ≠ 已 merge**，用缓存判会在中间窗口误跳过而出裸 key。查真值则没有时序假设，冷缓存、切语种未回、merge 未完成时一律回退到加载桶。

> ⚠️ 已知局限：按前缀扫是粗判。若以后把同一域拆出嵌套前缀的桶（如 `wallet` 与 `wallet.earn` 分成两个桶），
> `wallet.earn.*` 也会被算成 `wallet` 的命中而误跳过。那时改用 `createBucketResolver(prefixMap)` 按 key 反查归属再判。

### 切语言不闪回（TASK-101）

切语言时 UI 标签先变新语言、`locale` 后变，中间那段正文会**闪回旧语言**。包提供 `switchLocaleWhenReady` 守这段时序，**其余步骤留你自己编排**：

```ts
async function changeLanguage(lang: string, opts?: { persist?: boolean }) {
  const localeKey = normalize(lang)
  await preloadLocaleBuckets(localeKey).catch(() => {})   // 桶先按目标语言就位
  if (opts?.persist !== false) savePreference(localeKey)  // 你的业务分支
  await switchLocaleWhenReady({
    load: (onFirstMerge) => loadI18nMessage(localeKey, onFirstMerge),
    setLocale: () => { i18n.global.locale = localeKey },
  })
}
```

`switchLocaleWhenReady` 只做两件事：词条**首次 merge 就位**那一刻立即切 locale；加载链跑完仍一条都没 merge（缓存/chunk/网络全失败）也切过去，让 `fallbackLocale` 兜底渲染而不是卡在旧语言。

**`preloadLocaleBuckets` 只拉 core + 当前路由命中的桶**，不含本次会话逛过的历史桶。切 `locale` 触发的是当前 DOM 里 `t()` 的重渲染，已离开页面的组件早就卸载了，它的词条这一帧没有消费方；用户切回去时由 L2 路由守卫拉，那是页面切换、本就有加载窗口。**并发因此只与当前页面有关，不随模块总数增长** —— web-portal 在 `/home` 逛全站后切一次语言：8 个 chunk → 1 个。

代价是切语言那一刻若正开着来自懒加载桶的全局弹窗（teleport 到 body、不受路由管），它会闪一帧裸 key，由 L3 `missing` 自愈补上。

`onFirstMerge` 要透传给 `i18nLoader` 的同名选项才有信号。

### hover 预载：别把版本查询接口打爆

用户 hover 语言项时提前拉，点选时词条已就位。但菜单反复开合会重复触发，`createSessionPreloader` 做会话级去重（**失败自动出集，允许下次重试**）：

```ts
const preloadLanguage = createSessionPreloader(async (localeKey: string) => {
  preloadLocaleBuckets(localeKey).catch(() => {})   // 桶（本地 chunk，很快）
  await loadI18nMessage(localeKey)                   // 词条（走 version 查询）
})

// <li @mouseenter="preloadLanguage('zh_CN')">
```

不传 `onFirstMerge` —— 预载只 merge 词条，**绝不改全局 locale**，对当前页面零副作用。

---

## 4. 分场景 case

### Case A：标准 SPA，词条在构建产物里（web-portal）

就是 §1 + §3 的完整形态。实测数据：27 语种 × 8 桶，首屏 i18n **301.2 → 68.3 KB gz**。

### Case B：目录层级或语种数不同（partner-portal）

**先评估值不值得接。** 2026-10-28 实测 partner-portal 的全量 en 词条（`apps/partner-portal/src/infra/lang/json/en.json`）：

| 项 | partner-portal | web-portal（对照） |
|---|---|---|
| keys | 2021 | 11493 |
| 全量 gz | 42.6 KB | 321 KB |
| 最大前缀 | `kyc` 618 keys / 11.9 KB | `wallet`、`promotion` 等多个 30 KB+ |
| 切桶后首屏可省 | 约 15~25 KB gz | 233 KB gz |

`kyc` 之后的 `vib` / `promotion` / `withdraw` 各约 2.5 KB，`payment` 只有 0.7 KB，低于定稿的单桶下限 2 KB gz。
**能单独成桶的实际只有 `kyc`**，此前「2538 keys → kyc / payment / vib / promo 四桶」的结论已过时（词条治理后 key 减少）。

首屏省 15~25 KB 在线上基本感知不到（web-portal 省 233 KB，线上 p75 都测不出可分辨的变化，见 2026-10-28 性能快照）。所以：

```
为了性能          → 不建议接运行时，收益低于噪声
为了规范与治理    → 只接规范层：写单 core 桶的 modules.partner-portal.json，让 i18n:check 覆盖到，运行时一行不改（同 Case C）
确实要接运行时    → 只切 kyc 一个桶，按 §1 + §3 全套接，三处路径差异见下
```

同构接入时只有三处与 web-portal 不同：

```ts
// ① langDir 深一层（partner-portal 的词条在 src/infra/lang/json，静态 import 在 src/infra/lang/i18nInstance.ts）
i18nBucketsPlugin({ declPath: '../../i18n/modules.partner-portal.json', langDir: 'src/infra/lang/json' })
// ② declMap 的相对路径跟着变（多一层 ..）
import declMap from '../../../../../i18n/modules.partner-portal.json'
// ③ cacheType 按环境分流是你自己的事，照传即可
cacheType: isAppH5() ? 'localStorage' : 'indexedDB'
```

**语种数不用配**：`emitLocales: ["all"]` 扫目录，有几个语种切几份。桶怎么划分要**看真实词条数据**定，别照抄别的 app，也别照抄本文的旧数字 —— 接入前先跑一次插件看 `_manifest.json` 里每个桶的 gz 体积，低于 2 KB 的并回 core。

### Case C：阻塞式 mount、零网络（mobile-app）

**这类不要接桶。** 判据：

```
词条在 app.mount() 之前 await 完成  →  没有裸 key 窗口
  →  missing 自愈、onFirstMerge 防闪回的前提都不存在
  →  接了只是徒增复杂度
```

mobile-app 就是这形态：一张 `I18N_PATH_MAP` 把业务 json 和组件库语言包成对懒加载，mount 前 `await` 完。它只需要**纳入规范层**：写一份单 core 桶的 `modules.mobile-app.json`，让 `i18n:check` 的前缀守卫和健康度覆盖到，运行时一行不改。

真要减它的首屏体积，最薄的改法也不是切桶，而是把静态 `import enLocale` 换成复用它已有的懒加载通道取当前语言。

### Case D：老项目只用 `i18nLoader`

**零改动。** 不 import 新 API、不挂插件 = 完全走原路径。唯一要知道的行为差异见 §7 最后一条。

---

## 5. 开关与回滚

**声明表的 `modules` 就是总开关**，不需要额外的 `enabled` 参数：

```jsonc
"modules": {}     // ← 置空：所有 key 落 core，产出的 core = 全量词条
```

置空后：

- 产物结构不变（仍是 `modules/core/<locale>.json`），**宿主代码一行都不用改**
- `import './modules/core/en.json'` 拿到的就是全量，等价于接入前
- 路由守卫 `ensureForPath` 匹配不到任何桶，直接 resolve，零开销

实测验证：4 个 key + 2 个模块声明 → 3 个桶 core 装 2 条；`modules: {}` → 1 个桶 core 装 4 条（= 全量）。

分步回滚粒度（从轻到重）：

| 想退掉 | 怎么做 | 耗时 |
|---|---|---|
| 只退按需加载，保留切分 | `modules: {}` | 改一个字段 |
| 退掉路由守卫 | 注释 `ensureBucketsForPath` 那行 | 一行 |
| 完全退回接入前 | `index.ts` 的 import 改回全量 json | 一行 |

`_manifest.json` 里 `modules` 只有 core 一项，就是「当前处于关闭态」的判据。

---

## 6. 网络桶（createModuleLoader）

⚠️ **平台的 `moduleName` 参数尚未上线，这条路没有任何项目在生产验证过。** 接口就位后再用，用之前请重读本节。

```js
import { createModuleLoader } from '@demo/i18n-loader'

export const i18nModules = createModuleLoader({
  map: MAP,
  locale: () => store.locale,
  fallbackLocale: 'en',              // ⚠️ 小语种必须设，见 §7
  loaderOptions: { project: 'au-prod-cp', brand: 'VAU', cacheType: 'indexedDB', /* … */ },
})

router.beforeEach(async (to) => { await i18nModules.ensureByPath(to.path) })
```

`MAP` 用 `import` 进来后 TS 会推出模块名的联合类型，拼错编译期就报错。**不用自己拼 `cacheKey`**，工厂内部按 `${locale}__${mod}` 生成，自己拼容易不一致，一不一致缓存就互相覆盖。

---

## 7. 兜底与失败路径

### 小语种必须成对加载

小语种翻译不全（实测 kk 覆盖率 43%）。`createLocalBucketRuntime` 默认在拉任何桶时**同时拉一份 en**，缺的 key 由 vue-i18n 的 `fallbackLocale` 链落过去。显式传 `fallback: null` 才关掉。

### 加载失败不会 reject

桶加载失败只是**不 merge**，不抛错：

- 空包**不入** memo —— 一次网络抖动不会把这个桶永久标记成「已加载」，下次 miss 会重试
- `ensureForPath` 是 fail-open：超时/失败照样放行导航，断网不卡路由
- 兜底责任在 L3 `missing`，不在加载器

### fallbackLocales 的 key 必须是文件名

`i18nLoader` 拿传入的 `language` 参数直接查 `fallbackLocales` 表，而你传的通常是**文件名格式**（`en` / `zh-CN`），不是 locale key（`en_US` / `zh_CN`）。曾有宿主把 key 反向映射成 locale key，导致 6 个「key ≠ 文件名」的语言 fallback 静默失效、CDN 一挂就切不动语言（TASK-101）。

用 `groupFallbackByFile` 就不会踩：

```ts
fallbackLocales: groupFallbackByFile(import.meta.glob('./modules/core/*.json'))
```

---

## 常见问题

**Q：桶产物要提交到 git 吗？**
不要。它和平台拉下来的词条 json 同性质，都是构建期生成物，gitignore 掉。

**Q：新增一个模块要改几处？**
一处 —— 声明表加一个模块（含 `routes`）。运行时代码不用动。

**Q：`missing` 会不会被非 key 的字符串刷屏？**
不会。运营自由文本（活动名之类）惯用 `t('入金-多次-7day')` 吃 fallback 原样显示，包内已按「含点号且不含空格/中文」过滤，且 miss 上报做了会话级去重。

**Q：同一语言两个 i18n 实例并发加载会怎样？**
⚠️ **第二个实例拿不到词条**。`i18nLoader` 按 `cacheKey`（默认 `language`）做 in-flight 去重，同 key 的并发调用共享同一个 Promise，**第二个调用方的 `mergeLocale` 不会被调用**。单消费方场景无影响（目前所有接入方都是），但如果你要给某个局部 i18n 实例独立拉同一语言的词条，得用不同的 `cacheKey` 隔离。

**Q：`emitLocales` 写 `["all"]` 会不会把没翻译的语种也切出来？**
会切，但空桶不影响 —— 运行时找不到产物就静默跳过，由 en 兜底补上。

---

## API 速查

**主入口 `@demo/i18n-loader`**

| API | 用途 | 本文 |
|---|---|---|
| `i18nLoader(options)` | 整语言维度加载词条（缓存 → fallback → 版本比对 → CDN），所有路径的底座 | §1④ |
| `switchLocaleWhenReady(...)` | 切语言防闪回时序（就位即切 + 零 merge 兜底切） | §3 |
| `createLocalBucketRuntime(...)` | **本地 chunk 桶运行时**：missing 自愈 / ensure / ensureForPath / preloadLocale / bindMerge | §1③ |
| `createModuleLoader(...)` | 网络桶运行时（P2，未生产验证） | §6 |
| `createSessionPreloader(load)` | 会话级去重的预载器，失败可重试 | §3 |
| `createThirdLocaleLoader(...)` | 三方语言包（element-plus 等）加载壳，同语言去重、并发共享、`onError` 策略由你定 | — |
| `groupFallbackByFile(glob)` | glob 结果按**文件名**分组成 `fallbackLocales`（封 TASK-101 的坑） | §7 |
| `createBucketResolver(prefixMap)` / `createMissingHandler(...)` | `createLocalBucketRuntime` 内部用的两个零件，想自己组装才需要 | — |
| `getCache` / `setCache` / `clearCache` / `closeDB` / `closeAllDB` | 缓存直接操作（调试、登出清理） | — |
| `loadFallbackLocales(...)` | 手动触发 fallback 加载，一般不用 | — |

**子入口**

| 入口 | 内容 |
|---|---|
| `/vite` | `i18nBucketsPlugin` —— 构建期切桶 |
| `/tools` | 构建期工具集：`splitLocale` / `lintModulesMap` / `buildManifest` / `buildPrefixMap` / `checkHealth` / 命名分析 |
| `/schema` | 声明表 JSON Schema（配 `$schema` 用） |
| `/vue` | `<I18nModules>` 边界组件 + `useI18nModules`（实验性，暂无生产消费方） |
| `/monitor` | `createI18nMonitor` 观测探针 |

---

## 相关

- [DESIGN.md](./DESIGN.md) —— 为什么这么设计、明确不做什么
- `schema/modules.schema.json` —— 声明表字段的权威定义
