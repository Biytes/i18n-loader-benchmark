import type { I18nLoaderOptions } from '../types';
import { i18nLoader, switchLocaleWhenReady } from './i18nLoader';
import { createSessionPreloader } from './i18nUtils';
import type { SyncSnapshot } from './syncSnapshot';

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
  /** 可选同步首屏快照（createSyncSnapshot） */
  snapshot?: SyncSnapshot;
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

export interface HydrateOptions {
  /** 是否持久化用户偏好并更新快照。临时语言（如 limitLang）传 false。默认 true */
  persist?: boolean;
}

export interface PrepareLocaleOptions {
  /** 是否持久化用户偏好并更新快照。默认 true */
  persist?: boolean;
  /** 首包就位等待上限（ms），超时 fail-open 返回。默认 800 */
  timeoutMs?: number;
}

export interface SwitchLocaleOptions {
  /** 是否把目标语言同步到全局 locale（促销页只拉词条不改全局传 false）。默认 true */
  syncGlobalLocale?: boolean;
  /** 是否持久化用户偏好并更新快照（临时路由覆盖传 false）。默认 true */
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
  /** 0ms 同步用 LS 快照（或已就位内存词条）对齐目标语种，绝不阻塞主线程 */
  hydrateFromSnapshot(language: string, options?: HydrateOptions): boolean;
  /**
   * 路由放行前准备目标语种：等首包就位后切 locale；
   * 若等待期间全局 locale 已被用户手动切走，绝不回写覆盖。
   */
  prepareForLocale(language: string, options?: PrepareLocaleOptions): Promise<void>;
  /** 切换语言全编排：同语种短路 → onBeforeSwitch → 持久化 → 首次 merge 即切 locale → 切稳后同步快照 */
  switchLocale(language: string, options?: SwitchLocaleOptions): Promise<void>;
  /** 会话级预加载单个语种（hover/菜单），不改全局 locale；失败或 version<=0 允许重试 */
  preload(language?: string): void;
}

interface SessionEntry {
  promise: Promise<LoaderResult>;
  firstMerged: boolean;
  onFirstMergeCbs: Array<() => void>;
}

/**
 * 宿主级 i18n 会话状态机：收口「会话常驻去重 + 首包就位闸门 + 同步快照对齐 +
 * 守卫等待期防回写 + 切稳 locale 后回写快照」五段高耦合时序逻辑。
 *
 * 与 i18nLoader 保持分层：i18nLoader 专注单次加载/缓存/visibilitychange，
 * 本工厂专注宿主会话生命周期，且全部宿主依赖经选项注入，零框架耦合。
 */
