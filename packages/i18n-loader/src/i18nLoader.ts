import { getCache, setCache } from "./i18nCache";
import type { I18nLoaderOptions } from "../types";
import {
  defaultRequest as DEFAULT_REQUEST,
  requestI18nMessage,
  getRuntimeOrigin,
} from "./i18nApi";
import {
  listenVisibilityChange,
  validateI18nOptions,
  performanceMonitor,
} from "./i18nUtils";
import { loadFallbackLocales } from "./i18nFallback";

const DEFAULT_BASE_URL = getRuntimeOrigin();

type LoaderResult = {
  language: string;
  version: number | string;
  data: Record<string, string>;
};

/**
 * in-flight 去重表。key 同 cacheKey（默认 language）。
 *
 * 为什么需要：路由守卫、组件 setup、visibilitychange 三处可能在同一帧触发同一份词条的加载，
 * 没有这张表就是 N 次网络请求 + N 次缓存写入。分模块加载后这种并发是常态而非例外。
 *
 * entry 同时承载「首次 merge 就位」状态：复用在途请求的新调用方也要拿到 onFirstMerge
 * 时机（已就位立即触发，未就位排队），否则复用预加载（无回调）的 Promise 会导致
 * 用户切换语言拿不到切 locale 时机（TASK-101 防闪回）。
 */
interface InFlightEntry {
  promise: Promise<LoaderResult>;
  firstMerged: boolean;
  onFirstMergeCbs: Array<() => void>;
}
const inFlight = new Map<string, InFlightEntry>();

/**
 * 加载 i18n 资源。同一 cacheKey 的并发调用共享同一个 Promise。
 * @param options
 */
export function i18nLoader(options: I18nLoaderOptions): Promise<LoaderResult> {
  const key = options.cacheKey || options.language || "en_US";
  const hit = inFlight.get(key);
  if (hit) {
    if (options.onFirstMerge) {
      if (hit.firstMerged) options.onFirstMerge();
      else hit.onFirstMergeCbs.push(options.onFirstMerge);
    }
    return hit.promise;
  }

  // 先登记 entry 再启动：merge 一旦发生（缓存命中路径很快），首次 merge 回调不能丢
  const entry: InFlightEntry = {
    promise: undefined as unknown as Promise<LoaderResult>,
    firstMerged: false,
    onFirstMergeCbs: options.onFirstMerge ? [options.onFirstMerge] : [],
  };
  inFlight.set(key, entry);

  const wrapped: I18nLoaderOptions = {
    ...options,
    // 回调已登记进 entry，这里必须剔除：runLoader 会把 options 注册进 visibilitychange
    // 重载链，带着 onFirstMerge 的话 tab 重获焦点重载词条会再次触发「首次就位」——
    // 宿主拿它切 locale 时，用户切走的语言会被翻回来
    onFirstMerge: undefined,
    mergeLocale: (lang, data) => {
      options.mergeLocale?.(lang, data);
      if (!entry.firstMerged) {
        entry.firstMerged = true;
        entry.onFirstMergeCbs.splice(0).forEach((cb) => cb());
      }
    },
  };

  entry.promise = runLoader(wrapped).finally(() => inFlight.delete(key));
  return entry.promise;
}

