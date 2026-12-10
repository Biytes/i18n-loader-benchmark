# @demo/i18n-loader

浏览器端的国际化词条加载器：先读本地缓存、再用回退词条兜底、最后向服务端按版本增量拉取，并在页面重新可见时自动刷新；另提供按模块（桶）拆分加载词条的运行时、Vue 适配、Vite 插件与构建期工具。

## 一、特性

- 多语言词条加载与合并：通过 `mergeLocale` 回调把词条合并进你的 i18n 实例（如 vue-i18n）
- 缓存优先：默认 IndexedDB，可切换为 `localStorage`；缓存命中立即合并，再向服务端查询版本，有更新才下载
- 回退兜底：缓存不存在时先用 `fallbackLocales`（本地 JSON）；请求失败时不抛错，返回回退数据（`version` 为 `-1`）
- 下载链路：默认先查询最新版本信息、再从 CDN 取词条文件，CDN 失败时回退为直接调用词条接口；开启草稿模式（`openDraft`）则直接调用词条接口
- 请求带签名、超时控制与重试
- 页面可见性监听：标签页重新可见时自动刷新词条（带节流，默认 5000ms）
- 并发去重：同一 `cacheKey`（默认同 `language`）的并发调用共享同一个 Promise
- 切语言防闪回：`onFirstMerge` 与 `switchLocaleWhenReady` 在词条首次就位的那一刻切 locale
- 按模块加载：本地 chunk 桶运行时 `createLocalBucketRuntime`、网络桶 `createModuleLoader`、缺失 key 自愈 `createMissingHandler`
- 配套子入口：`/vue`（组件与 composable）、`/vite`（词条切桶插件）、`/tools`（构建期切分、校验、分析）、`/monitor`（加载监控探针）、`/schema`（模块声明表的 JSON Schema）

## 二、环境要求

- 运行环境：浏览器（使用 `window`、`document`、`visibilitychange`，缓存用 IndexedDB 或 `localStorage`）；请求基于 axios，不依赖 Fetch API
- Node.js：主入口不需要。`/vite` 与 `/tools` 在 Node 构建环境运行，并使用 `node:` 前缀的内置模块；`package.json` 的 `engines.node` 声明为 `>=12`，实际下限未单独验证，建议与所用 Vite 的 Node 要求保持一致（本包开发依赖为 Vite 5）
- peerDependencies：
  - `axios`：`^1.0.0`，必需
  - `vue`：`^3.3.0`，可选，仅使用 `/vue` 子入口时需要
- 包管理器：npm / yarn / pnpm 均可

## 三、安装

```bash
pnpm add @demo/i18n-loader axios
# 或
npm install @demo/i18n-loader axios --save
# 或
yarn add @demo/i18n-loader axios
```

使用 `/vue` 子入口时还需安装 `vue`（`^3.3.0`）。

## 四、快速开始

```javascript
import { i18nLoader } from '@demo/i18n-loader'
// CommonJS: const { i18nLoader } = require('@demo/i18n-loader')

async function initI18n() {
  try {
    const result = await i18nLoader({
      language: 'en_US',
      project: 'your-project-name',
      brand: 'VAU',
      mergeLocale: (lang, messages) => {
        i18n.mergeLocaleMessage(lang, messages)
      },
      // key 需与传入的 language 一致，内部按 language 直接查表
      fallbackLocales: {
        en_US: [() => import('./locales/en_US.json')],
        zh_CN: [() => import('./locales/zh_CN.json')],
      },
    })
    console.log('i18n资源加载成功:', result) // { language, version, data }
  } catch (error) {
    console.error('i18n资源加载失败:', error)
  }
}
```

完整配置示例（项目接入）：

```javascript
const loadI18nMessage = (language) =>
  i18nLoader({
    language,
    project: 'au-prod-cp',
    brand: 'VAU',
    openDraft, // 是否拉取草稿词条
    mergeLocale: (lang, data) => i18n.mergeLocaleMessage(language, data),
    fallbackLocales: FALLBACK_LOCALES, // 如 { zh_CN: [() => import('./json/zh-CN.json'), () => import('element-ui/lib/locale/lang/zh-CN')] }
    requestRetries: 3,
    requestTimeout: 5000,
    openVisibilityChange: true, // 页面可见时自动刷新
    requestBaseUrl: import.meta.env.VITE_I18N_BASE_URL,
    requestSecretKey: import.meta.env.VITE_I18N_REQUEST_SECRET,
  })
```

切语言时在词条就位那一刻立即切 locale：

```javascript
await switchLocaleWhenReady({
  load: (onFirstMerge) => i18nLoader({ ...options, language: key, onFirstMerge }),
  setLocale: () => { i18n.global.locale = key },
})
```

按模块加载词条的接入方式见源码仓库中 `packages/i18n-loader/` 目录下的 `INTEGRATION.md`，设计取舍见同目录的 `DESIGN.md`（这两份文档不随 npm 包发布）。

## 五、API

**子入口**

| 入口 | 内容 |
| --- | --- |
| `@demo/i18n-loader` | `i18nLoader`、`loadFallbackLocales`、`switchLocaleWhenReady`、`groupFallbackByFile`、`createSessionPreloader`、`createThirdLocaleLoader`、`createModuleLoader`、`createLocalBucketRuntime`、`createBucketResolver`、`createMissingHandler`、缓存函数 `getCache` / `setCache` / `clearCache` / `closeDB` / `closeAllDB`，以及相关类型 |
| `@demo/i18n-loader/vue` | `I18nModules` 组件、`useI18nModules`、`createI18nModulesPlugin`、`provideI18nModules`、`I18N_MODULE_LOADER`（需要 `vue`） |
| `@demo/i18n-loader/vite` | `i18nBucketsPlugin`：在 Vite 的 config 阶段按声明表把词条切成按需加载的桶 |
| `@demo/i18n-loader/tools` | 构建期工具：`splitLocale`、`lintModulesMap`、`buildManifest`、`buildPrefixMap`、`checkHealth`、`compareBaselines`、命名校验等 |
| `@demo/i18n-loader/monitor` | `createI18nMonitor`：加载监控探针，建议仅在测试 / 预发环境挂载 |
| `@demo/i18n-loader/schema` | 模块声明表的 JSON Schema（`schema/modules.schema.json`），可在声明表中用 `$schema` 引用 |

