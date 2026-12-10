import { describe, expect, it, vi } from 'vitest';
import { createBucketResolver, createMissingHandler } from '../src/missingHandler';

const PM = { maxSeg: 2, map: { wallet: 'wallet', 'wallet.earn': 'walletEarn', kyc: 'kyc' } };

describe('createBucketResolver', () => {
  const r = createBucketResolver(PM);

  it('最长前缀：二级赢过一级', () => {
    expect(r('wallet.earn.apy.label')).toBe('walletEarn');
    expect(r('wallet.home.title')).toBe('wallet');
  });

  it('段边界：walletEarnish 不被 wallet 命中', () => {
    expect(r('walletEarnish.x')).toBeNull();
  });

  it('未认领返回 null（core 常驻，缺了是真缺翻译）', () => {
    expect(r('orphan.nobody.owns')).toBeNull();
  });

  it('兼容旧扁平形状 —— 退化为单段匹配', () => {
    const flat = createBucketResolver({ wallet: 'wallet', 'wallet.earn': 'walletEarn' } as any);
    expect(flat('wallet.home.t')).toBe('wallet');
    expect(flat('wallet.earn.apy')).toBe('wallet'); // 扁平形状下二级前缀是哑的，与旧行为一致
  });
});

describe('createMissingHandler', () => {
  const mk = (ensureImpl?: () => Promise<void>) => {
    const ensure = vi.fn(ensureImpl ?? (() => Promise.resolve()));
    const onMiss = vi.fn();
    const handler = createMissingHandler({
      resolver: createBucketResolver(PM),
      loader: { ensure, loaded: () => [] } as any,
      onMiss,
    });
    return { handler, ensure, onMiss };
  };

  it('miss 触发补桶，返回 key 本身（补载完成前渲染 key 好过空白）', () => {
    const { handler, ensure } = mk();
    expect(handler('en', 'wallet.earn.apy')).toBe('wallet.earn.apy');
    expect(ensure).toHaveBeenCalledWith(['walletEarn']);
  });

  it('同 (locale, bucket) 只补一次 —— 一屏 20 个 miss 不打 20 次 ensure', () => {
    const { handler, ensure } = mk();
    handler('en', 'wallet.earn.a');
    handler('en', 'wallet.earn.b');
    handler('en', 'wallet.earn.c');
    expect(ensure).toHaveBeenCalledTimes(1);
  });

  it('不同 locale 各补各的', () => {
    const { handler, ensure } = mk();
    handler('en', 'wallet.earn.a');
    handler('kk', 'wallet.earn.a');
    expect(ensure).toHaveBeenCalledTimes(2);
  });

  it('未认领的 key 不触发补桶，但照样上报（bucket=null）', () => {
    const { handler, ensure, onMiss } = mk();
    handler('en', 'orphan.x');
    expect(ensure).not.toHaveBeenCalled();
    expect(onMiss).toHaveBeenCalledWith('orphan.x', 'en', null);
  });

  it('每次 miss 都上报 —— 这是验证切分召回率的唯一真实数据', () => {
    const { handler, onMiss } = mk();
    handler('en', 'wallet.earn.a');
    handler('en', 'wallet.earn.b'); // 补桶被挡，但上报不能被挡
    expect(onMiss).toHaveBeenCalledTimes(2);
  });

  it('ensure 失败后放行重试 —— 一次网络抖动不能永久堵住这个桶', async () => {
    let n = 0;
    const { handler, ensure } = mk(() => (++n === 1 ? Promise.reject(new Error('net')) : Promise.resolve()));
    handler('en', 'wallet.earn.a');
    await new Promise((r) => setTimeout(r, 5)); // 等 catch 清掉 attempted
    handler('en', 'wallet.earn.b');
    expect(ensure).toHaveBeenCalledTimes(2);
  });
});
