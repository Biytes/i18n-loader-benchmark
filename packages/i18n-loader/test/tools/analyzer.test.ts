import { describe, expect, it } from 'vitest';
import { splitLocale } from '../../src/tools/splitter';
import {
  compareBaselines,
  simulateRouteFirstLoad,
  computeRoiLadder,
  topUnclaimedPrefixes,
} from '../../src/tools/analyzer';
import type { ModulesMap } from '../../src/tools/splitter';

const map: ModulesMap = {
  coreModule: 'core',
  emitLocales: ['en'],
  modules: {
    wallet: { prefixes: ['wallet'], routes: '^/wallet' },
    payment: { prefixes: ['deposit'], routes: '^/deposit' },
  },
};

const full: Record<string, string> = {
  'wallet.home.title': 'Wallet home title text',
  'wallet.home.sub': 'Wallet home subtitle',
  'deposit.confirm.button': 'Confirm deposit',
  'unclaimed.a.key': 'Unclaimed A',
  'unclaimed.b.key': 'Unclaimed B',
  'core.header.logo': 'Core header logo alt',
};

// 用字符串长度当"体积"，比真实 gzip 更稳定可断言，只验证相对大小关系
const sizeOf = (obj: Record<string, string>) => JSON.stringify(obj).length;

describe('compareBaselines', () => {
  it('今天 >= 只排序 >= 排序+模块化（体积单调不增）', () => {
    const r = compareBaselines(full, map, sizeOf);
    expect(r.todayGzKB).toBeGreaterThanOrEqual(r.sortedOnlyGzKB);
    expect(r.sortedOnlyGzKB).toBeGreaterThanOrEqual(r.sortedAndModularGzKB);
  });

  it('排序+模块化贡献比例之和不超过 1', () => {
    const r = compareBaselines(full, map, sizeOf);
    expect(r.sortContributionRatio + r.modularContributionRatio).toBeLessThanOrEqual(1.0001);
  });
});

describe('simulateRouteFirstLoad', () => {
  it('/wallet 路由只加载 core+wallet，不含 payment 的 key', () => {
    const splitResult = splitLocale(full, map);
    const result = simulateRouteFirstLoad(splitResult, '/wallet', ['wallet'], map, sizeOf);
    expect(result.modules).toEqual(['core', 'wallet']);
  });
});

describe('computeRoiLadder', () => {
  it('每一步累计切出体积单调递减，且模块列表累计增长', () => {
    const splitResult = splitLocale(full, map);
    const steps = computeRoiLadder(full, splitResult, map, sizeOf);
    expect(steps.length).toBe(2); // wallet + payment 两个非 core 模块
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i].remainingGzKB).toBeLessThanOrEqual(steps[i - 1].remainingGzKB);
      expect(steps[i].cumulativeModules.length).toBeGreaterThan(steps[i - 1].cumulativeModules.length);
    }
  });
});

describe('topUnclaimedPrefixes', () => {
  it('统计未被任何模块认领、落进 core 的前缀', () => {
    const stats = topUnclaimedPrefixes(full, map, 15);
    const prefixes = stats.map((s) => s.prefix);
    expect(prefixes).toContain('unclaimed');
    expect(prefixes).not.toContain('wallet');
    expect(prefixes).not.toContain('deposit');
  });
});
