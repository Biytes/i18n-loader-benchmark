import { buildOwnerIndex, maxPrefixSegments } from './prefixOwner';
import type { PrefixMapLike } from './prefixOwner';

export interface SyncCacheStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SyncCacheOptions {
  /** localStorage 键名，不同宿主/门户须隔离（如 AU_CP_I18N_CORE_CACHE） */
  storageKey: string;
  /**
   * 读取当前真实 locale key。flush 时仅落盘与当前 locale 匹配的待写任务，
   * 防止 hover 预加载、visibilitychange 多槽刷新、促销只拉词条把缓存覆写成非当前语种。
   * 也可留空并在实例创建后用 bindLocaleGetter() 迟绑定（解循环依赖）。
   */
  getCurrentLocale?: () => string;
  /**
   * 无需在 localStorage 存词条的语种（如入口已静态打包 en_US），
   * 切到这些语种时直接移除 storageKey 释放空间。默认 ['en_US']。
   */
  skipLocales?: string[];
  /**
   * 可选词条裁剪/过滤函数（如 CP 传 createCoreMessageFilter(declMap) 只留 core 桶；
   * 不传时保留所有字符串值词条）。
   */
  filterMessages?: (messages: Record<string, unknown>) => Record<string, string>;
  /** 最小词条数阈值，低于此值不覆写已有好缓存（防残缺包污染）。默认 50 */
  minKeys?: number;
  /** 序列化后最大字符数上限，超限跳过写入并触发 onOversize 一次。默认 350_000 */
  maxChars?: number;
  /** requestIdleCallback 超时兜底（ms）。默认 1500 */
  idleTimeoutMs?: number;
  /** 体积超限回调（每实例最多触发一次）；默认 console.warn */
  onOversize?: (info: { localeKey: string; length: number; maxChars: number }) => void;
  /** 可选存储替身（默认 window.localStorage，便于单测注入） */
  storage?: SyncCacheStorage;
}

export interface SyncCache {
  /** 0ms 同步读取指定语种的缓存词条（内置 {raw, parsed} 缓存，未变时免重复 JSON.parse） */
  read(localeKey: string): Record<string, string> | null;
  /** 迟绑定当前 locale 读取器（解 syncCache ↔ i18n 实例循环依赖） */
  bindLocaleGetter(getter: () => string): void;
  /** 标记当前 locale 是否为临时覆盖（如路由 limitLang）：临时期间 flush 静默丢弃，不覆写用户偏好缓存 */
  setTemporary(temporary: boolean): void;
  /** 在浏览器空闲时异步刷新缓存，按语种暂存、flush 时仅落当前 locale */
  scheduleWrite(localeKey: string, messages: Record<string, unknown>): void;
  /** 切回 skipLocales（如 en_US）时异步移除旧缓存 */
  scheduleClear(localeKey: string): void;
}

interface StoredCache {
  lang?: string;
  messages?: Record<string, string>;
}

const DEFAULT_MIN_KEYS = 50;
const DEFAULT_MAX_CHARS = 350_000;
const DEFAULT_IDLE_TIMEOUT_MS = 1500;

