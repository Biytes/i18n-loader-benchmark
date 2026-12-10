import { describe, expect, it, vi } from 'vitest';
import { createLocaleSession, isLoadSucceeded } from '../src/localeSession';
import { resetVisibilityChangeState } from '../src/i18nUtils';
import { createSyncCache } from '../src/syncCache';
import type { SyncCacheStorage } from '../src/syncCache';
import type { I18nLoaderOptions } from '../types';

function createMemoryStorage(): SyncCacheStorage & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v);
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };
}

function pack(tag: string, count = 60): Record<string, string> {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => [`common.k${i}`, `${tag}-${i}`]));
}

const flush = () => new Promise((r) => setTimeout(r, 10));

function setupHarness(overrides: {
  initialLocale?: string;
  onBeforeSwitch?: (l: string) => Promise<unknown>;
  loaderImpl?: (opts: I18nLoaderOptions) => Promise<{ language: string; version: number | string; data: Record<string, string> }>;
} = {}) {
  let currentLocale = overrides.initialLocale ?? 'zh_CN';
  const tables: Record<string, Record<string, unknown>> = {};
  const persisted: string[] = [];
  const beforeLoadCalls: string[] = [];
  const registeredOpts: I18nLoaderOptions[] = [];
  const storage = createMemoryStorage();
  const syncCache = createSyncCache({ storageKey: 'SESSION_CACHE', storage });

  const loader = vi.fn(
    overrides.loaderImpl ??
      (async (opts: I18nLoaderOptions) => {
        registeredOpts.push(opts);
        const data = pack(opts.language);
        opts.mergeLocale(opts.language, data);
        return { language: opts.language, version: 1, data };
      })
  );

  const platformMap: Record<string, string> = {
    en_US: 'en',
    zh_CN: 'zh-CN',
    zh_TW: 'zh-TW',
    ja: 'ja',
  };

  const session = createLocaleSession({
    getLocale: () => currentLocale,
    setLocale: (l) => {
      currentLocale = l;
    },
    getLocaleMessages: (l) => tables[l],
    mergeLocale: (l, d) => {
      tables[l] = { ...(tables[l] ?? {}), ...d };
    },
    persistLocale: (l) => persisted.push(l),
    syncCache,
    onBeforeLoad: (l) => beforeLoadCalls.push(l),
    onBeforeSwitch: overrides.onBeforeSwitch,
    buildLoaderOptions: (localeKey) => ({
      language: platformMap[localeKey] ?? localeKey,
      cacheKey: platformMap[localeKey] ?? localeKey,
      project: 'au-prod-cp',
      brand: 'VAU',
      fallbackLocales: {},
    }),
    loader,
  });

  return {
    session,
    syncCache,
    storage,
    loader,
    tables,
    persisted,
    beforeLoadCalls,
    registeredOpts,
    getLocale: () => currentLocale,
    setLocale: (l: string) => {
      currentLocale = l;
    },
  };
}

describe('isLoadSucceeded', () => {
  it('仅有限正数 version 判定成功，undefined / NaN / <=0 / 空串均判定失败', () => {
    expect(isLoadSucceeded({ version: 1 })).toBe(true);
    expect(isLoadSucceeded({ version: '1965245496008770891' })).toBe(true);
    expect(isLoadSucceeded({ version: 0 })).toBe(false);
    expect(isLoadSucceeded({ version: -1 })).toBe(false);
    expect(isLoadSucceeded({ version: 'not-a-number' })).toBe(false);
    expect(isLoadSucceeded({ version: '' })).toBe(false);
    expect(isLoadSucceeded({ version: undefined })).toBe(false);
    expect(isLoadSucceeded(undefined)).toBe(false);
  });
});

