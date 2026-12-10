import type { createSyncCache } from "./syncCache";

export interface LoaderResult {
  version: number;
  messages: Record<string, string>;
}

export interface LocaleSessionOptions {
  getLocale: () => string;
  setLocale: (lang: string) => void;
  persistLocale?: (lang: string) => void;
  mergeLocale: (lang: string, messages: Record<string, string>) => void;
  getLocaleMessages: (lang: string) => Record<string, string> | undefined;
  onBeforeSwitch?: (lang: string) => Promise<void>;
  loader: (lang: string) => Promise<LoaderResult>;
  cache?: ReturnType<typeof createSyncCache>;
  skipWaitLocales?: string[];
}

export function createLocaleSession(opts: LocaleSessionOptions) {
  const skipWait = new Set(opts.skipWaitLocales ?? ["en_US"]);
  const loaded = new Map<string, Promise<LoaderResult>>();
  let temporaryMode = false;

  opts.cache?.bindLocaleGetter(() => opts.getLocale());

  function load(lang: string): Promise<LoaderResult> {
    const cached = loaded.get(lang);
    if (cached) return cached;
    const req = opts.loader(lang).then((res) => {
      opts.mergeLocale(lang, res.messages);
      if (res.version <= 0) {
        loaded.delete(lang);
      }
      return res;
    }).catch((err) => {
      loaded.delete(lang);
      throw err;
    });
    loaded.set(lang, req);
    return req;
  }

  async function waitFirstReady(lang: string, timeoutMs = 800): Promise<boolean> {
    if (!lang || skipWait.has(lang)) return true;
    try {
      await Promise.race([
        load(lang),
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
      return true;
    } catch {
      return false;
    }
  }

  async function switchLocale(
    targetLang: string,
    options: { persist?: boolean; syncGlobalLocale?: boolean } = {}
  ): Promise<void> {
    const persist = options.persist ?? true;
    const syncGlobal = options.syncGlobalLocale ?? true;

    if (opts.getLocale() === targetLang && loaded.has(targetLang)) {
      if (persist && temporaryMode) {
        opts.persistLocale?.(targetLang);
        temporaryMode = false;
      }
      await loaded.get(targetLang);
      return;
    }

    if (opts.onBeforeSwitch) {
      await opts.onBeforeSwitch(targetLang).catch(() => undefined);
    }

    if (persist) {
      opts.persistLocale?.(targetLang);
      temporaryMode = false;
    } else {
      temporaryMode = true;
    }

    const res = await load(targetLang);
    if (syncGlobal) {
      opts.setLocale(targetLang);
    }
    if (persist && res.version > 0) {
      opts.cache?.write(targetLang, opts.getLocaleMessages(targetLang) ?? res.messages);
    }
  }

  return { load, waitFirstReady, switchLocale };
}
