import { describe, expect, it, beforeEach, vi } from 'vitest';

// 极简 document 替身：i18nLoader 默认会注册 visibilitychange
(globalThis as any).document = {
  visibilityState: 'visible',
  addEventListener: () => {},
};

import { createModuleLoader } from '../src/moduleLoader';
import { resetVisibilityChangeState } from '../src/i18nUtils';
import type { ModulesMap } from '../src/tools/splitter';

const map: ModulesMap = {
  coreModule: 'core',
  emitLocales: ['en'],
  modules: {
    wallet: { prefixes: ['wallet'], routes: '^/wallet(?!/earn)' },
    walletEarn: { prefixes: ['wallet.earn'], routes: '^/wallet/earn' },
    kyc: { prefixes: ['kyc'], routes: '^/kyc' },
    noRoute: { prefixes: ['nr'] },
    badRoute: { prefixes: ['br'], routes: '^/(unclosed' },
  },
};

/** 每次返回一条词条，延迟制造并发窗口 */
const mkRequest = (delayMs = 5) =>
  vi.fn(async () => {
    await new Promise((r) => setTimeout(r, delayMs));
    return { content: { 'a.b': '1' }, version: 1 };
  });

const mk = (request: any, over: Record<string, any> = {}) =>
  createModuleLoader({
    map,
    locale: () => 'en',
    loaderOptions: {
      project: 'p',
      brand: 'b',
      cacheType: 'localStorage',
      openVisibilityChange: false,
      mergeLocale: () => {},
      fallbackLocales: {},
      request,
    } as any,
    ...over,
  });

beforeEach(() => resetVisibilityChangeState());

describe('ensure', () => {
  it('幂等：同一模块拉过一次就不再发请求', async () => {
    const request = mkRequest();
    const l = mk(request);
    await l.ensure(['wallet']);
    await l.ensure(['wallet']);
    await l.ensure(['wallet']);
    expect(request).toHaveBeenCalledTimes(1);
    expect(l.loaded()).toEqual(['en::wallet']);
  });

  it('不同模块各拉各的 —— cacheKey 不同，不会被 in-flight 误合并', async () => {
    const request = mkRequest();
    await mk(request).ensure(['wallet', 'kyc']);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('入参去重', async () => {
    const request = mkRequest();
    await mk(request).ensure(['wallet', 'wallet', 'wallet']);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('空包不入 memo —— 一次网络抖动不能让模块永久失联', async () => {
    // i18nLoader 彻底失败时不 reject，而是 resolve 空包。若把空包当成功记进 memo，
    // 这个模块就再也不会重试了（host-app loader.ts:21 的老毛病）
    const empty = vi.fn(async () => ({ content: {}, version: -1 }));
    const l = mk(empty);
    await l.ensure(['wallet']);
    expect(l.loaded()).toEqual([]);
    await l.ensure(['wallet']);
    expect(empty).toHaveBeenCalledTimes(2); // 确实重试了
  });
});

describe('成对加载', () => {
  it('设了 fallbackLocale，目标语言与兜底语言各拉一份', async () => {
    const request = mkRequest();
    const l = mk(request, { locale: () => 'kk', fallbackLocale: 'en' });
    await l.ensure(['wallet']);
    expect(request).toHaveBeenCalledTimes(2);
    expect(l.loaded().sort()).toEqual(['en::wallet', 'kk::wallet']);
  });

  it('目标语言就是兜底语言时不重复拉', async () => {
    const request = mkRequest();
    const l = mk(request, { locale: () => 'en', fallbackLocale: 'en' });
    await l.ensure(['wallet']);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('兜底那份挂了不阻塞主语言', async () => {
    let n = 0;
    const flaky = vi.fn(async () => {
      // 第二次调用（兜底 en）抛错
      if (++n === 2) throw new Error('fallback down');
      return { content: { 'a.b': '1' }, version: 1 };
    });
    const l = mk(flaky, { locale: () => 'kk', fallbackLocale: 'en' });
    await expect(l.ensure(['wallet'])).resolves.toBeUndefined();
    expect(l.loaded()).toContain('kk::wallet');
  });
});

describe('resolveByPath', () => {
  const l = mk(mkRequest());

  it('永远带上 coreModule', () => {
    expect(l.resolveByPath('/nothing')).toEqual(['core']);
  });

  it('负向断言让子路由不误命中父模块', () => {
    expect(l.resolveByPath('/wallet/earn')).toEqual(['core', 'walletEarn']);
    expect(l.resolveByPath('/wallet')).toEqual(['core', 'wallet']);
  });

  it('没有 routes 的模块不会被路径拉起，只能手动 ensure', () => {
    expect(l.resolveByPath('/nr')).toEqual(['core']);
  });

  it('非法 routes 正则被静默跳过，不让整个 loader 崩掉', () => {
    // 报这个错是构建期 lintModulesMap 的职责，运行时崩掉只会更糟
    expect(() => l.resolveByPath('/br')).not.toThrow();
  });

  it('是纯函数，不触发任何加载', () => {
    const request = mkRequest();
    mk(request).resolveByPath('/wallet');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('reset', () => {
  it('清空 memo 后会重新拉', async () => {
    const request = mkRequest();
    const l = mk(request);
    await l.ensure(['wallet']);
    l.reset();
    await l.ensure(['wallet']);
    expect(request).toHaveBeenCalledTimes(2);
  });
});
