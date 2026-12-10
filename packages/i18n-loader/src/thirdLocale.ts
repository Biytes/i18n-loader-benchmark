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