export function createLocaleSession(opts: LocaleSessionOptions): LocaleSession {
  const normalize = opts.normalizeLocale ?? ((l: string) => l);
  const skipWaitSet = new Set<string>(opts.skipWaitLocales ?? ['en_US']);
  const runUnderlying = opts.loader ?? i18nLoader;
  const entries = new Map<string, SessionEntry>();

  // 自动绑定快照读取器，确保 flush 永远按当前真实 locale 过滤
  opts.snapshot?.bindLocaleGetter(() => String(opts.getLocale()));

  function syncSnapshotForLocale(localeKey: string): void {
    if (!opts.snapshot) return;
    if (skipWaitSet.has(localeKey)) {
      opts.snapshot.scheduleClear(localeKey);
      return;
    }
    const mem = opts.getLocaleMessages(localeKey);
    if (mem) opts.snapshot.scheduleWrite(localeKey, mem);
  }

  function commitLocaleChange(targetLang: string, persist: boolean, syncSnapshot: boolean): void {
    // 无论 locale 是否变化先同步临时标记：离开 limitLang 回到同语种也能恢复正常落盘
    opts.snapshot?.setTemporary(!persist);
    if (opts.getLocale() === targetLang) return;
    if (persist) opts.persistLocale?.(targetLang);
    opts.setLocale(targetLang);
    if (persist && syncSnapshot) syncSnapshotForLocale(targetLang);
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

    // 先登记 entry 再启动 loader：缓存同步命中触发 mergeLocale 时不丢首包回调
    const entry: SessionEntry = {
      promise: undefined as unknown as Promise<LoaderResult>,
      firstMerged: false,
      onFirstMergeCbs: onFirstMerge ? [onFirstMerge] : [],
    };
    entries.set(localeKey, entry);

    const loaderOpts = opts.buildLoaderOptions(localeKey);
    entry.promise = runUnderlying({
      ...loaderOpts,
      mergeLocale: (_lang: string, data: Record<string, unknown>) => {
        opts.mergeLocale(localeKey, data);
        opts.snapshot?.scheduleWrite(localeKey, data);
        if (!entry.firstMerged) {
          entry.firstMerged = true;
          entry.onFirstMergeCbs.splice(0).forEach((cb) => cb());
        }
      },
    })
      .then((result) => {
        if (!isLoadSucceeded(result)) {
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

      void load(targetLang, () => finish(true))
        .then(() => finish(false))
        .catch(() => finish(false));
    });
  }

  function hydrateFromSnapshot(language: string, options: HydrateOptions = {}): boolean {
    const targetLang = normalize(language);
    if (!targetLang) return false;

    const persist = options.persist !== false;
    if (skipWaitSet.has(targetLang)) {
      commitLocaleChange(targetLang, persist, true);
      return true;
    }

    const hydratedFromMemory = Boolean(entries.get(targetLang)?.firstMerged);
    if (!hydratedFromMemory) {
      const snap = opts.snapshot?.read(targetLang);
      if (!snap) return false;
      opts.mergeLocale(targetLang, snap);
    }

    // 从内存（而非 LS 快照）对齐时，首次 merge 可能早于 locale 切换已被 flush 过滤丢弃，此处补写快照
    commitLocaleChange(targetLang, persist, hydratedFromMemory);
    return true;
  }

  async function prepareForLocale(
    language: string,
    options: PrepareLocaleOptions = {}
  ): Promise<void> {
    const targetLang = normalize(language);
    // 记下等待前的 locale：等待窗口内用户若手动切换了语言，首包到达后不得改回
    const localeBefore = opts.getLocale();
    const ready = await waitFirstReady(targetLang, options.timeoutMs ?? 800);

    if (ready && opts.getLocale() === localeBefore && localeBefore !== targetLang) {
      commitLocaleChange(targetLang, options.persist !== false, true);
    }
  }

  async function switchLocale(
    language: string,
    options: SwitchLocaleOptions = {}
  ): Promise<void> {
    const targetLang = normalize(language);
    const persist = options.persist !== false;
    const syncGlobalLocale = options.syncGlobalLocale !== false;

    const settled = entries.get(targetLang);
    if (settled && opts.getLocale() === targetLang) {
      if (persist) opts.persistLocale?.(targetLang);
      if (syncGlobalLocale) opts.snapshot?.setTemporary(!persist);
      await settled.promise;
      return;
    }

    if (opts.onBeforeSwitch) {
      await opts.onBeforeSwitch(targetLang).catch(() => {
        // 预拉桶失败不阻塞语言切换，交由 missing 自愈兜底
      });
    }

    if (persist) opts.persistLocale?.(targetLang);

    const applyLocaleAndSnapshot = () => {
      if (!syncGlobalLocale) return;
      opts.snapshot?.setTemporary(!persist);
      opts.setLocale(targetLang);
      // 必须在 locale 切稳后再调度快照，避免 await 窗口抢先 flush 按旧 locale 误丢
      if (persist) syncSnapshotForLocale(targetLang);
    };

    await switchLocaleWhenReady({
      load: (onFirstMerge) => load(targetLang, onFirstMerge),
      setLocale: applyLocaleAndSnapshot,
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
    hydrateFromSnapshot,
    prepareForLocale,
    switchLocale,
    preload(language?: string): void {
      if (!language) return;
      preloadInner(normalize(language));
    },
  };
}
