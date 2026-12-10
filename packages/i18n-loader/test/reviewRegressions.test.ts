/**
 * TASK-101 独立复核（Gemini）提出问题的回归用例。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalBucketRuntime } from '../src/localBucketRuntime';
import { createLocaleSession } from '../src/localeSession';
import { i18nLoader } from '../src/i18nLoader';
import { resetVisibilityChangeState } from '../src/i18nUtils';
import type { I18nLoaderOptions } from '../types';

type Tables = Record<string, Record<string, unknown>>;

function harness(opts: {
  loaderDelayMs: number;
  onBeforeSwitchMs?: number;
  persistLocale?: (l: string) => void;
}) {
  let locale = 'en_US';
  const tables: Tables = { en_US: { 'common.ok': 'OK' } };
  const persisted: string[] = [];
  const session = createLocaleSession({
    getLocale: () => locale,
    setLocale: (l) => {
      locale = l;
    },
    getLocaleMessages: (l) => tables[l],
    mergeLocale: (l, d) => {
      tables[l] = { ...(tables[l] ?? {}), ...d };
    },
    persistLocale: opts.persistLocale ?? ((l) => persisted.push(l)),
    onBeforeSwitch:
      opts.onBeforeSwitchMs === undefined ? undefined : () => new Promise((r) => setTimeout(r, opts.onBeforeSwitchMs)),
    buildLoaderOptions: (localeKey) => ({ language: localeKey, project: 'p', brand: 'b', fallbackLocales: {} }),
    loader: (o: I18nLoaderOptions) =>
      new Promise((resolve) => {
        setTimeout(() => {
          const data = { 'common.ok': `${o.language}-ok` };
          o.mergeLocale?.(o.language, data);
          resolve({ language: o.language, version: 1, data });
        }, opts.loaderDelayMs);
      }),
  });
  return { session, tables, persisted, getLocale: () => locale };
}

describe('localeSession：复核回归', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('切换在途时守卫 prepareForLocale 同目标：首包晚于守卫超时，切换仍要完成（不被序号作废）', async () => {
    const h = harness({ loaderDelayMs: 950, onBeforeSwitchMs: 30 });
    const sw = h.session.switchLocale('ar');
    await vi.advanceTimersByTimeAsync(5);
    const prep = h.session.prepareForLocale('ar', { timeoutMs: 800 });
    await vi.advanceTimersByTimeAsync(1200);
    await Promise.all([sw, prep]);
    expect(h.getLocale()).toBe('ar');
  });

  it('守卫同目标等待仍受超时上限约束（不会一直挂着导航）', async () => {
    const h = harness({ loaderDelayMs: 5000, onBeforeSwitchMs: 0 });
    void h.session.switchLocale('ar');
    await vi.advanceTimersByTimeAsync(1);
    let done = false;
    void h.session.prepareForLocale('ar', { timeoutMs: 800 }).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(820);
    expect(done).toBe(true);
  });

  it('用户手动 A→B→A：切回原语言仍然作废在途的 B', async () => {
    const h = harness({ loaderDelayMs: 300, onBeforeSwitchMs: 10 });
    const warm = h.session.load('en_US');
    await vi.advanceTimersByTimeAsync(400);
    await warm;
    const toAr = h.session.switchLocale('ar');
    await vi.advanceTimersByTimeAsync(50);
    const back = h.session.switchLocale('en_US');
    await vi.advanceTimersByTimeAsync(1000);
    await Promise.all([toAr, back]);
    expect(h.getLocale()).toBe('en_US');
  });

  it('守卫目标与在途切换不同时照常抢序号（以守卫为最新意图）', async () => {
    const h = harness({ loaderDelayMs: 300, onBeforeSwitchMs: 10 });
    const sw = h.session.switchLocale('ar');
    await vi.advanceTimersByTimeAsync(5);
    const prep = h.session.prepareForLocale('ja', { timeoutMs: 800 });
    await vi.advanceTimersByTimeAsync(1000);
    await Promise.all([sw, prep]);
    expect(h.getLocale()).toBe('ja');
  });

  it('persistLocale 抛错（配额写满）不中断切换', async () => {
    const h = harness({
      loaderDelayMs: 1,
      persistLocale: () => {
        throw Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' });
      },
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const p = h.session.switchLocale('zh_CN');
    await vi.advanceTimersByTimeAsync(10);
    await expect(p).resolves.toBeUndefined();
    expect(h.getLocale()).toBe('zh_CN');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('syncGlobalLocale:false 默认不写用户偏好；显式 persist:true 仍会写', async () => {
    const h = harness({ loaderDelayMs: 1 });
    const p1 = h.session.switchLocale('ja', { syncGlobalLocale: false });
    await vi.advanceTimersByTimeAsync(10);
    await p1;
    expect(h.persisted).toEqual([]);
    expect(h.getLocale()).toBe('en_US');
    const p2 = h.session.switchLocale('ko', { syncGlobalLocale: false, persist: true });
    await vi.advanceTimersByTimeAsync(10);
    await p2;
    expect(h.persisted).toEqual(['ko']);
  });
});

describe('localBucketRuntime.isPathMerged：兜底表也要齐', () => {
  const DECL = { coreModule: 'core', modules: { payment: { routes: '^/transfer' } } };
  const live = { payment: ['ibTransfer'] };
  const mk = (tables: Tables) =>
    createLocalBucketRuntime({
      files: {},
      prefixMap: { maxSeg: 1, map: {} },
      declMap: DECL,
      livePrefixes: live,
      getLocaleMessages: (l) => tables[l],
      currentLocale: () => 'zh_CN',
    });

  it('目标表有前缀但兜底 en_US 表没有：判未合并（要去拉兜底桶）', () => {
    const rt = mk({ zh_CN: { 'ibTransfer.title': '转账' }, en_US: { 'common.ok': 'OK' } });
    expect(rt.isPathMerged('/transfer', 'zh_CN')).toBe(false);
  });

  it('两张表都有前缀：判已合并', () => {
    const rt = mk({ zh_CN: { 'ibTransfer.title': '转账' }, en_US: { 'ibTransfer.title': 'Transfer' } });
    expect(rt.isPathMerged('/transfer', 'zh_CN')).toBe(true);
  });

  it('目标就是兜底语言时只查一张表', () => {
    const rt = mk({ en_US: { 'ibTransfer.title': 'Transfer' } });
    expect(rt.isPathMerged('/transfer', 'en_US')).toBe(true);
  });
});

describe('i18nLoader localStorage 缓存：按 cacheKey 拆分 key', () => {
  const store = new Map<string, string>();
  const ls = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
  beforeEach(() => {
    store.clear();
    resetVisibilityChangeState();
    vi.stubGlobal('window', { localStorage: ls, location: { origin: 'https://x.test', search: '' } });
    vi.stubGlobal('localStorage', ls);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const load = (language: string, cacheKey: string | undefined, version: number, fail = false) =>
    i18nLoader({
      language,
      cacheKey,
      project: 'p',
      brand: 'b',
      cacheType: 'localStorage',
      openVisibilityChange: false,
      fallbackLocales: { [language]: [async () => ({ 'common.ok': `${language}-build` })] },
      mergeLocale: () => {},
      request: async () => {
        if (fail) throw new Error('offline');
        return { version, content: { 'common.ok': `${language}-v${version}` } };
      },
    } as I18nLoaderOptions);

  it('两个语种各占一个 key，互不删除；断网时各自读回自己的缓存', async () => {
    await load('en', 'en_US', 2);
    await load('zh-CN', 'zh_CN', 2);
    expect([...store.keys()].sort()).toEqual(['i18n-fallback:en_US', 'i18n-fallback:zh_CN']);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const en = await load('en', 'en_US', 3, true);
    const zh = await load('zh-CN', 'zh_CN', 3, true);
    err.mockRestore();
    expect(en.data['common.ok']).toBe('en-v2');
    expect(zh.data['common.ok']).toBe('zh-CN-v2');
  });

  it('未传 cacheKey 的老接入方仍用原 key', async () => {
    await load('en', undefined, 1);
    expect([...store.keys()]).toEqual(['i18n-fallback']);
  });
});
