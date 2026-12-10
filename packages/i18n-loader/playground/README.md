# i18n-loader playground

两个页面，一个是给自己用的，一个是给要接入的同事用的。

```bash
cd packages/i18n-loader
pnpm run playground      # → http://localhost:8890（被占会顺延，从启动日志读实际端口）
```

首次跑真实数据前先同步一次快照：

```bash
node playground/fixtures/web-portal/sync-from-host-app.mjs   # en/th/kk × 8 模块
```

---

## `/#/workbench` 观测工作台 —— 看 loader 真实跑起来是什么样

左边一个假 App，右边是观测面板。点导航就能看到：这一步拉了哪几个模块、多大、走 CDN 还是直连兜底、缓存命中没有、相比老方案省了多少。

词条走的是**真实 `i18nLoader()` 调用**（`loader-bridge.js`），不是自己写的 fetch —— 所以这里看到的行为，上线后会原样发生。

- 顶栏切 **数据集**：`最小 30 条` 快速看清流程 / `web-portal 1 万条` 看真实量级
- 顶栏切 **老方案 / 新方案** 做对照
- **回归测试** 抽屉：27 个场景一键全跑（A 基础 / B 错配 / C 翻车 / D 边界 / E 语言降级）

`expect: 'known-issue'` 的场景是**故意演错误用法**的，它们 fail 才算符合预期；演不出来说明验证床失真。

## `/#/sandbox` 接入检测 —— 丢进你的词条表，出拆分方案

给要接入的同事用的。把 `full.json` 拖进去（或点内置样例），出一份报告：

| 报告块 | 回答什么问题 |
|---|---|
| 概览 | 全量多大、拆完首屏多大、省几成 |
| 该建哪些桶 | 哪些前缀 key 最多却没归桶 —— 直接告诉你下一个桶建什么 |
| 模块账 | 每个桶多少 key、多大 |
| 拆到第几个够了 | 按体积逐个切出，看边际收益什么时候不划算 |
| 路由首屏 | 进某个路由要拉 core + 哪几个包，共多大 |
| 拿走 | 导出 `modules.json` + 可直接粘的接入代码 |

**不需要先写 `modules.json`** —— 不给就按一级前缀频次自动建议一份。实测 web-portal 的自动建议零配置省 74%，人工精调是 81%，够当起点了。

分析跑在本机 dev server 的 node 侧（`playground/analyze.ts`），词条不出网。放 node 是因为 `computeRoiLadder` 在循环里边删 key 边压缩，要一个**同步**的 gzSize，浏览器只有异步的 `CompressionStream`。

---

## monitor —— 挂进你自己的工程

```js
import { createI18nMonitor } from '@demo/i18n-loader/monitor'

const mon = createI18nMonitor({ baselineKB: 298.5, match: /i18n|locale|modules/ })
mon.mount()                    // 右下角浮球；不调用则纯数据模式，自己消费 mon.ops
mon.op('打开钱包页')            // 标记操作边界，之后的下载都归这一笔
```

零依赖、Shadow DOM 不污染宿主样式、`mon.destroy()` 摘除。三种捕获方式可叠加：`PerformanceObserver` 自动抓、`mon.track()` 手动记、`mon.wrapLoader(i18nLoader)` 包装。

**只在测试/预发环境挂**，它 observe 全部 resource timing，生产没必要带着。

工作台右下角那个浮球就是它，用的是包里的同一份代码。

---

## 包侧：分模块必须知道的两件事

```js
i18nLoader({
  language: 'en',
  cacheKey: `en__${mod}`,   // ← 不传就退回用 language 当缓存键，同语言的模块会互相覆盖
  ...
})
```

- **`cacheKey` 要传**。缓存和版本号都按它分格。
- **重复调用不用自己去重**。同 `cacheKey` 的并发调用共享一个 Promise（路由守卫 + 组件同时触发是常态）。

对应的回归测试在 `test/loader-gaps.test.ts`，三条都验证过「改动前真的会红」。

不做 TTL：已经有版本比对决定缓存该不该用，再加一套过期机制会和它打架。

---

## 文件

```
analyze.ts            接入检测引擎（node 侧，复用 src/tools）
vite.config.mts       mock 后端：版本查询 / CDN / 直连兜底 + 故障注入 + __analyze 端点
src/
  loader-bridge.js    按模块加载的真实接线（走 i18nLoader，非自写 fetch）
  app-core.js         假 App 状态机（成对加载在这里）
  scenarios.js        27 个场景定义与断言
  metrics.js          利用率 / 放大比 / 降级阶梯
  pages.gen.json      6 个页面的真实 key 清单
fixtures/
  locales/            最小数据集（30 条手写）
  web-portal/              host-app 真实快照 + sync-from-host-app.mjs
_archive/             历史版本，不参与构建
```

故障注入：`POST /mock-api/__control`，可设 `delayMs` / `failVersion` / `failCdn` / `fail404` / `bumpVersion`。

---

## 已知：headless 浏览器扛不住 1 万条样例

用自动化浏览器（gstack browse，headed / headless 都试过）打开真实样例会让 target 崩掉。同样环境下拿一个**纯 JSON 文件**（零业务代码、零 Vue）也会崩，所以是工具遍历大页面的问题，不是 playground 的。

已验证的部分：分析端点吃 941KB / 10,937 keys 出正确报告（1.1s）、前端 fetch 这份数据成功、报告渲染用最小样例端到端通过（报告的 DOM 量与数据量无关，各块都是 top-N 截断）。**真实 Chrome 里的大样例端到端没自动验过** —— 手动点一次即可。
