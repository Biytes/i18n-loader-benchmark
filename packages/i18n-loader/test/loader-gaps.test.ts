import { describe, expect, it, beforeEach, vi } from 'vitest';

/**
 * 分模块加载暴露出的三个缺陷的回归测试。
 * 三条都是「不报错、只是行为错」的静默缺陷，静态检查测不出来，只能靠这里。
 */

// 极简 document 替身：只要 addEventListener + visibilityState 两样，不值得为此引 jsdom
const listeners: Array<() => Promise<void>> = [];
(globalThis as any).document = {
  visibilityState: 'visible',
  addEventListener: (type: string, fn: any) => {
    if (type === 'visibilitychange') listeners.push(fn);
  },
};

import { i18nLoader } from '../src/i18nLoader';
import { resetVisibilityChangeState } from '../src/i18nUtils';

const fireVisibilityChange = () => Promise.all(listeners.map((f) => f()));

/** 每次调用返回一份词条，延迟 10ms 制造真实的并发窗口 */
const mkRequest = (delayMs = 10) =>
  vi.fn(async () => {
    await new Promise((r) => setTimeout(r, delayMs));
    return { content: { 'a.b': '1' }, version: 1 };
  });

// cacheType 用 localStorage：node 下 window 不存在，包内探针会判定不可用并安全返回 undefined，
// 于是每次调用都走「无缓存 → 发请求」路径，正是这三条测试要观察的那条路径
const base = (over: Record<string, any> = {}) =>
  ({
    language: 'en',
    project: 'p',
    brand: 'b',
    cacheType: 'localStorage',
    openVisibilityChange: false,
    mergeLocale: () => {},
    fallbackLocales: {},
    ...over,
  }) as any;

beforeEach(() => {
  resetVisibilityChangeState();
  listeners.length = 0;
});

