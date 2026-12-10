# i18n 模块化：设计与边界

> 给 leader、跨组的人，以及半年后回来的自己。想直接接入看 [INTEGRATION.md](./INTEGRATION.md)。

## 问题

web-portal 的 `lang/index.ts` 里有这么一行：

```ts
import enLocale from './json/en.json'   // 985 KB，静态 import
```

它把全量英文词条焊进了入口 chunk。只用钱包的用户，也在为促销、KYC、跟单的 8000 多条文案付费 —— 而且首帧被它挡着。

切分后 core 只有 55.5 KB（gz）。**首屏词条体积降 81%**，代价是加一层按需加载。

---

## 一、归属判定的唯一判据

**这条 key 什么时候要被下载。**

维护者是谁、代码在哪个包、属于哪个业务域，都不参与分桶。这三件事各有各的位置，但都不是分桶的输入。

| 问题 | 由什么回答 | 影响分桶吗 |
|---|---|---|
| 什么时候要下载 | `crossModuleKeys` / `prefixes` / `groups` | ✅ 只有它 |
| 谁维护 | 平台分组 | ❌ 元信息 |
| 代码在哪个包 | — | ❌ |
| 属于哪个业务域 | key 命名空间 | ❌ |

### 判例：菜单里的「我的钱包」

一条 `wallet.*` 的 key，出现在 common 菜单组件里，由账户组维护，首页就要渲染。四个维度的答案全不一样：

```
按业务域    → wallet
按维护者    → 账户组
按代码位置  → host-app 的菜单组件
按加载时机  → 首屏就要        ← 只有这条算数
```

**答案是 core。** 前三个维度的答案都不改变它。落地就是 `crossModuleKeys` 列举那 1-2 条，`wallet.*` 其余 800 条仍在 `/wallet` 才拉。

一开始把这四个维度混在一个字段里想，怎么想都是矛盾的。拆开之后就没有矛盾了。

---

## 二、为什么是「前缀查表」而不是正则

| | 前缀查表（现方案） | 正则匹配 |
|---|---|---|
| `walletEarn.x` 归谁 | 逐级回退，唯一答案 | `^wallet` 与 `^wallet(Earn\|Card)` 都命中 → 要发明优先级规则 |
| 反查「这个前缀归谁」 | 可以 | **做不到**，只能正向试匹配 |
| 归属出错 | 构建期抛异常 | 静默归错桶，运行时才发现缺词条 |

反查能力不是锦上添花：「哪些前缀没被认领」「该建哪个新桶」这些报告全靠它。正则给不了这个。

而且 i18n key 的前缀本来就是平台给的天然命名空间，不需要再发明一套匹配语言。前缀表达不了的情况，逃生舱是 `crossModuleKeys` 精确列举。

**按段边界匹配，不是字符串前缀匹配。** `wallet` 命中 `wallet.home.x` 但不命中 `walletEarn.x`。谁把它"优化"成 `startsWith`，`wallet` / `walletCard` / `worldCup2026` 会立刻串桶。

---

## 三、平台分组与项目前缀的分工

判据是**变更频率**。

```
平台分组   transfer / promotion / common      变更成本高（跨项目、含后端、要在平台操作）
           稳定、粗、跨项目共享                生命周期 = 组织架构

项目前缀   worldCup 从 promotion 里切出来      变更成本≈0（改一行 json）
           易变、细、只服务本项目的加载         生命周期 = 一个活动
```

世界杯是三个月的活动。为它在平台开一个组是污染平台，但前端确实想把它单独切出来（用完就废，不该跟着 promotion 常驻）。这两个诉求本来就该由两层满足。

### 为什么前缀压过分组

`worldCupUnited.*` 在平台上归 promotion 组，前端声明它单独成桶。**显式声明必须赢过隐式分类**，否则项目内细分永远生效不了。

### 分组的真正价值不是分包，是消灭 unclaimed

core 现在有 2814 个 key，其中大量是"没被任何前缀认领"的漏网之鱼，每条都要人工裁决。有了分组回退，这些 key 先按平台分组自动归位 —— 人工裁决量掉一个数量级。

沙盒实测：给 4 条 key 打上分组并在表里注册后，它们从 core 移进对应模块；再给其中 2 条加显式前缀，前缀立刻把它们抢走。这套优先级是可现场验证的，不是纸面约定。

---

## 四、为什么不做组件级 colocation

「每个组件维护自己的国际化文件」是很自然的想法，但在这里会反向亏损，三个理由：

**① key 的命名空间不是按组件划分的。** 真实 key 长这样：`common.sw.menu.copyTrading.copier.desc`。实测 `/wallet` 一个页面的 key 跨 6 个模块。组件级切分要先把一万条 key 按组件重新归类 —— 那是改 key，不是改配置。

