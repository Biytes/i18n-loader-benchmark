/**
 * 三方语言包（element-plus / dayjs 等）加载壳。
 *
 * loader 表必须留宿主：`() => import('element-plus/es/locale/lang/xx')` 是构建期绑定，
 * 收进包会让包依赖 element-plus。包只收编三宿主逐行同构的壳逻辑，并顺带修掉旧壳的
 * 并发缺陷 —— 旧版 `loadingStatus` 是全局单布尔，语言 A 在途时对语言 B 的调用被
 * 静默丢弃（不是去重，是丢请求）；本版按 language 记账。
 */

export interface ThirdLocaleLoaderOptions {
  /** 语言 → loader 列表。key 用宿主自己的语言键（locale key 或文件名均可，调用侧一致即可） */
  loaders: Record<string, Array<() => Promise<unknown>>>;
  /** 合并进 i18n 实例 */
  merge: (language: string, data: Record<string, unknown>) => void;
  /** 加载失败回调（默认静默；旧 web-portal 版会 throw、partner-portal 版 warn —— 策略归宿主） */
  onError?: (language: string, err: unknown) => void;
}

/** 加载某语言的三方语言包并 merge。同语言只成功加载一次；失败允许重试；不同语言互不阻塞 */
export function createThirdLocaleLoader(
  opts: ThirdLocaleLoaderOptions
): (language: string) => Promise<void> {
  const { loaders, merge, onError } = opts;
  const done = new Set<string>();
  const inFlight = new Map<string, Promise<void>>();

  return (language: string) => {
    if (!language || !loaders[language] || done.has(language)) return Promise.resolve();
    const existing = inFlight.get(language);
    if (existing) return existing;

    const p = Promise.all(loaders[language].map((load) => load()))
      .then((modules) => {
        const langData: Record<string, unknown> = {};
        for (const mod of modules) {
          Object.assign(langData, (mod && ((mod as any).default || mod)) || {});
        }
        merge(language, langData);
        done.add(language);
      })
      .catch((err) => {
        onError?.(language, err);
      })
      .finally(() => inFlight.delete(language));
    inFlight.set(language, p);
    return p;
  };
}

export interface LocalePackCache<T> {
  /** 同步读取已缓存的语言包，未命中返回 undefined */
  getCached(language: string): T | undefined;
  /** 异步预加载并缓存语言包（幂等、并发去重、失败 fail-open 且允许下次重试） */
  preload(language: string): Promise<T | undefined>;
}

/**
 * 泛型三方语言包单缓存（如 Element Plus 语言包）：
 * 供组件库 Provider（需同步读对象 + 异步预热）与 vue-i18n merge 共用同一份缓存与在途去重，
 * 包本身零三方 UI 依赖，具体 dynamic import 映射表留宿主。
 */
export function createLocalePackCache<T>(
  loaders: Record<string, () => Promise<{ default?: T } | T>>,
  onError?: (language: string, err: unknown) => void
): LocalePackCache<T> {
  const loaded = new Map<string, T>();
  const inFlight = new Map<string, Promise<T | undefined>>();

  return {
    getCached(language: string): T | undefined {
      return loaded.get(language);
    },
    preload(language: string): Promise<T | undefined> {
      if (!language) return Promise.resolve(undefined);

      const cached = loaded.get(language);
      if (cached !== undefined) return Promise.resolve(cached);

      const existing = inFlight.get(language);
      if (existing !== undefined) return existing;

      const loader = loaders[language];
      if (!loader) return Promise.resolve(undefined);

      // 用 async IIFE 同步触发 loader()，不凭空多加一层 Promise.resolve().then 微任务，
      // 确保调用方（含 Vue watch 立即回调与并发测试）在最小微任务轮次拿到结果；
      // settled 守卫确保 loader() 同步抛错时 finally 先于 set 执行也不会把死 Promise 锁死在 inFlight。
      let settled = false;
      const promise = (async () => {
        try {
          const mod = await loader();
          const pack =
            mod && typeof mod === 'object' && 'default' in mod
              ? (mod as { default?: T }).default
              : (mod as T | undefined);
          if (pack !== undefined) loaded.set(language, pack);
          return pack;
        } catch (err) {
          onError?.(language, err);
          return undefined;
        } finally {
          settled = true;
          inFlight.delete(language);
        }
      })();

      if (!settled) inFlight.set(language, promise);
      return promise;
    },
  };
}
