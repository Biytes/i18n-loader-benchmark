export interface SyncCacheStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SyncCacheOptions {
  storageKey: string;
  maxChars?: number;
  minKeys?: number;
  storage?: SyncCacheStorage;
}

export interface SyncCachePayload {
  locale: string;
  updatedAt: number;
  messages: Record<string, string>;
}

export function createSyncCache(options: SyncCacheOptions) {
  const maxChars = options.maxChars ?? 64_000;
  const minKeys = options.minKeys ?? 20;
  const storage = options.storage ?? globalThis.localStorage;
  let localeGetter: (() => string) | null = null;

  function bindLocaleGetter(getter: () => string) {
    localeGetter = getter;
  }

  function read(expectedLocale: string): Record<string, string> | null {
    try {
      const raw = storage?.getItem(options.storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as SyncCachePayload;
      if (parsed.locale !== expectedLocale) return null;
      return parsed.messages || null;
    } catch {
      return null;
    }
  }

  function write(locale: string, messages: Record<string, string>): boolean {
    if (localeGetter && localeGetter() !== locale) return false;
    const keys = Object.keys(messages);
    if (keys.length < minKeys) return false;
    const serialized = JSON.stringify({
      locale,
      updatedAt: Date.now(),
      messages,
    } satisfies SyncCachePayload);

    if (serialized.length > maxChars) {
      return false;
    }
    try {
      storage?.setItem(options.storageKey, serialized);
      return true;
    } catch {
      return false;
    }
  }

  return { bindLocaleGetter, read, write };
}
