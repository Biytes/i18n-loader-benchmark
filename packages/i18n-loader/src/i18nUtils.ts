import type { I18nLoaderOptions, VisibilityChangeOptions } from "../types";

// 是否注册 visibilitychange 事件
let isRegisterVisibilityChange = false;

// 节流相关变量
let lastVisibilityChangeTime = 0;
let isI18nLoaderRunning = false;

/**
 * 已注册的 options，按 cacheKey 分桶。
 *
 * 为什么是 Map 不是单个值：分模块加载时一个页面会调 N 次 i18nLoader（每个模块一次）。
 * 存单值等于「最后一次调用赢」—— 用户切走再切回来时只有最后那个模块会刷新，
 * 其余模块永远停在旧版本，且不报错。
 */
const currentOptions = new Map<string, VisibilityChangeOptions>();

/**
 * 注册桶的键。不传 cacheKey 的老接入方共用一个槽位，保持 2.x「最后一次调用赢」：
 * 若按 language 分桶，切过 N 种语言后每次切回页面要刷 N 份，存量行为被改变。
 */
const LEGACY_SLOT = "__legacy__";
const bucketKey = (o: VisibilityChangeOptions): string =>
  o.cacheKey || LEGACY_SLOT;
const logKey = (o: VisibilityChangeOptions): string =>
  o.cacheKey || o.language || "en_US";

/**
 * 更新 visibilitychange 事件的 options
 * 用于在运行时更新配置（如 language 变化时）
 * @param options 新的选项配置
 */
export function updateVisibilityChangeOptions(
  options: VisibilityChangeOptions
): void {
  currentOptions.set(bucketKey(options), options);
}

/**
 * 获取最近一次注册的 visibilitychange options
 * @returns 最近注册的 options 或 null
 */
export function getVisibilityChangeOptions(): VisibilityChangeOptions | null {
  const all = [...currentOptions.values()];
  return all.length ? all[all.length - 1] : null;
}

/**
 * 监听 visibilitychange 事件
 * @param options
 * @param throttleDelay 节流延迟时间（毫秒），默认 2000ms
 */
export function listenVisibilityChange(options: VisibilityChangeOptions): void {
  // 始终更新对应桶，确保使用最新的配置
  currentOptions.set(bucketKey(options), options);

  if (isRegisterVisibilityChange) {
    return;
  }
  isRegisterVisibilityChange = true;

  document.addEventListener("visibilitychange", async () => {
    // 每个 cacheKey 一条，全部都要刷
    const all = [...currentOptions.values()];
    if (!all.length) {
      return;
    }

    // 节流与日志是全局行为，取任一条配置即可
    const cfg = all[0];
    const throttleDelay = cfg.visibilityThrottleDelay || 5000;
    const showLog = cfg.showLog || false;

    if (document.visibilityState === "visible") {
      const now = Date.now();

      // 节流逻辑：如果距离上次调用时间小于节流延迟，则跳过
      if (now - lastVisibilityChangeTime < throttleDelay) {
        showLog &&
          console.log(
            `🔄 [i18n-loader] 节流中，跳过 visibilitychange 事件 (距离上次调用 ${now - lastVisibilityChangeTime}ms)`
          );
        return;
      }

      // 如果 i18nLoader 正在运行，则跳过
      if (isI18nLoaderRunning) {
        showLog &&
          console.log(`🔄 [i18n-loader] i18nLoader 正在运行中，跳过本次调用`);
        return;
      }

      try {
        isI18nLoaderRunning = true;
        lastVisibilityChangeTime = now;

        showLog &&
          console.log(
            `🔄 [i18n-loader] 页面可见，开始刷新 ${all.length} 份 i18n 数据...`
          );

        // 逐条刷新。try/catch 放在循环内：一个模块失败不能拖垮其余模块
        for (const opts of all) {
          try {
            const result = await opts.i18nLoader?.(opts);

            showLog &&
              console.log(
                `✅ [i18n-loader] ${logKey(opts)} 刷新完成`,
                result
              );

            opts.onVisibilityChangeComplete?.(
              result || {
                language: opts.language,
                version: 0,
                data: {},
              }
            );
          } catch (error) {
            console.error(
              `❌ [i18n-loader] ${logKey(opts)} 刷新失败:`,
              error
            );
            opts.onVisibilityChangeError?.(error);
          }
        }
      } finally {
        isI18nLoaderRunning = false;
      }
    }
  });
}

/**
 * 重置 visibilitychange 监听状态
 * 主要用于测试或需要重新注册的场景
 */
export function resetVisibilityChangeState(): void {
  isRegisterVisibilityChange = false;
  lastVisibilityChangeTime = 0;
  isI18nLoaderRunning = false;
  currentOptions.clear();
}

/**
 * 验证 i18n 加载器必需的参数
 * @param options 加载器选项
 * @throws Error 当必需参数缺失时
 */
export function validateI18nOptions(options: I18nLoaderOptions): void {
  if (!options.brand) {
    throw new Error("brand is required");
  }
  if (!options.language) {
    throw new Error("language is required");
  }
  if (!options.project) {
    throw new Error("project is required");
  }
  if (!options.mergeLocale) {
    throw new Error("mergeLocale is required");
  }
  if (!options.fallbackLocales) {
    throw new Error("fallbackLocales is required");
  }
}

/**
 * 性能监控工具
 * @param label 监控标签
 * @returns 返回停止监控的函数
 */
export function performanceMonitor(
  label: string,
  showLog: boolean
): () => number {
  const start = performance.now();
  showLog && console.log(`🚀 ${label} started`);

  return () => {
    const duration = performance.now() - start;
    showLog && console.log(`⏱️ ${label} completed in ${duration.toFixed(2)}ms`);
    return duration;
  };
}

/**
 * 检查 i18nLoader 是否正在运行
 * @returns 是否正在运行
 */
export function isI18nLoaderCurrentlyRunning(): boolean {
  return isI18nLoaderRunning;
}

/**
 * 获取上次 visibilitychange 事件的时间
 * @returns 上次事件时间戳
 */
export function getLastVisibilityChangeTime(): number {
  return lastVisibilityChangeTime;
}

/**
 * 会话级预加载器：同一 key 只触发一次 load（hover 反复进出、菜单反复开合不重复打
 * version 查询接口）；load 失败自动出集允许下次重试。
 * 词条本身的过期更新仍由 i18nLoader 的 version 机制 + visibilitychange 负责，与此无关。
 */
export function createSessionPreloader(
  load: (key: string) => Promise<unknown>
): (key?: string) => void {
  const seen = new Set<string>();
  return (key) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    void Promise.resolve(load(key)).catch(() => {
      seen.delete(key);
    });
  };
}
