// cache.ts
import { openDB, IDBPDatabase } from "idb";
import type { I18nLoaderOptions, CacheValue } from "../types";

// 默认配置常量
const DEFAULT_DB_NAME = "i18n-cache";
const DEFAULT_STORE_NAME = "locales";
const DEFAULT_STORAGE_KEY = "i18n-fallback";

// 缓存配置接口
interface CacheConfig {
  dbName?: string;
  storeName?: string;
  storageKey?: string;
}

// 使用 Map 管理多个数据库实例，支持不同的 dbName 配置
const dbInstanceMap = new Map<string, IDBPDatabase<any>>();

// -------- IndexedDB --------

/**
 * 检查 IndexedDB 是否可用
 */
function isIndexedDBAvailable(): boolean {
  try {
    return typeof indexedDB !== "undefined";
  } catch {
    return false;
  }
}

/**
 * 获取或创建 IndexedDB 实例
 * @param dbName 数据库名称
 * @param storeName 存储名称
 */
async function getDB(
  dbName: string = DEFAULT_DB_NAME,
  storeName: string = DEFAULT_STORE_NAME,
): Promise<IDBPDatabase<any>> {
  if (!isIndexedDBAvailable()) {
    throw new Error("IndexedDB not available");
  }
  // 检查是否已有该数据库实例
  const existingDB = dbInstanceMap.get(dbName);
  if (existingDB) {
    return existingDB;
  }

  // 创建新的数据库实例
  const newDB = await openDB<any>(dbName, 1, {
    upgrade(db) {
      // Safari/iPadOS 中 IndexedDB 实现的已知 bug，在数据库初始化或升级期间，db 对象（来自 event.target.result 的 onupgradeneeded）有时会是 undefined
      // 在这里做个添加防御性检查,没有db，直接return
      if (!db) return;
      if (!db.objectStoreNames.contains(storeName)) {
        db.createObjectStore(storeName);
      }
    },
  });

  dbInstanceMap.set(dbName, newDB);
  return newDB;
}

/**
 * 从 IndexedDB 读取缓存
 */
async function getIDBCache(
  localeKey: string,
  config: CacheConfig = {},
): Promise<CacheValue | undefined> {
  const { dbName = DEFAULT_DB_NAME, storeName = DEFAULT_STORE_NAME } = config;
  const db = await getDB(dbName, storeName);
  return db.get(storeName, localeKey) as Promise<CacheValue | undefined>;
}

/**
 * 写入缓存到 IndexedDB
 */
async function setIDBCache(
  localeKey: string,
  value: CacheValue,
  config: CacheConfig = {},
): Promise<void> {
  const { dbName = DEFAULT_DB_NAME, storeName = DEFAULT_STORE_NAME } = config;
  const db = await getDB(dbName, storeName);
  await db.put(storeName, value, localeKey);
}

// -------- localStorage --------

// 探针结果缓存：localStorage 可用性在同一会话内不会变化，避免重复试写
let localStorageAvailable: boolean | undefined;

/**
 * 检查 localStorage 是否真正可用
 * 覆盖三类异常环境：
 *  1. localStorage 为 null（如 Android WebView 禁用 DOM Storage）
 *  2. 访问属性即抛 SecurityError（隐私模式 / 被分区的第三方 iframe）
 *  3. 可读但写入抛 QuotaExceededError（部分隐私模式）
 * 注意：不能用 typeof 判断，typeof null === "object" 会漏判 null
 */
function isLocalStorageAvailable(): boolean {
  if (localStorageAvailable !== undefined) return localStorageAvailable;
  try {
    const storage = typeof window !== "undefined" ? window.localStorage : null;
    if (storage == null) return (localStorageAvailable = false);
    const probeKey = "__i18n_ls_probe__";
    storage.setItem(probeKey, probeKey);
    storage.removeItem(probeKey);
    return (localStorageAvailable = true);
  } catch {
    return (localStorageAvailable = false);
  }
}

/**
 * 从 localStorage 读取缓存
 */
function getLocalCache(
  localeKey: string,
  storageKey: string = DEFAULT_STORAGE_KEY,
): CacheValue | undefined {
  if (!isLocalStorageAvailable()) return undefined;

  const raw = localStorage && localStorage.getItem(storageKey);
  if (!raw) return undefined;

  try {
    const parsed = JSON.parse(raw);
    if (parsed.lang !== localeKey) {
      localStorage && localStorage.removeItem(storageKey);
      return undefined;
    }
    return {
      content: parsed.content,
      version: parsed.version,
      timestamp: parsed.timestamp,
    };
  } catch (err) {
    console.error("Parse localStorage cache failed:", err);
    localStorage && localStorage.removeItem(storageKey);
    return undefined;
  }
}