**② 组件是复用的，词条没法单归属。** `<AmountInput>` 在 wallet / deposit / withdraw 都用。它的词条归谁？要么重复打三份，要么回落 core —— 后者正是 `crossModuleKeys` 已经在做的事。组件级归属天然打不过复用。

**③ 粒度碎了 gzip 就废了。** 切分脚本里有一行实测注释：「落盘前对每个桶的 key 排序，gzip 滑窗对相邻相似串更有效，实测省约 27%」。这 27% 靠的是同一个文件里相似串挨着。碎成每组件 2KB 的小包，gzip 头部开销占比反而升高，收益直接没了。

**所以粒度锁在页面/路由级。** 重型 + 低频 + 有明确开关的组件（弹窗、抽屉）可以自己 `ensure`，但那是例外，要配纪律，不是默认路径。

---

## 五、为什么一个语种一个文件

有人会问：既然要按模块拆，为什么不每个模块带一整套 28 个语种？

**因为文件数会变成 `模块数 × 语种数`。**

| | 平台加第 28 个语种时 |
|---|---|
| 一个语种一个文件 | 每个桶多一份，前端代码零改动 |
| 每模块一整套语种 | 100 个模块 → 新增 100 个文件，每个目录都要动 |

而且运行时永远只加载当前语种那一份 —— 28 个语种从来不会同时加载。文件怎么组织和运行时加载多少是两件事。

### key 属于 Project，不属于 SDK

`pay-pkg` 只是**使用** `wallet.*`，拥有它们的是 web-portal / mobile-app 这些 Project（平台上的 project 维度）。CP 的翻译表里没有，SDK 就渲染裸 key。

推论：**跨 Project 的「一条 key 进多个桶」根本不存在** —— 两个 Project 各有各的 key 数据，各切各的桶。SDK 该做的不是带着 key 走，而是声明它需要哪些前缀。

---

## 六、机制与策略分离

包只提供 `ensure(mods)` 这一个幂等动作。**什么时候调是策略，由项目决定**：

```
机制（包）    ensure(['wallet','kyc'])   幂等 · 已加载跳过 · 失败不入 memo

策略（项目）  路由守卫 / 首屏后预热 / 弹窗按需 / hover 预测 …
```

`routes` 字段只是一份现成的路由→模块映射，不是"包会自动按路由加载"。

Vue 侧的 `<I18nModules>` 边界组件是这个原则的一个例外形态：它把「词条没到位就别渲染」做成组件而不是 composable，因为 `const { ready } = useI18nModules(...)` 要业务方自己在模板里写 `v-if="ready"` —— 忘一次就闪裸 key，而且这种 bug 只在冷缓存 + 慢网下复现，code review 看不出来。**能忘的约定就会被忘，所以把它变成结构上不可能忘的东西。**

包里封了三件每个接入方都要重写、且写错会出线上事故的事：

| | 写错的后果 |
|---|---|
| `cacheKey` 约定 | 各家不一致 → 缓存互相覆盖 |
| 小语种成对加载 | **线上直接渲染裸 key**（kk 覆盖率 43.3%） |
| 已完成 memo | 每次调用白跑一趟版本查询 |

第二条是把它放进包里的主要理由：它不报错、不崩溃，只是页面上出现一堆 key 名。留给各接入方自己实现，迟早有人踩。

### 判据：什么时候可以违反「机制/策略分离」

`ensureForPath(path)` 和 `switchLocaleWhenReady()` 看起来越界了 —— 前者内含「按 routes 匹配」的策略，后者内含「就位即切」的时序编排。它们能进包，是因为过了同一道判据：

> **宿主自己写会不会错？错了贵不贵？**

| | 宿主自己写的话 | 判定 |
|---|---|---|
| `ensureForPath` | 要用同一份 `declMap` 再建一张 routes 正则表，与包内那张是孪生 —— 两处会漂移 | ✅ 收编（消除重复，不是新增策略） |
| `switchLocaleWhenReady` | 「首次 merge 就位即切」漏了就是线上闪回（TASK-101），且要处理「先登记 entry 再启动」「复用在途请求补挂回调」两个非显然时序 | ✅ 收编（只守 8 行时序，其余步骤仍在宿主） |
| 切语言全流程（预拉桶 → 持久化 → 切 locale → 兜底） | 各 app 的分支不同：某个 app 有促销页局部语言、有路由级临时语言，另一个 app 一个都没有 | ❌ **不收编**。曾做过 `createLanguageController` 把五步焊死在包内，配置面涨到 9 个字段 ≈ 代码面本身，且把一个 app 的业务特例变成了所有 app 的通用配置 —— 已撤回 |
| ar 月份公历命名、element-plus 语言包映射表 | 是组件库/产品文案语义，不是加载器的事 | ❌ 不收编，留宿主 |

