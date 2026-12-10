# @demo/i18n-loader

## 4.0.1 (2026-12-02)

本版本仅更新包元信息和文档，无代码变更，可直接从 4.0.0 升级。

- 补充 `author` 与 `description`；`files` 增加 `CHANGELOG.md`，发布包携带变更记录
- README 重写并对照源码校正（如 `requestRetries` 默认值为 2、`language` 必填）
- 补全 4.0.0 缺失的变更记录（见下）

## 4.0.0 (2026-11-05)

### Major Changes

- 接口迁移至 msg-center-consumer 服务，跨大版本发布避免未锁版本项目自动升级：
  - `downloadI18nUrl` 默认路径：`/app-api/i18n/i18n/downloadI18n/{release|test}` -> `/hgw/msg-center-client-business/business/i18n/downloadI18n/{release|test}`
  - `getLatestVersionInfoUrl` 默认路径：`/app-api/i18n/i18n/getLatestVersionInfo` -> `/hgw/msg-center-client-business/business/i18n/getLatestVersionInfo`
  - 词条下载与版本查询请求新增请求头 `product`，值取 `brand`

### Patch Changes

- 修复：版本信息接口返回的 `latestVersion` 是雪花 ID（超过 `Number.MAX_SAFE_INTEGER`），解析时会丢失精度；现按字符串解析

## 3.1.1 (2026-10-28)

- `axios` 由 dependencies 改为 peerDependencies（`^1.0.0`），复用宿主的 axios，避免宿主版本不一致时多打一份；宿主需自行安装 axios 1.x（pnpm / npm 7+ 默认自动安装 peer）

## 3.1.0 (2026-10-23)

- 新增按模块分包加载能力（`createLocalBucketRuntime` / `createModuleLoader` / missing 自愈 / `./vite` 切桶插件 / `./vue` / `./tools`），均需显式接入；不传 `cacheKey` 的老用法行为与 3.0.x 一致
- 修复：downloadI18n 网关层报错体（code=404/500，HTTP 200）不再被当词条写进缓存，避免新开标签页命中假缓存、common.* 回退英文
- 修复：不传 `cacheKey` 时 visibilitychange 只刷新最后一次加载的语言（恢复 2.x 语义），不再按切过的语种逐个刷新

## 3.0.1

### Patch Changes

- 增加 localStorage 可用性检查以提升缓存可靠性，并确保安全访问 localStorage 方法以避免错误
- 新增 onVersionUndefined 钩子及 version 值兜底逻辑

## 3.0.0

### Major Changes

- 新增 getLatestVersionInfoUrl、downloadI18nUrl

### Patch Changes

- 9ea3926: feat: update i18n loader logic

## 2.2.7

### Patch Changes

- b47901f: @demo/i18n-loader patch 版本更新

## 2.2.6

### Patch Changes

- 修复 visibilitychange 调用 i18nLoader的 options 是第一次参数的问题

## 2.2.5

### Patch Changes

- 使用运行时域名替换硬编码的默认基础URL, api 路径修改为 app-api

## 2.2.4

### Patch Changes

- 添加 showLog 选项控制日志输出，requestLatestVersionInfo 函数修改成 get，防止跨域

## 2.2.3

### Patch Changes

- 修复监听visibilitychange事件时未传递i18nLoader的问题

## 2.2.2

### Patch Changes

- 优化 listenVisibilityChange 中的i18nLoader 的调用方式

## 2.2.1

### Patch Changes

- listenVisibilityChange 函数新增节流功能, build-config 新增 node 12 版本的兼容

## 2.2.0

### Minor Changes

- 通过 CDN 链接获取 JSON词条，因接口性能问题，故修改获取词条方式

## 2.1.0

### Minor Changes

- 新增 cacheType 使用的缓存类型

## 2.0.9

### Patch Changes

- 打包产物新增 node12 版本支持

## 2.0.8

### Patch Changes

- i18nLoader 新增 brand 品牌参数

## 2.0.7

### Patch Changes

- fix(i18n-loader): 修复接口报错后不走静态资源兜底逻辑

## 2.0.6

### Patch Changes

- 更新 i18nLoader 函数中 request 函数的返回值, 从 response 修改成 { version: string, content: Record<string, string | number>}

## 2.0.5

### Patch Changes

- requestUrl 修改成 requestBaseUrl

## 2.0.4

### Patch Changes

- 更新 i18nLoader 整体流程，无缓存是，优先使用静态 json 兜底

## 2.0.3

### Patch Changes

- 新增defaultLocale默认兜底语言数据, 无缓存是优先使用兜底语言展示

## 2.0.2

### Patch Changes

- 修复loadFallbackLocales词条加载的问题

## 2.0.1

### Patch Changes

- 修复loadFallbackLocales 函数，新增 log 日志

## 2.0.0

### Major Changes

- 新增i18n-loader promise 返回值

## 1.0.0

### Major Changes

- 搭建 i18n-loader 多语言加载器，集成 indexdb + localStorage 降级 + 接口请求，接口实现超时、重试机制