/**
 * 写入缓存到 localStorage
 */
function setLocalCache(
  localeKey: string,
  value: CacheValue,
  storageKey: string = DEFAULT_STORAGE_KEY,
): void {
  if (!isLocalStorageAvailable()) return;

  try {
    localStorage && localStorage.setItem(
      storageKey,
      JSON.stringify({
        lang: localeKey,
        content: value.content,
        version: value.version,
        timestamp: value.timestamp,
      }),
    );
  } catch (err) {
    console.error("Set localStorage cache failed:", err);
  }
}

/**
 * 清除 localStorage 缓存
 */
function clearLocalCache(storageKey: string = DEFAULT_STORAGE_KEY): void {
  if (!isLocalStorageAvailable()) return;
  localStorage && localStorage.removeItem(storageKey);
}

// -------- 统一 API --------

/**
 * 读取缓存
 * @param localeKey 语言键
 * @param cacheType 缓存类型
 * @param config 缓存配置（dbName, storeName, storageKey）
 */
export async function getCache(
  localeKey: string,
  cacheType: I18nLoaderOptions["cacheType"] = "indexedDB",
  config: CacheConfig = {},
): Promise<CacheValue | undefined> {
  const { storageKey = DEFAULT_STORAGE_KEY } = config;

  if (cacheType === "localStorage") {
    return getLocalCache(localeKey, storageKey);
  }

  // 尝试从 IndexedDB 读取
  if (isIndexedDBAvailable()) {
    try {
      const data = await getIDBCache(localeKey, config);
      if (data) {
        return {
          content:
            typeof data.content === "string"
              ? JSON.parse(data.content)
              : data.content,
          version: data.version,
          timestamp: data.timestamp,
        };
      }
    } catch (err) {
      console.error("getIDBCache failed:", err);
    }
  }

  // 回退到 localStorage
  return getLocalCache(localeKey, storageKey);
}

/**
 * 设置缓存
 * @param localeKey 语言键
 * @param content 缓存内容
 * @param version 版本号
 * @param cacheType 缓存类型
 * @param config 缓存配置（dbName, storeName, storageKey）
 */
export async function setCache(
  localeKey: string,
  content: CacheValue["content"],
  version: CacheValue["version"],
  cacheType: I18nLoaderOptions["cacheType"] = "indexedDB",
  config: CacheConfig = {},
): Promise<void> {
  const value: CacheValue = {
    content,
    version,
    timestamp: Date.now(),
  };

  const { storageKey = DEFAULT_STORAGE_KEY } = config;

  if (cacheType === "localStorage") {
    setLocalCache(localeKey, value, storageKey);
    return;
  }

  // 尝试写入 IndexedDB
  if (isIndexedDBAvailable()) {
    try {
      const normalizedValue: CacheValue = {
        timestamp: value.timestamp,
        version: value.version,
        content: JSON.stringify(value.content),
      };
      await setIDBCache(localeKey, normalizedValue, config);
      return;
    } catch (err) {
      console.error("setIDBCache failed:", err);
    }
  }

  // 回退到 localStorage
  setLocalCache(localeKey, value, storageKey);
}

/**
 * 清空缓存
 * @param options 清空选项
 */
export async function clearCache(
  options: {
    cacheType?: I18nLoaderOptions["cacheType"];
    dbName?: string;
    storeName?: string;
    storageKey?: string;
  } = {},
): Promise<void> {
  const {
    cacheType = "indexedDB",
    dbName = DEFAULT_DB_NAME,
    storeName = DEFAULT_STORE_NAME,
    storageKey = DEFAULT_STORAGE_KEY,
  } = options;

  if (cacheType === "localStorage") {
    clearLocalCache(storageKey);
    return;
  }

  // 清空 IndexedDB
  if (isIndexedDBAvailable()) {
    try {
      const db = await getDB(dbName, storeName);
      const tx = db.transaction(storeName, "readwrite");
      await tx.objectStore(storeName).clear();
      await tx.done;
    } catch (err) {
      console.error("Clear IndexedDB failed:", err);
    }
  }

  // 同时清空 localStorage 作为备份
  clearLocalCache(storageKey);
}

/**
 * 关闭指定的数据库连接
 * @param dbName 数据库名称
 */
export function closeDB(dbName: string = DEFAULT_DB_NAME): void {
  const db = dbInstanceMap.get(dbName);
  if (db) {
    db.close();
    dbInstanceMap.delete(dbName);
  }
}

/**
 * 关闭所有数据库连接
 */
export function closeAllDB(): void {
  dbInstanceMap.forEach((db) => db.close());
  dbInstanceMap.clear();
}
