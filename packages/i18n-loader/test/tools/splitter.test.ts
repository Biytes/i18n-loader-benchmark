import { describe, expect, it } from 'vitest';
import { splitLocale, SplitIntegrityError, buildOwnerIndex, makeBucketOf, maxPrefixSegments } from '../../src/tools/splitter';
import type { ModulesMap } from '../../src/tools/splitter';

const map: ModulesMap = {
  coreModule: 'core',
  emitLocales: ['en'],
  crossModuleKeys: ['payment.shared.confirm'],
  modules: {
    wallet: { prefixes: ['wallet', 'card'], routes: '^/wallet' },
    walletEarn: { prefixes: ['wallet.earn'], routes: '^/wallet/earn' },
    payment: { prefixes: ['deposit', 'withdraw'], routes: '^/(deposit|withdraw)' },
    copyTrading: { prefixes: ['copy Trading'], routes: '^/copyTrading' },
  },
};

const full: Record<string, string> = {
  'wallet.home.title': 'Wallet',
  'card.list.empty': 'No cards',
  'deposit.confirm.button': 'Confirm',
  'withdraw.confirm.button': 'Confirm',
  'payment.shared.confirm': 'Shared confirm', // crossModuleKeys -> core
  'unclaimed.mystery.key': 'Mystery', // 未声明前缀 -> core
  'wallet.earn.apy.label': 'APY', // 二级前缀 -> walletEarn（不是 wallet）
  'walletEarnish.fake.key': 'Trap', // 段边界陷阱：不该被 wallet.earn 或 wallet 命中
  'copy Trading.title': 'Copy Trading', // 带空格的脏前缀
};

describe('splitLocale', () => {
  it('按前缀把 key 分进对应模块，未声明/跨模块的落 core', () => {
    const { buckets } = splitLocale(full, map);
    expect(Object.keys(buckets.wallet)).toEqual(['card.list.empty', 'wallet.home.title']);
    expect(Object.keys(buckets.payment)).toEqual(['deposit.confirm.button', 'withdraw.confirm.button']);
    expect(Object.keys(buckets.core)).toEqual([
      'payment.shared.confirm',
      'unclaimed.mystery.key',
      'walletEarnish.fake.key',
    ]);
  });

  it('切分后所有桶的 key 并集覆盖全量 key（铁律：不丢 key）', () => {
    const { buckets } = splitLocale(full, map);
    const union = new Set(Object.values(buckets).flatMap((b) => Object.keys(b)));
    expect(union).toEqual(new Set(Object.keys(full)));
  });

  it('每个桶内 key 按字典序排序', () => {
    const { buckets } = splitLocale(full, map);
    expect(Object.keys(buckets.wallet)).toEqual([...Object.keys(buckets.wallet)].sort());
  });

  it('owner 索引可复用给 analyzer 等其他模块', () => {
    const owner = buildOwnerIndex(map);
    expect(owner.get('wallet')).toBe('wallet');
    expect(owner.get('deposit')).toBe('payment');
    expect(owner.get('unclaimed')).toBeUndefined();
  });

  it('makeBucketOf 对跨模块 key 优先回落 core', () => {
    const owner = buildOwnerIndex(map);
    const bucketOf = makeBucketOf(map, owner);
    expect(bucketOf('payment.shared.confirm')).toBe('core');
  });
});

describe('最长前缀匹配', () => {
  const bucketOf = makeBucketOf(map, buildOwnerIndex(map));

  it('二级前缀击败一级前缀 —— walletEarn 从 wallet 手里抢走 wallet.earn.*', () => {
    // 改成最长前缀之前这里返回 'wallet'，walletEarn 是个永远的空桶
    expect(bucketOf('wallet.earn.apy.label')).toBe('walletEarn');
  });

  it('一级前缀仍然兜住未被二级认领的子树', () => {
    expect(bucketOf('wallet.home.title')).toBe('wallet');
    expect(bucketOf('wallet.other.deep.key')).toBe('wallet');
  });

  it('按段边界匹配，不是字符串前缀匹配', () => {
    // 若有人把实现改成 key.startsWith(prefix)，下面两条会串桶
    expect(bucketOf('walletEarnish.fake.key')).toBe('core');
    expect(bucketOf('cardholder.name')).toBe('core');
  });

  it('容忍平台后台的脏前缀（带空格）', () => {
    // web-portal 真实存在 "copy Trading" 这种前缀。永远不要对 prefix 做 trim/sanitize
    expect(bucketOf('copy Trading.title')).toBe('copyTrading');
  });

  it('无点的整 key 也能命中同名前缀', () => {
    const m: ModulesMap = { coreModule: 'core', emitLocales: ['en'], modules: { vip: { prefixes: ['vip'] } } };
    expect(makeBucketOf(m, buildOwnerIndex(m))('vip')).toBe('vip');
  });
});

