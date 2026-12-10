import type { I18nLoaderOptions } from '../types';
import { i18nLoader, switchLocaleWhenReady } from './i18nLoader';
import { createSessionPreloader } from './i18nUtils';
import type { SyncCache } from './syncCache';

type LoaderResult = {
  language: string;
  version: number | string;
  data: Record<string, string>;
};

/**
 * 判定 i18nLoader 返回结果是否代表「远端/缓存真正成功加载」：
 * 只有 version 存在且解析为有限正数才常驻去重；undefined / NaN / <=0（如 fallback 的 -1）
 * 一律视为未成功，清理会话缓存允许下次切换或重进时重试。
 */
export function isLoadSucceeded(result: unknown): boolean {
  const rawVersion = (result as { version?: number | string } | undefined)?.version;
  if (rawVersion === undefined || rawVersion === null || rawVersion === '') return false;
  const parsed = Number(rawVersion);
  return Number.isFinite(parsed) && parsed > 0;
}

export interface LocaleSessionOptions {
  /** 读取当前全局 locale key（如 i18n.global.locale） */
  getLocale: () => string;
  /** 设置当前全局 locale key */
  setLocale: (localeKey: string) => void;
  /** 读取指定语种当前已合并在内存中的词条表 */
  getLocaleMessages: (localeKey: string) => Record<string, unknown> | undefined;
  /** 将词条合并到指定语种 */
  mergeLocale: (localeKey: string, data: Record<string, unknown>) => void;
  /** 语言键归一化（如 getDefaultLanguage），默认原样返回 */
  normalizeLocale?: (language: string) => string;
  /** 将用户语言偏好持久化（如 setLanguageByLocal），仅 persist !== false 时调用 */
  persistLocale?: (localeKey: string) => void;
  /** 入口已同步打包、无需等待首包的语种集合。默认 ['en_US'] */
  skipWaitLocales?: string[];
  /** 可选首屏同步缓存（createSyncCache） */
  syncCache?: SyncCache;
  /** 首次发起某语种加载前的钩子（如触发三方组件库语言包加载） */
  onBeforeLoad?: (localeKey: string) => void;
  /** 切语言前执行的异步钩子（如预拉当前路由业务桶），失败自动忽略不阻塞切换 */
  onBeforeSwitch?: (localeKey: string) => Promise<unknown>;
  /** hover/菜单预加载时触发的前置钩子（如顺带预拉桶） */
  onBeforePreload?: (localeKey: string) => void;
  /** 为指定 localeKey 组装底层 i18nLoader 配置（cacheKey/project/brand/fallbackLocales 等由宿主决定） */
  buildLoaderOptions: (
    localeKey: string
  ) => Omit<I18nLoaderOptions, 'mergeLocale' | 'onFirstMerge'>;
  /** 可选底层 loader 替身（默认 i18nLoader，便于单测注入） */
  loader?: (options: I18nLoaderOptions) => Promise<LoaderResult>;
}

export interface RestoreCacheOptions {
  /** 是否持久化用户偏好并更新同步缓存。临时语言（如 limitLang）传 false。默认 true */
  persist?: boolean;
}

export interface PrepareLocaleOptions {
  /** 是否持久化用户偏好并更新同步缓存。默认 true */
  persist?: boolean;
  /** 首包就位等待上限（ms），超时 fail-open 返回。默认 800 */
  timeoutMs?: number;
}

export interface SwitchLocaleOptions {
  /** 是否把目标语言同步到全局 locale（促销页只拉词条不改全局传 false）。默认 true */
  syncGlobalLocale?: boolean;
  /** 是否持久化用户偏好并更新同步缓存（临时路由覆盖传 false）。默认 true */
  persist?: boolean;
}

