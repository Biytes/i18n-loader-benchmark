import { DBSchema } from "idb";

interface I18nRequestOptions {
  /** 语言 */
  language: string;
  /** 本地已缓存的版本号，用于向服务端问「变了没」；无缓存传 null */
  version?: number | string | null;
  /** 项目 */
  project: string;
  /** 品牌 */
  brand: string;
  /** 开启草稿模式  */
  openDraft?: boolean;
  /** 超时时间 */
  requestTimeout?: number;
  /** 重试次数 */
  requestRetries?: number;
  /** 请求 url */
  requestBaseUrl?: string;
  /** 签名密钥 */
  requestSecretKey?: string;
  /** 是否显示 log */
  showLog?: boolean;
  /** 下载i18n消息的URL路径，不包含baseUrl */
  downloadI18nUrl?: string;
  /** 获取最新版本信息的URL路径，不包含baseUrl */
  getLatestVersionInfoUrl?: string;
}

interface I18nCdnRequestOptions {
  /** CDN 请求的 base url */
  cdnRequestBaseUrl?: string;
  /** CDN 请求的超时时间 */
  cdnRequestTimeout?: number;
  /** CDN 重试次数 */
  cdnRequestRetries?: number;
  /** CDN 的文件路径 */
  filePath?: string;
  /** 是否显示 log */
  showLog?: boolean;
}

interface I18nOptions
  extends I18nRequestOptions,
    Partial<I18nCdnRequestOptions> {}

interface I18nLoaderOptions extends I18nRequestOptions, I18nCdnRequestOptions {
  /** 是否开启监听 visibilitychange 事件 */
  openVisibilityChange?: boolean;
  /** 使用的缓存类型 */
  cacheType?: "indexedDB" | "localStorage";
  /** localStorage 使用时的自定义 key */
  localeKey?: string;
  /** localStorage 使用时的自定义 key（别名） */
  storageKey?: string;
  /**
   * 缓存 key，默认取 language。
   * 分模块加载时用它隔离缓存 —— 缓存以此为键，不传则同语言的不同模块会互相覆盖。
   */
  cacheKey?: string;
  /** IndexedDB 自定义数据库名称 */
  dbName?: string;
  /** IndexedDB 自定义 store 名称 */
  storeName?: string;
  /** 词条请求接口 */
  request?: (options: I18nOptions) => Promise<
    | {
        /** 语言 */
        content: Record<string, string>;
        /** 版本 */
        version: number | string;
      }
    | false
  >;
  /** 合并 i18n locale 的回调函数 */
  mergeLocale: (lang: string, data: Record<string, any>) => void;
  /**
   * 目标语言词条【首次 merge 就位】时回调一次（缓存/fallback 先于网络增量到达）。
   * 供切语言时在词条就位那一刻立即切 locale，避免等整个加载链（含网络增量）结束
   * 导致正文闪回旧语言（TASK-101）。
   * 复用在途请求时也生效：已就位立即触发，未就位排队等首次 merge。
   */
  onFirstMerge?: () => void;
  /**
   * 备选 locale 数据
   * {
   *  en: [
   *    () => import('./en.json'),
   *    () => import('element-ui/lib/locale/lang/en'),
   *  ],
   * }
   */
  fallbackLocales: {
    [key: string]: Array<() => Promise<Record<string, any>>>;
  };
  /** visibilitychange 节流时间 */
  visibilityThrottleDelay?: number;
  /** visibilitychange 事件完成后回调 */
  onVisibilityChangeComplete?: (
    result:
      | {
          language: string;
          version: number | string;
          data: Record<string, string>;
        }
      | boolean
  ) => void;
  /** visibilitychange 事件错误回调 */
  onVisibilityChangeError?: (error: any) => void;
  /** 当接口响应中 version 丢失时的回调钩子，便于外部处理埋点上报等逻辑 */
  onVersionUndefined?: (res: any) => void;
}

interface VisibilityChangeOptions extends I18nLoaderOptions {
  i18nLoader?: (options: I18nLoaderOptions) => Promise<
    | {
        language: string;
        version: number | string;
        data: Record<string, string>;
      }
    | boolean
  >;
}

interface I18nSchema extends DBSchema {
  /** 缓存的 locale 数据 */
  locales: {
    key: string;
    /** 缓存的 locale 数据 */
    value: CacheValue;
  };
}

interface i18nCache {
  cacheType: I18nLoaderOptions["cacheType"];
  dbName: I18nLoaderOptions["dbName"];
  storeName: I18nLoaderOptions["storeName"];
  storageKey?: I18nLoaderOptions["storageKey"];
}

interface CacheValue {
  content: any;
  version: string | null;
  timestamp: number;
}

export {
  I18nRequestOptions,
  I18nCdnRequestOptions,
  I18nLoaderOptions,
  I18nSchema,
  I18nOptions,
  VisibilityChangeOptions,
  i18nCache,
  CacheValue,
};