describe('maxPrefixSegments', () => {
  it('取所有前缀里最深的段数', () => {
    expect(maxPrefixSegments(buildOwnerIndex(map))).toBe(2);
  });

  it('空表兜底为 1，不能是 -Infinity', () => {
    // Math.max(...[]) === -Infinity，会让 makeBucketOf 的循环一次都不进
    expect(maxPrefixSegments(new Map())).toBe(1);
  });
});

describe('splitLocale 断言兜底', () => {
  it('modules 为空时，未声明前缀的 key 全部兜底落 core，不丢 key', () => {
    // bucketOf 恒有 `?? map.coreModule` 兜底，正常调用路径下 splitLocale 结构性不可能丢 key，
    // 这条断言是防未来重构改坏 bucketOf 兜底逻辑的回归测试
    const emptyMap: ModulesMap = { coreModule: 'core', emitLocales: ['en'], modules: {} };
    const { buckets } = splitLocale(full, emptyMap);
    expect(Object.keys(buckets)).toEqual(['core']);
    expect(new Set(Object.keys(buckets.core))).toEqual(new Set(Object.keys(full)));
  });

  it('SplitIntegrityError 携带丢失的 key 列表，message 可读', () => {
    const err = new SplitIntegrityError(['fake.lost.key']);
    expect(err).toBeInstanceOf(Error);
    expect(err.lostKeys).toEqual(['fake.lost.key']);
    expect(err.message).toContain('fake.lost.key');
  });
});

describe('分组回退（③）', () => {
  const gmap: ModulesMap = {
    coreModule: 'core',
    emitLocales: ['en'],
    modules: {
      // 前缀与分组同时声明：前缀管细分，分组兜底
      worldCup: { prefixes: ['worldCupUnited'], routes: '^/worldCup' },
      promotion: { groups: ['promotion'], routes: '^/promotion' },
      transfer: { groups: ['transfer'] },
    },
  };
  const gfull = {
    'worldCupUnited.banner.title': 'World Cup',   // 前缀命中 → worldCup
    'campNext.step.one': 'Next',                  // 无前缀，分组 promotion → promotion
    'transferFunds.confirm': 'Confirm',           // 无前缀，分组 transfer → transfer
    'orphan.key.here': 'Orphan',                  // 既无前缀也无分组 → core
  };
  // worldCupUnited 在平台上被归到 promotion 组，但前端要它单独成桶
  const keyGroups = {
    'worldCupUnited.banner.title': 'promotion',
    'campNext.step.one': 'promotion',
    'transferFunds.confirm': 'transfer',
  };

  it('前缀命中时忽略平台分组 —— ② 压过 ③', () => {
    const bucketOf = makeBucketOf(gmap, buildOwnerIndex(gmap), keyGroups);
    expect(bucketOf('worldCupUnited.banner.title')).toBe('worldCup');
  });

  it('未被前缀认领的 key 按平台分组归位，不再直接掉进 core', () => {
    const bucketOf = makeBucketOf(gmap, buildOwnerIndex(gmap), keyGroups);
    expect(bucketOf('campNext.step.one')).toBe('promotion');
    expect(bucketOf('transferFunds.confirm')).toBe('transfer');
  });

  it('前缀和分组都没有才落 core', () => {
    const bucketOf = makeBucketOf(gmap, buildOwnerIndex(gmap), keyGroups);
    expect(bucketOf('orphan.key.here')).toBe('core');
  });

  it('不传 keyGroups 时行为与纯前缀模式完全一致（向后兼容）', () => {
    const withGroups = splitLocale(gfull, gmap, { keyGroups });
    const without = splitLocale(gfull, gmap);
    expect(Object.keys(without.buckets.core).sort()).toEqual([
      'campNext.step.one', 'orphan.key.here', 'transferFunds.confirm',
    ]);
    expect(Object.keys(withGroups.buckets.core)).toEqual(['orphan.key.here']);
  });

  it('crossModuleKeys 仍然压过一切（①）', () => {
    const m: ModulesMap = { ...gmap, crossModuleKeys: ['worldCupUnited.banner.title'] };
    const bucketOf = makeBucketOf(m, buildOwnerIndex(m), keyGroups);
    expect(bucketOf('worldCupUnited.banner.title')).toBe('core');
  });
});