一句话：**包出零件，宿主编排。** 判断标准不是「有没有重复」，而是「宿主自己写会不会错、错了多贵」。抽象的收益随「宿主数 × 出错概率」增长，成本随「配置面字段数」增长 —— 字段数逼近原代码行数时，抽象是负收益。

反面样板同样要记：`createThirdLocaleLoader` 的 `onError` 是可换策略（一个宿主抛异常、另一个打 warn），这才是正确形态；如果当初把「失败要不要抛」也写死在包里，第二个接入方就得 fork。

---

## 七、version 增量机制（现状实录）

每份词条缓存（IndexedDB）带一个 `version`，加载时先问版本、再决定下不下整包：

```
i18nLoader(language)
  │
  ├─ ① 读缓存 cached = { content, version }
  │      有 content → 先 merge 上屏（用户先看到缓存词条）
  │
  ├─ ② GET getLatestVersionInfo，带上 cached.version        ← i18nLoader.ts:113
  │      服务端返 { latestVersion, i18nS3Url }
  │      isUpdated = latestVersion !== 本地 version          ← i18nApi.ts:173
  │
  ├─ ③ 未更新 → 短路 return false，直接用缓存，整包一个字节不下
  │                                                          ← i18nLoader.ts:135-140
  └─ ④ 有更新 → 去 CDN（i18nS3Url）下整包
         merge 上屏 + setCache(content, 新 version) 写回     ← i18nLoader.ts:159
```

三个容易误解的点：

| 误解 | 实际 |
|---|---|
| version 是内容 hash | 正常模式是服务端签发的 `latestVersion`（number\|string），`!==` 严格比对、非大小比较。只有**草稿模式**走响应头 `latestversion \|\| etag`（etag 才是 hash），线上不走这条 |
| version=0 是合法版本号 | 0 是**客户端兜底哨兵**：线上下载响应 version 为 undefined 时写 0 + 触发 `onVersionUndefined` 上报（i18nLoader.ts:148-152），服务端不签发 0 |
| `cached?.version \|\| null` 会让哨兵 0 变 null、短路永久失效 | 推过真值表：缓存 0 时下一次成功下载即写回真版本号，`\|\|` 与 `??` 都一次自愈；两者仅在「服务端签发 latestVersion=0」场景有行为差异，该场景无证据存在。2026-08-29 改过 `??` 又 revert，此处存档结论防止再立案 |

若线上观察到同一语言重复下载整包：先查 IndexedDB 的 version 是否为 0、服务端 getLatestVersionInfo 实返什么 —— 病根更可能是服务端持续返 undefined，不在客户端比较逻辑。

---

## 八、成本与收益

### 收益

| | 数字 |
|---|---|
| 首屏词条体积 | 985 KB → 55.5 KB gz（−81%） |
| 二次访问 | 0 下载（IndexedDB 按模块命中） |
| 业务增长后 | 新增活动的文案只有进该页面的用户付，首屏不再随业务膨胀 |

### 接入成本

以 web-portal 实际接入的账为准（本地 chunk 桶路径）：

| 步骤 | 一次性 / 持续 |
|---|---|
| 写 `modules.<app>.json` | 一次性，半天（只需裁决 Top 20 前缀，长尾自动落 core） |
| vite 挂 `i18nBucketsPlugin` | 一次性，**两行配置**（不再需要宿主自己写 split 脚本并在 dev/build 两条路径各挂一次） |
| `createLocalBucketRuntime` + 实例接线 + 路由守卫 | 一次性，约 30 行（宿主只提供 4 件本地事实） |
| 新业务加一个模块 | 持续，加一行 json |

web-portal 接入后宿主 i18n 代码 **416 → 267 行**（净减 149 行，减掉的全是「自己写容易错」的并发去重、回调排队、fallback 分组）。

**存量 key 一条都不用改。** `prefixes` 是数组，历史上乱七八糟的前缀都能映射到同一个模块。

---

## 九、明确不做的

| | 为什么 |
|---|---|
| 用正则做 key 归属 | 归属不可反查，报告全废 |
| 组件级 colocation | 见第四节三条理由 |
| 缓存 TTL | 已有版本比对决定缓存该不该用，TTL 是第二套过期机制，会和它打架 |
| 健康度历史落盘 | `_manifest.json` 是提交进仓的产物，`git log -p` 就是趋势线，还自带 blame |
| 单 key 粒度的增量更新 | 改 `cacheKey` 后已经做到「每模块一个版本」，再往下复杂度陡增、收益只在文案极高频改动时才显著 |
| 一条 key 复制进多个桶 | 两张真实声明表的 `crossModuleKeys` 都是空的 —— 这个问题一次都没发生过。真发生了再说 |

