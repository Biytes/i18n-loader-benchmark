import { describe, expect, it, vi } from 'vitest';
import { switchLocaleWhenReady } from '../src/i18nLoader';
import { createLocalePackCache, createThirdLocaleLoader } from '../src/thirdLocale';

/**
 * 这两个零件是「宿主自己编排、包只守一段」的形态：
 * switchLocaleWhenReady 只守 TASK-101 防闪回时序，预拉桶/持久化/业务分支全在宿主。
 */
describe('switchLocaleWhenReady（防闪回时序）', () => {
  it('词条首次就位立即切 locale，不等加载链结束', async () => {
    const setLocale = vi.fn();
    let localeAtFirstMerge: number | undefined;
    let releaseNetwork: () => void = () => {};

    const p = switchLocaleWhenReady({
      load: async (onFirstMerge) => {
        onFirstMerge(); // 缓存/本地 chunk 就位
        localeAtFirstMerge = setLocale.mock.calls.length;
        await new Promise<void>((r) => { releaseNetwork = r; }); // 网络增量还在路上
      },
      setLocale,
    });

    await Promise.resolve();
    expect(localeAtFirstMerge).toBe(1); // 就位那一刻已切，没等网络
    releaseNetwork();
    await p;
    expect(setLocale).toHaveBeenCalledTimes(1); // 不重复切
  });

  it('全程零 merge 时 settle 后兜底切（让 fallbackLocale 渲染，不卡旧语言）', async () => {
    const setLocale = vi.fn();
    await switchLocaleWhenReady({
      load: async () => { /* 缓存/chunk/网络全失败，onFirstMerge 从未被调 */ },
      setLocale,
    });
    expect(setLocale).toHaveBeenCalledTimes(1);
  });

  it('load 抛错时向上传播（宿主自己决定 catch 与否）', async () => {
    const setLocale = vi.fn();
    await expect(
      switchLocaleWhenReady({ load: async () => { throw new Error('down'); }, setLocale })
    ).rejects.toThrow('down');
    expect(setLocale).not.toHaveBeenCalled();
  });
});

describe('createThirdLocaleLoader（策略可换的零件）', () => {
  it('同语言只成功加载一次；并发共享在途；不同语言互不阻塞（修旧版全局布尔丢请求）', async () => {
    const la = vi.fn(async () => ({ default: { a: 1 } }));
    const lb = vi.fn(async () => ({ default: { b: 2 } }));
    const merged: string[] = [];
    const load = createThirdLocaleLoader({
      loaders: { en: [la], zh: [lb] },
      merge: (lang) => merged.push(lang),
    });
    await Promise.all([load('en'), load('zh'), load('en')]);
    await load('en');
    expect(la).toHaveBeenCalledTimes(1);
    expect(lb).toHaveBeenCalledTimes(1); // 旧版全局布尔会把 zh 这次丢掉
    expect(merged.sort()).toEqual(['en', 'zh']);
  });

  it('onError 由宿主定策略（web-portal 抛 / partner-portal warn），失败允许重试', async () => {
    let fail = true;
    const loader = vi.fn(async () => {
      if (fail) throw new Error('boom');
      return { default: { ok: 1 } };
    });
    const onError = vi.fn();
    const load = createThirdLocaleLoader({ loaders: { en: [loader] }, merge: () => {}, onError });
    await load('en');
    expect(onError).toHaveBeenCalledTimes(1);
    fail = false;
    await load('en'); // 失败未入 done，可重试
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('未知语言 / 空语言直接 resolve', async () => {
    const load = createThirdLocaleLoader({ loaders: {}, merge: () => {} });
    await expect(load('xx')).resolves.toBeUndefined();
    await expect(load('')).resolves.toBeUndefined();
  });
});

describe('createLocalePackCache（泛型单缓存 + 并发去重）', () => {
  it('命中返回同一对象，并发调用只触发一次 loader，支持 default 解包与裸对象', async () => {
    const zhPack = { name: 'zh-cn' };
    const jaPack = { name: 'ja' };
    const loadZh = vi.fn(async () => ({ default: zhPack }));
    const loadJa = vi.fn(async () => jaPack);

    const cache = createLocalePackCache<{ name: string }>({ zh_CN: loadZh, ja: loadJa });
    expect(cache.getCached('zh_CN')).toBeUndefined();

    const [p1, p2, p3] = await Promise.all([
      cache.preload('zh_CN'),
      cache.preload('zh_CN'),
      cache.preload('ja'),
    ]);
    expect(p1).toBe(zhPack);
    expect(p2).toBe(zhPack);
    expect(p3).toBe(jaPack);
    expect(cache.getCached('zh_CN')).toBe(zhPack);
    expect(loadZh).toHaveBeenCalledTimes(1);
    expect(loadJa).toHaveBeenCalledTimes(1);
  });

  it('失败 fail-open 返回 undefined 且不污染缓存，下次可重试', async () => {
    let shouldFail = true;
    const okPack = { name: 'ar' };
    const loader = vi.fn(async () => {
      if (shouldFail) throw new Error('chunk error');
      return { default: okPack };
    });
    const onError = vi.fn();
    const cache = createLocalePackCache<{ name: string }>({ ar: loader }, onError);

    expect(await cache.preload('ar')).toBeUndefined();
    expect(cache.getCached('ar')).toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(1);

    shouldFail = false;
    expect(await cache.preload('ar')).toBe(okPack);
    expect(cache.getCached('ar')).toBe(okPack);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('preload 同步触发底层 loader（不额外延迟微任务），且同步抛错后允许重试不锁死 inFlight', async () => {
    let resolvePack!: (v: { default: { name: string } }) => void;
    const loader = vi.fn(() => new Promise<{ default: { name: string } }>((r) => { resolvePack = r; }));
    let shouldThrowSync = true;
    const syncThrowLoader = vi.fn(() => {
      if (shouldThrowSync) throw new Error('sync boom');
      return Promise.resolve({ default: { name: 'recovered' } });
    });
    const cache = createLocalePackCache<{ name: string }>({ zh_CN: loader, bad: syncThrowLoader });

    const p1 = cache.preload('zh_CN');
    const p2 = cache.preload('zh_CN');
    // loader 必须已同步执行，resolvePack 立即就绪
    expect(loader).toHaveBeenCalledTimes(1);
    resolvePack({ default: { name: 'zh-cn' } });
    expect(await Promise.all([p1, p2])).toEqual([{ name: 'zh-cn' }, { name: 'zh-cn' }]);

    // 同步抛错：首调 fail-open 返回 undefined，且不把死 Promise 锁进 inFlight，二次调用可成功重试
    expect(await cache.preload('bad')).toBeUndefined();
    shouldThrowSync = false;
    expect(await cache.preload('bad')).toEqual({ name: 'recovered' });
    expect(syncThrowLoader).toHaveBeenCalledTimes(2);
    expect(cache.getCached('bad')).toEqual({ name: 'recovered' });
  });
});