function defaultFilterMessages(messages: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(messages)) {
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

/**
 * 基于模块声明表生成「只保留 core 桶」的词条过滤器，与构建期 splitter 共用同一套
 * buildOwnerIndex + 段边界匹配语义：crossModuleKeys 留 core，命中任一业务模块前缀的剔除。
 */
export function createCoreMessageFilter(
  declMap: PrefixMapLike
): (messages: Record<string, unknown>) => Record<string, string> {
  const crossModuleKeys = new Set<string>(declMap.crossModuleKeys ?? []);
  const owner = buildOwnerIndex(declMap);
  const maxSeg = maxPrefixSegments(owner);

  const isBusinessKey = (key: string): boolean => {
    if (crossModuleKeys.has(key)) return false;
    if (owner.has(key)) return true;

    let searchFrom = 0;
    for (let seg = 1; seg <= maxSeg; seg++) {
      const dotIdx = key.indexOf('.', searchFrom);
      if (dotIdx === -1) break;
      if (owner.has(key.slice(0, dotIdx))) return true;
      searchFrom = dotIdx + 1;
    }
    return false;
  };

  return (messages: Record<string, unknown>): Record<string, string> => {
    const core: Record<string, string> = {};
    for (const [key, value] of Object.entries(messages)) {
      if (typeof value !== 'string') continue;
      if (!isBusinessKey(key)) core[key] = value;
    }
    return core;
  };
}

/**
 * 单 key localStorage 同步首屏词条缓存：
 * 解决异步 IndexedDB 晚于首帧渲染导致的首屏闪英文问题，同时避免多语种并发刷新互相覆盖。
 */
export function createSyncCache(opts: SyncCacheOptions): SyncCache {
  const {
    storageKey,
    skipLocales = ['en_US'],
    filterMessages = defaultFilterMessages,
    minKeys = DEFAULT_MIN_KEYS,
    maxChars = DEFAULT_MAX_CHARS,
    idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
    onOversize,
  } = opts;

  const CLEAR_SENTINEL = Symbol('clear-cache');
  const skipSet = new Set<string>(skipLocales);
  const pendingWrites = new Map<string, Record<string, unknown> | typeof CLEAR_SENTINEL>();
  let writeScheduled = false;
  let localeGetter: (() => string) | undefined = opts.getCurrentLocale;
  let localeIsTemporary = false;
  let parsedCache: { raw: string; parsed: StoredCache | null } | null = null;
  let oversizeWarned = false;

  const getStorage = (): SyncCacheStorage | undefined => {
    if (opts.storage) return opts.storage;
    if (typeof window !== 'undefined') return window.localStorage;
    return undefined;
  };

  function readRaw(): StoredCache | null {
    try {
      const raw = getStorage()?.getItem(storageKey);
      if (!raw) {
        parsedCache = null;
        return null;
      }
      // 原始串未变直接复用解析结果，避免每次导航重复 JSON.parse 100KB+；
      // 外部改写 localStorage 时 getItem 串变化，缓存自然失效。
      if (parsedCache?.raw === raw) return parsedCache.parsed;
      const json = JSON.parse(raw) as StoredCache | null;
      const parsed = json && typeof json === 'object' ? json : null;
      parsedCache = { raw, parsed };
      return parsed;
    } catch {
      // localStorage 禁用或内容损坏时静默降级，退回 IndexedDB/网络链路
      return null;
    }
  }

  function writeRaw(payload: StoredCache): void {
    try {
      const storage = getStorage();
      if (!storage) return;
      const serialized = JSON.stringify(payload);
      if (serialized.length > maxChars) {
        // 超限时同步移除可能残留的旧版缓存，避免首帧一直吐出未更新的旧文案
        clearRaw();
        if (!oversizeWarned) {
          oversizeWarned = true;
          if (onOversize) {
            onOversize({ localeKey: payload.lang ?? '', length: serialized.length, maxChars });
          } else {
            console.warn(
              `[i18n-loader] 首屏同步缓存超出 ${maxChars} 字符上限未写入：lang=${payload.lang}，length=${serialized.length}`
            );
          }
        }
        return;
      }
      storage.setItem(storageKey, serialized);
      parsedCache = { raw: serialized, parsed: payload };
    } catch {
      // localStorage 禁用或超配额时静默跳过，降级回 IndexedDB 链路
    }
  }

  function clearRaw(): void {
    parsedCache = null;
    try {
      getStorage()?.removeItem(storageKey);
    } catch {
      // localStorage 禁用时静默跳过
    }
  }

  function flush(): void {
    writeScheduled = false;
    const current = localeGetter?.();
    // 未注入读取器时退回「最后一次写入」语义（兼容单测直接调用）
    const localeKey = current ?? [...pendingWrites.keys()].pop();
    const entry = localeKey ? pendingWrites.get(localeKey) : undefined;
    pendingWrites.clear();
    if (!localeKey || !entry || localeIsTemporary) return;

    if (entry === CLEAR_SENTINEL || skipSet.has(localeKey)) {
      clearRaw();
      return;
    }

    const filtered = filterMessages(entry);
    if (Object.keys(filtered).length < minKeys) return;

    writeRaw({ lang: localeKey, messages: filtered });
  }

  function enqueue(localeKey: string, payload: Record<string, unknown> | typeof CLEAR_SENTINEL): void {
    if (!localeKey) return;
    pendingWrites.delete(localeKey); // 重新插入保证「最后写入」顺序
    pendingWrites.set(localeKey, payload);
    if (writeScheduled) return;
    writeScheduled = true;

    const win = typeof window !== 'undefined' ? (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }) : undefined;
    if (win && typeof win.requestIdleCallback === 'function') {
      win.requestIdleCallback(flush, { timeout: idleTimeoutMs });
    } else {
      setTimeout(flush, 0);
    }
  }

  function scheduleWrite(localeKey: string, messages: Record<string, unknown>): void {
    enqueue(localeKey, messages);
  }

  return {
    read(localeKey: string): Record<string, string> | null {
      if (!localeKey || skipSet.has(localeKey)) return null;
      const parsed = readRaw();
      if (!parsed || parsed.lang !== localeKey || !parsed.messages || typeof parsed.messages !== 'object') {
        return null;
      }
      return Object.keys(parsed.messages).length > 0 ? parsed.messages : null;
    },
    bindLocaleGetter(getter: () => string): void {
      localeGetter = getter;
    },
    setTemporary(temporary: boolean): void {
      localeIsTemporary = temporary;
    },
    scheduleWrite,
    scheduleClear(localeKey: string): void {
      enqueue(localeKey, CLEAR_SENTINEL);
    },
  };
}