async function runLoader(options: I18nLoaderOptions): Promise<LoaderResult> {
  const {
    language = "en_US",
    cacheKey,
    project,
    brand,
    openDraft = false,
    openVisibilityChange = true,
    request = DEFAULT_REQUEST,
    requestBaseUrl = DEFAULT_BASE_URL,
    requestTimeout = 5000,
    requestRetries = 2,
    mergeLocale,
    fallbackLocales,
    requestSecretKey = "shared-secret",
    cacheType = "indexedDB",
    cdnRequestRetries = 2,
    cdnRequestTimeout = 5000,
    cdnRequestBaseUrl,
    showLog = false,
    dbName,
    storeName,
    storageKey,
    downloadI18nUrl,
    getLatestVersionInfoUrl,
    onVersionUndefined,
  } = options;
  // 开启监听 visibilitychange 事件
  if (openVisibilityChange) {
    listenVisibilityChange({
      ...options,
      i18nLoader: i18nLoader,
    });
  }

  showLog && console.log("🌟 i18nLoader options => ", options);

  // 校验参数
  validateI18nOptions(options);

  // 性能监控
  const stopCacheMonitor = performanceMonitor("Cache retrieval", showLog);

  // 缓存键：分模块时由 cacheKey 隔离，不传则退回 language（老行为）
  const ck = cacheKey || language;
  // localStorage 缓存只有一个 key、按 lang 字段校验：多语种各自刷新（visibilitychange 分槽）时会互相删空。
  // 有 cacheKey 时按它拆分 key；未传 cacheKey 的老接入方保持原 key
  const lsKey = storageKey ?? (cacheKey ? `i18n-fallback:${cacheKey}` : undefined);

  // 1. 尝试从缓存读取多语言
  const cached = await getCache(ck, cacheType, {
    dbName,
    storeName,
    storageKey: lsKey,
  });
  stopCacheMonitor();

  showLog && console.log("cached?.content => ", cached?.content);

  if (cached?.content) {
    mergeLocale?.(language, cached?.content);
  } else {
    // 2. 缓存不存在时，使用 fallback json 兜底
    await loadFallbackLocales(language, fallbackLocales, mergeLocale);
  }

  try {
    const requestOptions = {
      language,
      project,
      brand,
      version: cached?.version || null,
      openDraft,
      requestTimeout,
      requestRetries,
      requestBaseUrl,
      requestSecretKey,
      downloadI18nUrl,
      getLatestVersionInfoUrl,
    };

    let res;
    if (openDraft) {
      // 草稿模式：直接请求 i18n 消息
      res = await requestI18nMessage(requestOptions);
    } else {
      // 正常模式：使用自定义请求函数（可能返回 false 表示无需更新）
      const result = await request({
        ...requestOptions,
        cdnRequestRetries,
        cdnRequestTimeout,
        cdnRequestBaseUrl,
      });
      if (result === false) {
        return {
          language,
          version: cached?.version || 0,
          data: cached?.content || {},
        };
      }
      res = result;
    }

    let version = (res as any)?.version

    // 线上环境并且version字段异常为undefined的时候，进行响应数据上报，并进行version值兜底
    if (!openDraft && version === undefined) {
      if (typeof onVersionUndefined === 'function') {
        onVersionUndefined(typeof res === 'object' && res !== null ? res : { res });
      }
      version = 0
    }

    const content = (res as any)?.content;

    if (content) {
      mergeLocale?.(language, content);
      setCache(ck, content, version, cacheType, {
        dbName,
        storeName,
        storageKey: lsKey,
      });
    }

    return {
      language,
      version: version || 0,
      data: cached?.content || content,
    };
  } catch (err) {
    console.error("i18n loader fetch failed error => ", err);

    if (!cached?.content) {
      // 4. 缓存不存在时，使用 fallback json
      return await loadFallbackLocales(language, fallbackLocales, mergeLocale);
    }

    return {
      language,
      version: cached?.version || -1,
      data: cached?.content || {},
    };
  }
}

/**
 * 切语言时守住「防闪回」这一段时序，别的什么都不做 —— 预拉桶、持久化偏好、
 * 业务分支全部留在宿主，各 app 的切语言流程本来就该长得不一样。
 *
 * 守的是什么：词条【首次 merge 就位】那一刻立即切 locale，而不是等整个加载链
 * （含网络增量）结束。否则 UI 标签已变新语言、locale 仍是旧值，正文短暂闪回上一个
 * 语言（TASK-101 线上事故）。加载链 settle 后仍一条都没 merge（缓存/本地 chunk/网络
 * 全失败）也要切过去，让 vue-i18n 的 fallbackLocale 兜底渲染，而不是卡在旧语言。
 *
 * ```ts
 * await switchLocaleWhenReady({
 *   load: (onFirstMerge) => loadI18nMessage(localeKey, onFirstMerge),
 *   setLocale: () => { i18n.global.locale = localeKey },
 * })
 * ```
 */
export async function switchLocaleWhenReady(opts: {
  /** 发起加载，把拿到的 onFirstMerge 透传给 i18nLoader 的同名选项 */
  load: (onFirstMerge: () => void) => Promise<unknown>;
  /** 词条就位那一刻做什么（通常是写全局 locale） */
  setLocale: () => void;
}): Promise<void> {
  let merged = false;
  await opts.load(() => {
    merged = true;
    opts.setLocale();
  });
  if (!merged) opts.setLocale();
}

// 重新导出其他模块的函数，保持向后兼容
export { loadFallbackLocales } from "./i18nFallback";
export {
  listenVisibilityChange,
  resetVisibilityChangeState,
  isI18nLoaderCurrentlyRunning,
  getLastVisibilityChangeTime,
} from "./i18nUtils";