export interface LocaleSession {
  /**
   * 加载某语种词条（会话级常驻去重 + 在途复用 + onFirstMerge 排队）。
   * 仅 isLoadSucceeded(res) 常驻；失败/fallback 自动清 entry 允许重试。
   * visibilitychange 刷新仍直走底层 i18nLoader，不经此缓存拦截。
   */
  load(language: string, onFirstMerge?: () => void): Promise<LoaderResult>;
  /** 等待目标语种首次 merge 就位（不等远端 CDN 增量），超时/失败 fail-open 返回 false */
  waitFirstReady(language: string, timeoutMs?: number): Promise<boolean>;
  /** 0ms 同步用本地缓存（或已就位内存词条）恢复目标语种，绝不阻塞主线程 */
  restoreFromCache(language: string, options?: RestoreCacheOptions): boolean;
  /**
   * 路由放行前准备目标语种：等首包就位后切 locale；
   * 若等待期间全局 locale 已被用户手动切走，绝不回写覆盖。
   */
  prepareForLocale(language: string, options?: PrepareLocaleOptions): Promise<void>;
  /** 切换语言全编排：同语种短路 → onBeforeSwitch → 持久化 → 首次 merge 即切 locale → 切稳后同步缓存 */
  switchLocale(language: string, options?: SwitchLocaleOptions): Promise<void>;
  /** 会话级预加载单个语种（hover/菜单），不改全局 locale；失败或 version<=0 允许重试 */
  preload(language?: string): void;
}

interface SessionEntry {
  promise: Promise<LoaderResult>;
  firstMerged: boolean;
  succeeded: boolean;
  onFirstMergeCbs: Array<() => void>;
}

/**
 * 宿主级 i18n 会话状态机：收口「会话常驻去重 + 首包就位闸门 + 首屏同步缓存恢复 +
 * 守卫等待期/快速切语种防回写 + 切稳 locale 后回写同步缓存」五段高耦合时序逻辑。
 *
 * 与 i18nLoader 保持分层：i18nLoader 专注单次加载/缓存/visibilitychange，
 * 本工厂专注宿主会话生命周期，且全部宿主依赖经选项注入，零框架耦合。
 */