---

## 十、待办与已知缺口

### ~~host-app 侧尚未接线~~ → 已接线（web-portal 生产验证）

web-portal 已完整接入：27 语种 × 8 桶，首屏 i18n **301.2 → 68.3 KB gz（−77.3%）**，业务代码零改动。

当初标注的风险「不能只删那行 import，它同时是 `fallbackLocale: 'en_US'` 的兜底」，最终解法是**把兜底面从全量缩到 core 桶**而不是取消兜底：`index.ts` 静态 import 换成 `./modules/core/en.json`，`fallbackLocales` 用 `groupFallbackByFile(import.meta.glob('./modules/core/*.json'))` —— 同步兜底语义不变，只是从 985KB 缩到 core。

三层防线全部就位（core 静态内联 / 路由守卫 fail-open / missing 自愈），接入形态见 [INTEGRATION.md](./INTEGRATION.md) §1、§3。

**其余两个 app 的判定**（partner-portal 已定；mobile-app 于 2026-09-15 重新开放讨论）：

- **partner-portal**：同构可接，但收益很小（2026-10-28 实测 2021 keys / 42.6 KB gz，能单独成桶的只有 `kyc`，首屏可省约 15~25 KB gz）。建议先只接规范层；评估与接法见 [INTEGRATION.md](./INTEGRATION.md) Case B。此前「2538 keys → 四桶」的结论已过时
- **mobile-app**：**待讨论**（2026-09-15 更新，此前结论为「不接」）。
  - 结构事实（不变）：`await loadAppI18nMessage()` 在 `app.mount()` 之前，没有裸 key 窗口 → missing 自愈与 onFirstMerge 的前提都不存在
  - 待定：**是否按路由拆、颗粒度多细**。2161 keys 虽同属 wallet 域，但仍可按路由或更细的颗粒度拆分，此前「再切是负收益」的结论已撤回
  - 规范层（单 core 桶声明表 + i18n:check 守卫）可先行，不阻塞上述讨论

### 命名规范有，门禁没有

`.claude/skills/i18n-key-guard/` 有权威规范文档和 575 行校验脚本，但没有 CI、没有 pre-commit、`scripts/i18n/*.mjs` 连 package.json 入口都没有，完全依赖人主动喊 skill。规范文档自己也承认了这点。

### 平台侧待确认

平台的「分组」字段已经存在且可筛选，但没有填写规范。要落地分组回退，需要确认：能否拿到 `key → 分组` 的对应关系、现在分组为空的有多少、一条 key 能否属于多个组、分组能否批量改。

**这些都是加速项，不是前置条件** —— `keyGroups` 不传，整套退化成纯前缀模式，行为与今天完全一致。

### 品牌维度未展开

现在 `cacheKey` 是 `${locale}__${mod}`，**不含品牌维度**。若同一份代码多品牌部署，切品牌会读到上一个品牌的缓存；若一品牌一构建一域名则无此问题。展开品牌话题时须复核。

---

## 相关

- [INTEGRATION.md](./INTEGRATION.md) —— 怎么接
- [docs/arch/architecture/notes.md](./docs/arch/architecture/notes.md) —— 四层职责边界、两条管道、宿主接入三档与现状风险（时点快照，带日期）
- `pnpm arch` —— 打开 [architecture/index.html](./docs/arch/architecture/index.html)：**系统全景**，谁产出谁消费。引导视图可分别看切桶链路 / 整语言链路 / 宿主接入
- `pnpm arch:flow` —— 打开 [loading-flow/index.html](./docs/arch/loading-flow/index.html)：**运行时流程**，三层防线依次生效，以及两个真会让用户看到裸 key 的窗口（守卫超时、missing 同步返回）
- `pnpm arch:seq` —— 打开 [loading-sequence/index.html](./docs/arch/loading-sequence/index.html)：**加载时序**，进入页面 / 切语种 / 切页面三条链路的先后顺序，每步标 await 还是旁路、可点开看 `file:line`
- 每张图一个目录：`index.html` 是产物、`spec.json` 是唯一真源，**一律不手改 html**
- architecture / loading-flow 由 archify `deliver` 生成；loading-sequence 由同目录 `build.mjs` 生成（`pnpm arch:seq:build`），其代码片段构建期从源码现抽，源码改了重跑即同步
- playground「规则与判例」页 —— 边缘 case 可现场跑，声明表改一行立刻看分桶变化
- 命名规范：`host-app/.claude/skills/i18n-key-guard/references/naming-convention.md`