**`i18nLoader(options)`**：加载词条，返回 `Promise<{ language, version, data }>`。缺少必填参数时抛错；请求失败不抛错，无缓存时返回回退词条（`version` 为 `-1`），有缓存时返回缓存。

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `language` | `string` | - | 语言代码，必填；未传会抛 `language is required` |
| `project` | `string` | - | 项目名，必填 |
| `brand` | `string` | - | 品牌，必填，同时作为请求头 `product` |
| `mergeLocale` | `(lang, data) => void` | - | 合并词条的回调，必填 |
| `fallbackLocales` | `{ [language]: Array<() => Promise<Record<string, any>>> }` | - | 回退词条，必填；key 与传入的 `language` 一致 |
| `openDraft` | `boolean` | `false` | 草稿模式：直接请求 `test` 词条接口 |
| `openVisibilityChange` | `boolean` | `true` | 页面重新可见时自动刷新 |
| `visibilityThrottleDelay` | `number` | `5000` | 可见性刷新的节流时间（毫秒） |
| `onVisibilityChangeComplete` / `onVisibilityChangeError` | `Function` | - | 可见性刷新完成 / 出错回调 |
| `onFirstMerge` | `() => void` | - | 目标语言词条首次合并就位时回调一次 |
| `onVersionUndefined` | `(res) => void` | - | 线上模式下接口响应缺少 `version` 时回调（此时 `version` 按 `0` 处理） |
| `request` | `(options) => Promise<{ content, version } \| false>` | 内置请求 | 自定义词条请求；返回 `false` 表示无需更新；`openDraft` 为 `true` 时不使用 |
| `requestBaseUrl` | `string` | 当前页面 `window.location.origin` | 接口基础 URL |
| `requestTimeout` | `number` | `5000` | 请求超时（毫秒） |
| `requestRetries` | `number` | `2` | 请求重试次数 |
| `requestSecretKey` | `string` | `'shared-secret'` | 请求签名密钥 |
| `downloadI18nUrl` | `string` | `/hgw/msg-center-client-business/business/i18n/downloadI18n/{release\|test}` | 词条下载接口路径（不含域名） |
| `getLatestVersionInfoUrl` | `string` | `/hgw/msg-center-client-business/business/i18n/getLatestVersionInfo` | 版本信息接口路径（不含域名） |
| `cdnRequestBaseUrl` / `cdnRequestTimeout` / `cdnRequestRetries` | `string` / `number` / `number` | 当前页面域名 / `5000` / `2` | 内置请求从 CDN 取词条文件时的参数 |
| `cacheType` | `'indexedDB' \| 'localStorage'` | `'indexedDB'` | 缓存类型 |
| `cacheKey` | `string` | 同 `language` | 缓存键；分模块加载时用它隔离缓存，不传则同语言的不同模块会互相覆盖 |
| `dbName` / `storeName` | `string` | `'i18n-cache'` / `'locales'` | IndexedDB 库名 / store 名 |
| `storageKey` | `string` | `'i18n-fallback'` | `localStorage` 缓存使用的 key |
| `showLog` | `boolean` | `false` | 输出调试日志 |

**其他函数**

| 函数 | 说明 |
| --- | --- |
| `loadFallbackLocales(language, fallbackLocales, mergeLocale)` | 依次加载并合并回退词条，返回 `{ language, version: -1, data }`；单个回退加载失败只告警 |
| `switchLocaleWhenReady({ load, setLocale })` | 在词条首次合并就位时调用 `setLocale`；整个加载链结束仍未合并任何词条时也会调用一次 |
| `groupFallbackByFile(glob)` | 把 `import.meta.glob` 结果按文件名分组为 `fallbackLocales` |
| `createSessionPreloader(load)` | 会话级预加载：同一 key 只触发一次，失败后允许重试 |
| `createThirdLocaleLoader({ loaders, merge, onError? })` | 三方语言包（如 element-plus）加载壳，同语言只成功加载一次，不同语言互不阻塞 |
| `createModuleLoader({ map, locale, loaderOptions, fallbackLocale?, cacheKeyOf? })` | 网络桶加载器，返回 `ensure` / `ensureByPath` / `resolveByPath` / `loaded` / `reset` |
| `createLocalBucketRuntime(options)` | 本地 chunk 桶运行时，返回 `missing` / `bindMerge` / `ensure` / `ensureForPath` / `preloadLocale` / `loaded`；`files`、`prefixMap`、`currentLocale` 为必传 |
| `createBucketResolver(prefixMap)` / `createMissingHandler(options)` | key → 桶的反查；生成 vue-i18n 的 `missing` 回调，缺失 key 时补拉所属桶 |
| `getCache` / `setCache` / `clearCache` / `closeDB` / `closeAllDB` | 直接读写 / 清理词条缓存，关闭 IndexedDB 连接 |

**注意**

- 内置请求的版本查询或 CDN 任一步失败时，回退为直接调用词条接口；服务端报错时 HTTP 仍可能为 200，内置请求会按响应体 `code` 判定失败
- `requestBaseUrl` 不传且不在浏览器环境时为空字符串
- `fallbackLocales` 的 key 与传入的 `language` 直接匹配，不做语言码映射