describe('createLocaleSession', () => {
  it('会话常驻去重：成功后再次 load 复用 Promise 不重复打接口；失败或 version<=0/NaN 清理允许重试', async () => {
    let mode: 'nan' | 'neg' | 'ok' = 'nan';
    const h = setupHarness({
      loaderImpl: async (opts) => {
        const data = pack(opts.language);
        opts.mergeLocale(opts.language, data);
        if (mode === 'nan') return { language: opts.language, version: 'NaN', data };
        if (mode === 'neg') return { language: opts.language, version: -1, data };
        return { language: opts.language, version: 100, data };
      },
    });

    await h.session.load('zh_CN'); // NaN → 不常驻
    mode = 'neg';
    await h.session.load('zh_CN'); // -1 → 不常驻
    mode = 'ok';
    await h.session.load('zh_CN'); // 100 → 常驻
    await h.session.load('zh_CN'); // 命中常驻，不重复调 loader

    expect(h.loader).toHaveBeenCalledTimes(3);
  });

  it('P1：hover 预加载、visibilitychange 多槽刷新、促销 syncGlobalLocale:false 均不污染当前语言缓存', async () => {
    const h = setupHarness({ initialLocale: 'zh_CN' });
    await h.session.load('zh_CN');
    await flush();
    expect(h.syncCache.read('zh_CN')).not.toBeNull();

    // hover 预加载 zh_TW
    h.session.preload('zh_TW');
    await flush();
    expect(h.getLocale()).toBe('zh_CN');
    expect(h.syncCache.read('zh_CN')).not.toBeNull();
    expect(h.syncCache.read('zh_TW')).toBeNull();

    // 模拟 visibilitychange 依次刷已注册的 zh-CN 与 zh-TW 两个槽
    for (const o of h.registeredOpts) {
      o.mergeLocale(o.language, pack(`${o.language}-v2`));
    }
    await flush();
    expect(h.syncCache.read('zh_CN')?.['common.k0']).toBe('zh-CN-v2-0');

    // 促销页 syncGlobalLocale:false 拉 ja
    await h.session.switchLocale('ja', { syncGlobalLocale: false, persist: false });
    await flush();
    expect(h.getLocale()).toBe('zh_CN');
    expect(h.syncCache.read('zh_CN')?.['common.k0']).toBe('zh-CN-v2-0');
  });

  it('P2：prepareForLocale 等待窗口内用户手动切语言，首包到达后不改回原目标语言', async () => {
    let releaseZh: (() => void) | null = null;
    const h = setupHarness({
      initialLocale: 'ja',
      loaderImpl: (opts) => {
        if (opts.language === 'zh-CN') {
          return new Promise((resolve) => {
            releaseZh = () => {
              const data = pack('zh-CN');
              opts.mergeLocale(opts.language, data);
              resolve({ language: opts.language, version: 1, data });
            };
          });
        }
        const data = pack(opts.language);
        opts.mergeLocale(opts.language, data);
        return Promise.resolve({ language: opts.language, version: 1, data });
      },
    });

    const task = h.session.prepareForLocale('zh_CN', { timeoutMs: 800 });
    expect(releaseZh).not.toBeNull(); // 确认真的走进了挂起分支，非假绿
    h.setLocale('en_US'); // 等待窗口内用户切到 en_US
    releaseZh!();
    await task;
    expect(h.getLocale()).toBe('en_US');
  });

  it('P3：异步 onBeforeSwitch（如预拉桶耗时）下切回已预加载语种 & 切回 en_US，同步缓存不因提前 flush 丢失', async () => {
    let delayBuckets = false;
    const h = setupHarness({
      initialLocale: 'zh_CN',
      onBeforeSwitch: async () => {
        if (delayBuckets) await new Promise((r) => setTimeout(r, 15));
      },
    });

    await h.session.load('zh_CN');
    await flush();
    h.session.preload('zh_TW');
    h.session.preload('en_US');
    await flush();

    // 1) hover 后点击切到 zh_TW（onBeforeSwitch 耗时 > setTimeout(0)）
    delayBuckets = true;
    await h.session.switchLocale('zh_TW');
    await flush();
    expect(h.getLocale()).toBe('zh_TW');
    expect(h.syncCache.read('zh_TW')?.['common.k0']).toBe('zh-TW-0');

    // 2) 切回已加载过的 en_US → 清理旧缓存
    await h.session.switchLocale('en_US');
    await flush();
    expect(h.getLocale()).toBe('en_US');
    expect(h.syncCache.read('zh_TW')).toBeNull();
    expect(h.storage.store.has('SESSION_CACHE')).toBe(false);
  });

  it('P3 冷启动：bootstrap 先 mergeLocale 并 flush（此时 locale 为 en_US）后，prepareForLocale / restoreFromCache 补写缓存', async () => {
    // 路径 A：prepareForLocale
    const a = setupHarness({ initialLocale: 'en_US' });
    await a.session.load('zh_CN');
    await flush();
    expect(a.syncCache.read('zh_CN')).toBeNull();

    await a.session.prepareForLocale('zh_CN');
    await flush();
    expect(a.getLocale()).toBe('zh_CN');
    expect(a.syncCache.read('zh_CN')?.['common.k0']).toBe('zh-CN-0');

    // 路径 B：restoreFromCache 从内存对齐
    const b = setupHarness({ initialLocale: 'en_US' });
    await b.session.load('zh_CN');
    await flush();
    expect(b.syncCache.read('zh_CN')).toBeNull();

    expect(b.session.restoreFromCache('zh_CN')).toBe(true);
    await flush();
    expect(b.getLocale()).toBe('zh_CN');
    expect(b.syncCache.read('zh_CN')?.['common.k0']).toBe('zh-CN-0');
  });

  it('P4：persist:false（limitLang 临时路由）不覆写原缓存，离开回到同语言后解除临时标记', async () => {
    const h = setupHarness({ initialLocale: 'zh_CN' });
    await h.session.load('zh_CN');
    await flush();
    expect(h.syncCache.read('zh_CN')?.['common.k0']).toBe('zh-CN-0');

    // 进入 limitLang = 'ja'（persist: false）
    await h.session.switchLocale('ja', { persist: false });
    await flush();
    expect(h.getLocale()).toBe('ja');
    expect(h.syncCache.read('zh_CN')?.['common.k0']).toBe('zh-CN-0');
    expect(h.syncCache.read('ja')).toBeNull();

    // 离开 limitLang，用户主动切到 ja（persist: true，此时 locale 已是 ja 走短路分支）→ 必须立即刷新缓存，不等 visibilitychange
    await h.session.switchLocale('ja', { persist: true });
    await flush();
    expect(h.syncCache.read('ja')?.['common.k0']).toBe('ja-0');

    // 随后 visibilitychange 刷新 ja → 继续正常更新落盘
    const jaOpt = h.registeredOpts.find((o) => o.language === 'ja');
    jaOpt?.mergeLocale('ja', pack('ja-v2'));
    await flush();
    expect(h.syncCache.read('ja')?.['common.k0']).toBe('ja-v2-0');
  });

  it('快速切换竞态（A→B→A 挂在 onBeforeSwitch 与 B→C 慢网）：旧请求不得反杀最新语言与持久化', async () => {
    let releaseBeforeJa: (() => void) | null = null;
    const h = setupHarness({
      initialLocale: 'en_US',
      onBeforeSwitch: (lang) =>
        lang === 'ja'
          ? new Promise<void>((r) => { releaseBeforeJa = r; })
          : Promise.resolve(),
    });
    await h.session.load('en_US');

    // 切 ja 挂在 onBeforeSwitch，随即切回 en_US（走短路）
    const toJa = h.session.switchLocale('ja');
    await h.session.switchLocale('en_US');
    expect(h.getLocale()).toBe('en_US');
    expect(h.persisted).toEqual(['en_US']);

    releaseBeforeJa!();
    await toJa;
    expect(h.getLocale()).toBe('en_US');
    expect(h.persisted).toEqual(['en_US']);
  });

  it('prepareForLocale ABA 竞态（en_US → ja → en_US）：等待期经手动切出再切回，原目标不得回写', async () => {
    let releaseZh: (() => void) | null = null;
    const h = setupHarness({
      initialLocale: 'en_US',
      loaderImpl: (opts) => {
        if (opts.language === 'zh-CN') {
          return new Promise((resolve) => {
            releaseZh = () => {
              const data = pack('zh-CN');
              opts.mergeLocale(opts.language, data);
              resolve({ language: opts.language, version: 1, data });
            };
          });
        }
        const data = pack(opts.language);
        opts.mergeLocale(opts.language, data);
        return Promise.resolve({ language: opts.language, version: 1, data });
      },
    });
    await h.session.load('en_US');

    const prep = h.session.prepareForLocale('zh_CN', { timeoutMs: 800 });
    await h.session.switchLocale('ja');
    await h.session.switchLocale('en_US');
    expect(h.getLocale()).toBe('en_US');

    releaseZh!();
    await prep;
    expect(h.getLocale()).toBe('en_US');
  });

  it('session.load 同步抛错清理 entries，不留 promise:undefined 僵尸项且允许重试', async () => {
    let shouldThrow = true;
    const h = setupHarness({
      initialLocale: 'zh_CN',
      loaderImpl: (opts) => {
        if (shouldThrow) throw new Error('sync loader failure');
        const data = pack(opts.language);
        opts.mergeLocale(opts.language, data);
        return Promise.resolve({ language: opts.language, version: 2, data });
      },
    });

    expect(() => h.session.load('zh_CN')).toThrow('sync loader failure');
    shouldThrow = false;
    const res = await h.session.load('zh_CN');
    expect(res.version).toBe(2);
    expect(h.loader).toHaveBeenCalledTimes(2);
  });

  it('冷缓存网络失败返回 version:-1 时，降级 fallback 词条不得覆写已有好缓存', async () => {
    let failNext = false;
    const h = setupHarness({
      initialLocale: 'zh_CN',
      loaderImpl: async (opts) => {
        const data = pack(failNext ? 'degraded-fallback' : 'good-cdn');
        opts.mergeLocale(opts.language, data);
        return { language: opts.language, version: failNext ? -1 : 10, data };
      },
    });

    await h.session.load('zh_CN');
    await flush();
    expect(h.syncCache.read('zh_CN')?.['common.k0']).toBe('good-cdn-0');

    // 切到一个冷缓存失败语种 ja（version: -1）→ 不得覆写 zh_CN 旧缓存，也不落盘降级 ja
    failNext = true;
    await h.session.switchLocale('ja');
    await flush();
    expect(h.getLocale()).toBe('ja');
    expect(h.syncCache.read('ja')).toBeNull();
    expect(h.syncCache.read('zh_CN')?.['common.k0']).toBe('good-cdn-0');
  });

  it('preload 失败（version <= 0）后自动出集允许下次重试', async () => {
    let ok = false;
    const h = setupHarness({
      initialLocale: 'zh_CN',
      loaderImpl: async (opts) => {
        const data = pack(opts.language);
        opts.mergeLocale(opts.language, data);
        return { language: opts.language, version: ok ? 2 : -1, data };
      },
    });

    h.session.preload('ja');
    await flush();
    ok = true;
    h.session.preload('ja');
    await flush();
    expect(h.loader).toHaveBeenCalledTimes(2);
  });

  it('集成真实 i18nLoader：会话常驻去重不拦截 visibilitychange 后台热更新（内存与同步缓存一起刷新）', async () => {
    const listeners: Array<() => Promise<void>> = [];
    const prevDoc = (globalThis as any).document;
    (globalThis as any).document = {
      visibilityState: 'visible',
      addEventListener: (type: string, fn: () => Promise<void>) => {
        if (type === 'visibilitychange') listeners.push(fn);
      },
    };
    resetVisibilityChangeState();

    try {
      let currentLocale = 'zh_CN';
      const tables: Record<string, Record<string, unknown>> = {};
      const storage = createMemoryStorage();
      const syncCache = createSyncCache({ storageKey: 'REAL_LOADER_CACHE', storage });

      let version = 1;
      const request = vi.fn(async () => ({
        content: pack(`zh-v${version}`),
        version,
      }));

      // 不传 loader 替身，直走真实 i18nLoader
      const session = createLocaleSession({
        getLocale: () => currentLocale,
        setLocale: (l) => {
          currentLocale = l;
        },
        getLocaleMessages: (l) => tables[l],
        mergeLocale: (l, d) => {
          tables[l] = { ...(tables[l] ?? {}), ...d };
        },
        syncCache,
        buildLoaderOptions: (localeKey) => ({
          language: localeKey === 'zh_CN' ? 'zh-CN' : localeKey,
          cacheKey: localeKey === 'zh_CN' ? 'zh-CN' : localeKey,
          project: 'au-prod-cp',
          brand: 'VAU',
          cacheType: 'localStorage',
          openVisibilityChange: true,
          visibilityThrottleDelay: 1,
          fallbackLocales: {},
          request,
        }),
      });

      await session.load('zh_CN');
      await session.load('zh_CN'); // 命中会话常驻去重
      await flush();
      expect(request).toHaveBeenCalledTimes(1);
      expect(syncCache.read('zh_CN')?.['common.k0']).toBe('zh-v1-0');

      // 模拟运营改文案后用户切回标签页触发 visibilitychange
      version = 2;
      await new Promise((r) => setTimeout(r, 5));
      await Promise.all(listeners.map((fn) => fn()));
      await flush();

      expect(request).toHaveBeenCalledTimes(2);
      expect(tables.zh_CN?.['common.k0']).toBe('zh-v2-0');
      expect(syncCache.read('zh_CN')?.['common.k0']).toBe('zh-v2-0');
    } finally {
      resetVisibilityChangeState();
      (globalThis as any).document = prevDoc;
    }
  });
});
