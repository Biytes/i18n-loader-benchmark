import { describe, expect, it, vi } from 'vitest';

/**
 * downloadI18n 报错时 HTTP 仍是 200，错误只在 body 的 code 里。
 * 旧网关正常报错 code=1，但网关层报错不走这个约定：hgw 域名下 /app-api 回 code=404、
 * /hgw 新网关回 code=500。只判 code===1 时这类报错体会被当成词条写进缓存，
 * 下次打开命中这份假缓存、跳过 core 兜底 → common.* 整段缺失回退英文。
 */
const post = vi.fn();
vi.mock('axios', () => ({
  default: {
    post: (...args: any[]) => post(...args),
    CancelToken: { source: () => ({ token: {}, cancel: () => {} }) },
    isCancel: () => false,
  },
}));

import { requestI18nMessage } from '../src/i18nApi';

const call = () =>
  requestI18nMessage({ project: 'p', language: 'zh-CN', brand: 'b', requestRetries: 1, requestBaseUrl: 'http://x' } as any);

describe('requestI18nMessage · 报错信封不当词条', () => {
  it('新网关 code=500 报错 → 抛错', async () => {
    post.mockResolvedValueOnce({ data: { code: 500, msg: '签名错误', data: null }, headers: {} });
    await expect(call()).rejects.toMatchObject({ type: 'InterfaceError', code: 500 });
  });

  it('旧网关 code=1 报错 → 照旧抛错', async () => {
    post.mockResolvedValueOnce({ data: { code: 1, msg: 'err' }, headers: {} });
    await expect(call()).rejects.toMatchObject({ type: 'InterfaceError', code: 1 });
  });

  it('正常扁平词条 → 原样返回', async () => {
    post.mockResolvedValueOnce({ data: { 'common.ok': '确定' }, headers: { latestversion: '42' } });
    await expect(call()).resolves.toEqual({ content: { 'common.ok': '确定' }, version: '42' });
  });
});