export function createLocaleSession(opts: LocaleSessionOptions): LocaleSession {
  const normalize = opts.normalizeLocale ?? ((l: string) => l);
  const skipWaitSet = new Set<string>(opts.skipWaitLocales ?? ['en_US']);
  const runUnderlying = opts.loader ?? i18nLoader;
  const entries = new Map<string, SessionEntry>();
  // 单调递增的语言切换意图序号：防快速切换 A→B→A 脏响应反杀最新语言，也防 prepareForLocale ABA
  let localeIntentSeq = 0;
  // 最近一次仍在进行的全局切换（switchLocale 且 syncGlobalLocale）。路由守卫的 prepareForLocale 撞上同目标在途切换时
  // 不能再递增意图序号，否则会作废这次切换；而它自己首包超时又放弃提交，界面就永久停在旧语言
  let inFlightSwitch: { lang: string; seq: number } | null = null;
  let isTemporaryLocale = false;

  // 自动绑定同步缓存读取器，确保 flush 永远按当前真实 locale 过滤
  opts.syncCache?.bindLocaleGetter(() => String(opts.getLocale()));

  // 持久化偏好失败（配额写满 / 存储被禁用）只告警，不能中断语言切换
  function persistLocaleSafe(localeKey: string): void {
    try {
      opts.persistLocale?.(localeKey);
    } catch (err) {
      console.warn('[i18n-loader] persistLocale failed:', err);
    }
  }

  function setTemporaryFlag(temporary: boolean): void {
    isTemporaryLocale = temporary;
    opts.syncCache?.setTemporary(temporary);
  }

  function syncCacheForLocale(localeKey: string, fallbackData?: Record<string, unknown>): void {
    if (!opts.syncCache) return;
    if (skipWaitSet.has(localeKey)) {
      opts.syncCache.scheduleClear(localeKey);
      return;
    }
    const mem = opts.getLocaleMessages(localeKey) ?? fallbackData;
    if (mem) opts.syncCache.scheduleWrite(localeKey, mem);
  }

  function commitLocaleChange(targetLang: string, persist: boolean, shouldSyncCache: boolean): void {
    const wasTemporary = isTemporaryLocale;
    // 无论 locale 是否变化先同步临时标记：离开 limitLang 回到同语种也能恢复正常落盘
    setTemporaryFlag(!persist);
    if (opts.getLocale() === targetLang) {
      if (persist && wasTemporary && (skipWaitSet.has(targetLang) || entries.get(targetLang)?.succeeded)) {
        syncCacheForLocale(targetLang);
      }
      return;
    }
    if (persist) persistLocaleSafe(targetLang);
    opts.setLocale(targetLang);
    if (persist && shouldSyncCache) syncCacheForLocale(targetLang);
  }

  function load(language: string, onFirstMerge?: () => void): Promise<LoaderResult> {
    const localeKey = normalize(language);
    const existing = entries.get(localeKey);
    if (existing) {
      if (onFirstMerge) {
        if (existing.firstMerged) onFirstMerge();
        else existing.onFirstMergeCbs.push(onFirstMerge);
      }
      return existing.promise;
    }

    opts.onBeforeLoad?.(localeKey);
    // 先构建选项再入表：若 buildLoaderOptions 同步抛错，不往 entries 留僵尸项
    const loaderOpts = opts.buildLoaderOptions(localeKey);

    // 先登记 entry 再启动 loader：缓存同步命中触发 mergeLocale 时不丢首包回调
    const entry: SessionEntry = {
      promise: undefined as unknown as Promise<LoaderResult>,
      firstMerged: false,
      succeeded: false,
      onFirstMergeCbs: onFirstMerge ? [onFirstMerge] : [],
    };
    entries.set(localeKey, entry);

    let rawPromise: Promise<LoaderResult>;
    try {
      rawPromise = runUnderlying({
        ...loaderOpts,
        mergeLocale: (_lang: string, data: Record<string, unknown>) => {
          opts.mergeLocale(localeKey, data);
          // 仅在首次加载已确认成功后（如 visibilitychange 后台热更新）经 mergeLocale 直刷同步缓存；
          // 首次冷加载期间由下方 isLoadSucceeded 判定后统一落盘，防止网络失败时 fallback 残包污染好缓存
          if (entry.succeeded) {
            opts.syncCache?.scheduleWrite(localeKey, data);
          }
          if (!entry.firstMerged) {
            entry.firstMerged = true;
            entry.onFirstMergeCbs.splice(0).forEach((cb) => cb());
          }
        },
      });
    } catch (err) {
      entries.delete(localeKey);
      throw err;
    }

    entry.promise = rawPromise
      .then((result) => {
        if (isLoadSucceeded(result)) {
          entry.succeeded = true;
          syncCacheForLocale(localeKey, result?.data);
        } else {
          entries.delete(localeKey);
        }
        return result;
      })
      .catch((err) => {
        entries.delete(localeKey);
        throw err;
      });

    return entry.promise;
  }

  function waitFirstReady(language: string, timeoutMs = 800): Promise<boolean> {
    const targetLang = normalize(language);
    if (!targetLang || skipWaitSet.has(targetLang)) return Promise.resolve(true);

    const existing = entries.get(targetLang);
    if (existing?.firstMerged) return Promise.resolve(true);

    return new Promise<boolean>((resolve) => {
      let finished = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (merged: boolean) => {
        if (finished) return;
        finished = true;
        if (timer !== undefined) clearTimeout(timer);
        resolve(merged);
      };
      timer = setTimeout(() => finish(false), timeoutMs);

      try {
        void load(targetLang, () => finish(true))
          .then(() => finish(false))
          .catch(() => finish(false));
      } catch {
        finish(false);
      }
    });
  }

  function restoreFromCache(language: string, options: RestoreCacheOptions = {}): boolean {
    const targetLang = normalize(language);
    if (!targetLang) return false;

    const persist = options.persist !== false;
    if (skipWaitSet.has(targetLang)) {
      localeIntentSeq++;
      commitLocaleChange(targetLang, persist, true);
      return true;
    }

    const entry = entries.get(targetLang);
    const restoredFromMemory = Boolean(entry?.firstMerged);
    if (!restoredFromMemory) {
      const cached = opts.syncCache?.read(targetLang);
      if (!cached) return false;
      opts.mergeLocale(targetLang, cached);
    }

    localeIntentSeq++;
    // 从已成功加载的内存对齐时补写同步缓存（首次 merge 可能早于 locale 切换被 flush 过滤）；未成功降级包不落盘
    commitLocaleChange(targetLang, persist, Boolean(entry?.succeeded));
    return true;
  }

  async function prepareForLocale(
    language: string,
    options: PrepareLocaleOptions = {}
  ): Promise<void> {
    const targetLang = normalize(language);
    // 同目标的全局切换仍是最新意图：交给它提交 locale，这里只等首包就位（保留守卫的等待上限），不抢序号
    if (inFlightSwitch && inFlightSwitch.lang === targetLang && inFlightSwitch.seq === localeIntentSeq) {
      await waitFirstReady(targetLang, options.timeoutMs ?? 800);
      return;
    }
    // 记下等待前的意图序号与 locale：等待窗口内用户若手动切换语言（含 A→B→A），首包到达后不得覆盖
    const mySeq = ++localeIntentSeq;
    const localeBefore = opts.getLocale();
    const ready = await waitFirstReady(targetLang, options.timeoutMs ?? 800);

    if (ready && mySeq === localeIntentSeq && opts.getLocale() === localeBefore && localeBefore !== targetLang) {
      const shouldSyncCache = skipWaitSet.has(targetLang) || Boolean(entries.get(targetLang)?.succeeded);
      commitLocaleChange(targetLang, options.persist !== false, shouldSyncCache);
    }
  }

  async function switchLocale(
    language: string,
    options: SwitchLocaleOptions = {}
  ): Promise<void> {
    const targetLang = normalize(language);
    const syncGlobalLocale = options.syncGlobalLocale !== false;
    const mySeq = syncGlobalLocale ? ++localeIntentSeq : localeIntentSeq;
    if (!syncGlobalLocale) return runSwitch(targetLang, options, mySeq);
    // 从递增序号那一刻起登记在途：守卫最常在 onBeforeSwitch 预拉桶的等待窗口里插进来
    inFlightSwitch = { lang: targetLang, seq: mySeq };
    try {
      await runSwitch(targetLang, options, mySeq);
    } finally {
      if (inFlightSwitch?.seq === mySeq) inFlightSwitch = null;
    }
  }

  async function runSwitch(
    targetLang: string,
    options: SwitchLocaleOptions,
    mySeq: number
  ): Promise<void> {
    const syncGlobalLocale = options.syncGlobalLocale !== false;
    // 只拉词条、不改全局 locale（促销页局部语言）时默认不写用户偏好，显式传 persist 时以传入为准
    const persist = options.persist ?? syncGlobalLocale;

    const settled = entries.get(targetLang);
    if (settled && opts.getLocale() === targetLang) {
      if (persist) persistLocaleSafe(targetLang);
      if (syncGlobalLocale) {
        const wasTemporary = isTemporaryLocale;
        setTemporaryFlag(!persist);
        // limitLang 临时态转正为同语种时立即刷新同步缓存（或清 en_US 旧缓存），不等下次 visibilitychange
        if (persist && (wasTemporary || settled.succeeded || skipWaitSet.has(targetLang))) {
          syncCacheForLocale(targetLang);
        }
      }
      await settled.promise;
      return;
    }

    if (opts.onBeforeSwitch) {
      await opts.onBeforeSwitch(targetLang).catch(() => {
        // 预拉桶失败不阻塞语言切换，交由 missing 自愈兜底
      });
      if (syncGlobalLocale && mySeq !== localeIntentSeq) return;
    }

    if (persist) persistLocaleSafe(targetLang);

    const applyLocaleAndCache = () => {
      if (!syncGlobalLocale || mySeq !== localeIntentSeq) return;
      setTemporaryFlag(!persist);
      opts.setLocale(targetLang);
      // 必须在 locale 切稳后再调度同步缓存，且仅对已成功加载或 skipWait 语种落盘，防止降级残包污染缓存
      if (persist && (skipWaitSet.has(targetLang) || entries.get(targetLang)?.succeeded)) {
        syncCacheForLocale(targetLang);
      }
    };

    await switchLocaleWhenReady({
      load: (onFirstMerge) => load(targetLang, onFirstMerge),
      setLocale: applyLocaleAndCache,
    });
  }

  const preloadInner = createSessionPreloader(async (lang: string) => {
    const targetLang = normalize(lang);
    opts.onBeforePreload?.(targetLang);
    const res = await load(targetLang);
    if (!isLoadSucceeded(res)) {
      throw new Error(`i18n preload did not succeed for ${targetLang}`);
    }
  });

  return {
    load,
    waitFirstReady,
    restoreFromCache,
    prepareForLocale,
    switchLocale,
    preload(language?: string): void {
      if (!language) return;
      preloadInner(normalize(language));
    },
  };
}