describe('G3 · in-flight 去重', () => {
  it('同一 cacheKey 的并发调用只发一次请求', async () => {
    const request = mkRequest();
    await Promise.all([
      i18nLoader(base({ request })),
      i18nLoader(base({ request })),
      i18nLoader(base({ request })),
    ]);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('串行调用不受去重影响 —— 前一次结算后表已清空', async () => {
    const request = mkRequest(0);
    await i18nLoader(base({ request }));
    await i18nLoader(base({ request }));
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe('G2 · cacheKey 隔离', () => {
  it('不同 cacheKey 各自成一路，不会被去重表误合并', async () => {
    const request = mkRequest();
    await Promise.all([
      i18nLoader(base({ request, cacheKey: 'en__wallet' })),
      i18nLoader(base({ request, cacheKey: 'en__kyc' })),
    ]);
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe('G6 · visibilitychange 刷新全部模块', () => {
  it('注册了 N 个模块，切回页面时 N 个都刷新（修复前只刷最后一个）', async () => {
    const request = mkRequest(0);
    await i18nLoader(base({ request, cacheKey: 'en__wallet', openVisibilityChange: true }));
    await i18nLoader(base({ request, cacheKey: 'en__kyc', openVisibilityChange: true }));
    await i18nLoader(base({ request, cacheKey: 'en__core', openVisibilityChange: true }));

    request.mockClear();
    await fireVisibilityChange();

    expect(request).toHaveBeenCalledTimes(3);
  });

  it('不传 cacheKey 的老接入方：切过多种语言后切回页面只刷最后一种（2.x 语义）', async () => {
    const request = mkRequest(0);
    await i18nLoader(base({ request, language: 'en', openVisibilityChange: true }));
    await i18nLoader(base({ request, language: 'zh-CN', openVisibilityChange: true }));
    await i18nLoader(base({ request, language: 'ja', openVisibilityChange: true }));

    request.mockClear();
    await fireVisibilityChange();

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toMatchObject({ language: 'ja' });
  });

  it('同一 cacheKey 重复注册只占一个桶，不会重复刷新', async () => {
    const request = mkRequest(0);
    await i18nLoader(base({ request, cacheKey: 'en__wallet', openVisibilityChange: true }));
    await i18nLoader(base({ request, cacheKey: 'en__wallet', openVisibilityChange: true }));

    request.mockClear();
    await fireVisibilityChange();

    expect(request).toHaveBeenCalledTimes(1);
  });

  it('一个模块刷新失败不影响其余模块', async () => {
    const ok = mkRequest(0);
    const boom = vi.fn(async () => {
      throw new Error('network down');
    });
    const onErr = vi.fn();

    await i18nLoader(base({ request: boom, cacheKey: 'en__bad', openVisibilityChange: true, onVisibilityChangeError: onErr }));
    await i18nLoader(base({ request: ok, cacheKey: 'en__good', openVisibilityChange: true }));

    ok.mockClear();
    boom.mockClear();
    await fireVisibilityChange();

    expect(boom).toHaveBeenCalledTimes(1);
    expect(ok).toHaveBeenCalledTimes(1);
  });
});

describe('onFirstMerge · 首次 merge 就位信号（原宿主 inFlightByLang 胶水，TASK-101）', () => {
  it('词条首次 merge 时触发一次，加载链结束不再触发', async () => {
    const onFirstMerge = vi.fn();
    await i18nLoader(base({ cacheKey: 'ofm-1', request: mkRequest(), onFirstMerge }));
    expect(onFirstMerge).toHaveBeenCalledTimes(1);
  });

  it('复用在途请求：未就位的新调用方排队，首次 merge 时一起触发', async () => {
    const cb1 = vi.fn();
    const cb2 = vi.fn();
    const p1 = i18nLoader(base({ cacheKey: 'ofm-2', request: mkRequest(30), onFirstMerge: cb1 }));
    const p2 = i18nLoader(base({ cacheKey: 'ofm-2', request: mkRequest(30), onFirstMerge: cb2 }));
    expect(cb2).not.toHaveBeenCalled(); // 还没 merge
    await Promise.all([p1, p2]);
    expect(cb1).toHaveBeenCalledTimes(1);
    expect(cb2).toHaveBeenCalledTimes(1);
  });

  it('复用在途请求：已就位的新调用方立即触发（不等加载链结束）', async () => {
    let firstMerged: (() => void) | null = null;
    const gate = new Promise<void>((r) => { firstMerged = r; });
    // request 分两步：先让 merge 发生（返回 content），completion 由额外延迟压住 —— 用
    // mergeLocale 触发点做闸：merge 后挂起 40ms 模拟「词条已就位、网络链未结束」窗口
    const request = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return { content: { 'a.b': '1' }, version: 1 };
    });
    const p1 = i18nLoader(base({
      cacheKey: 'ofm-3', request,
      mergeLocale: () => { firstMerged?.(); },
    }));
    await gate; // 词条已 merge；p1 的 finally 尚未必然执行完
    const lateCb = vi.fn();
    const p2 = i18nLoader(base({ cacheKey: 'ofm-3', request: mkRequest(), onFirstMerge: lateCb }));
    await Promise.all([p1, p2]);
    expect(lateCb).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1); // 仍是复用，没发第二次
  });
});

describe('groupFallbackByFile · glob 按文件名分组（封 TASK-101 文件名≠locale key 坑）', () => {
  it('按路径文件名分组（key 是文件名不是 locale key）', async () => {
    const { groupFallbackByFile } = await import('../src/i18nFallback');
    const l1 = async () => ({});
    const l2 = async () => ({});
    const out = groupFallbackByFile({ './modules/core/en.json': l1, './modules/core/zh-CN.json': l2 });
    expect(out['en']).toEqual([l1]);
    expect(out['zh-CN']).toEqual([l2]);
    expect(Object.keys(out).sort()).toEqual(['en', 'zh-CN']);
  });
});

describe('createSessionPreloader · 会话级预加载去重', () => {
  it('同 key 只触发一次；失败出集允许重试；空 key 跳过', async () => {
    const { createSessionPreloader } = await import('../src/i18nUtils');
    let fail = true;
    const load = vi.fn(async () => {
      if (fail) throw new Error('boom');
    });
    const preload = createSessionPreloader(load);
    preload(undefined); // 空值跳过
    preload('zh_CN');   // 失败 → 出集
    await new Promise((r) => setTimeout(r, 5));
    fail = false;
    preload('zh_CN');   // 重试成功 → 入集
    preload('zh_CN');   // 去重
    await new Promise((r) => setTimeout(r, 5));
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('onFirstMerge × visibilitychange（review 回归修复）', () => {
  it('tab 重获焦点重载词条不得再次触发 onFirstMerge（否则宿主切走的 locale 被翻回）', async () => {
    const onFirstMerge = vi.fn();
    await i18nLoader(base({
      cacheKey: 'ofm-vis', request: mkRequest(),
      openVisibilityChange: true, visibilityThrottleDelay: 0,
      onFirstMerge,
    }));
    expect(onFirstMerge).toHaveBeenCalledTimes(1);
    await fireVisibilityChange(); // refocus 重载
    await new Promise((r) => setTimeout(r, 30));
    expect(onFirstMerge).toHaveBeenCalledTimes(1); // 不再触发
  });
});
