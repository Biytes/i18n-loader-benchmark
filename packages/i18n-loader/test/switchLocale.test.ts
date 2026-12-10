import { describe, expect, it, vi } from 'vitest';
import { switchLocaleWhenReady } from '../src/i18nLoader';
import { createThirdLocaleLoader } from '../src/thirdLocale';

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
