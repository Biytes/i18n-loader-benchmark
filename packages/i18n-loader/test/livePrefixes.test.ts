import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLocalBucketRuntime } from '../src/localBucketRuntime';
import { buildLivePrefixes } from '../src/tools/manifest';
import { splitLocale } from '../src/tools/splitter';
import type { ModulesMap } from '../src/tools/splitter';
import { i18nBucketsPlugin } from '../src/vitePlugin';

const declMap: ModulesMap = {
  coreModule: 'core',
  crossModuleKeys: ['wallet.menu.entry'],
  emitLocales: ['en', 'zh-CN'],
  modules: {
    finance: {
      prefixes: ['wallet', 'cp.wallet'], // cp.wallet 预声明但现网未落地
      routes: '^/wallet',
    },
    payment: {
      prefixes: ['deposit', 'withdraw'],
      routes: '^/(deposit|withdraw)',
    },
    future: {
      prefixes: ['cp.future'], // 全模块均未落地
      routes: '^/future',
    },
  },
};

describe('buildLivePrefixes + i18nBucketsPlugin 原生输出 _livePrefixes.json', () => {
  it('只收录全语种并集里实际落地的声明前缀，排除未落地预声明前缀与 crossModuleKeys', () => {
    const en = {
      'common.ok': 'OK',
      'wallet.menu.entry': 'Wallet', // crossModuleKeys → 归 core，不计入 finance
      'wallet.balance': '100',
      'deposit.btn': 'Deposit',
    };
    const zh = {
      'common.ok': '好',
      'wallet.balance': '100',
      'withdraw.btn': '提现', // 仅 zh-CN 有 withdraw，并集应包含
    };

    const results = {
      en: splitLocale(en, declMap),
      'zh-CN': splitLocale(zh, declMap),
    };
    const live = buildLivePrefixes(results, declMap);

    expect(live).toEqual({
      finance: ['wallet'], // cp.wallet 未落地被剔除
      payment: ['deposit', 'withdraw'], // 全语种并集
      future: [],
    });
  });

  it('i18nBucketsPlugin 在切桶后自动写出 _livePrefixes.json（无需宿主额外插件）', () => {
    const root = mkdtempSync(join(tmpdir(), 'i18n-buckets-live-'));
    try {
      const langDir = join(root, 'src/lang/json');
      mkdirSync(langDir, { recursive: true });
      writeFileSync(join(root, 'modules.json'), JSON.stringify(declMap));
      writeFileSync(
        join(langDir, 'en.json'),
        JSON.stringify({ 'common.ok': 'OK', 'wallet.balance': '100', 'deposit.btn': 'Go' })
      );
      writeFileSync(
        join(langDir, 'zh-CN.json'),
        JSON.stringify({ 'common.ok': '好', 'wallet.balance': '100', 'withdraw.btn': '提现' })
      );

      const plugin = i18nBucketsPlugin({ declPath: 'modules.json', langDir: 'src/lang/json' });
      plugin.config({ root });

      const out = JSON.parse(readFileSync(join(root, 'src/lang/modules/_livePrefixes.json'), 'utf8'));
      expect(out).toEqual({
        finance: ['wallet'],
        payment: ['deposit', 'withdraw'],
        future: [],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('createLocalBucketRuntime.isPathMerged', () => {
  const pm = { maxSeg: 2, map: { wallet: 'finance', deposit: 'payment', withdraw: 'payment' } };

  it('传入 livePrefixes 时只按现存前缀判真（预声明未落地的 cp.wallet 不拖成 false）', () => {
    let table: Record<string, unknown> | undefined = {
      'wallet.balance': '100',
      'deposit.btn': 'Go',
    };
    const rt = createLocalBucketRuntime({
      files: {},
      prefixMap: pm,
      declMap,
      livePrefixes: { finance: ['wallet'], payment: ['deposit', 'withdraw'], future: [] },
      currentLocale: () => 'zh_CN',
      getLocaleMessages: () => table,
    });

    // 无业务桶路由恒为 true
    expect(rt.isPathMerged('/login')).toBe(true);
    // finance 现存前缀仅 wallet，已齐全 → true
    expect(rt.isPathMerged('/wallet/overview')).toBe(true);
    // payment 缺 withdraw → false
    expect(rt.isPathMerged('/deposit')).toBe(false);
    // 补上 withdraw 后 → true
    table = { ...table, 'withdraw.btn': '提现' };
    expect(rt.isPathMerged('/deposit')).toBe(true);
    // 全未落地的空模块 → false
    expect(rt.isPathMerged('/future')).toBe(false);
    // 词条表未就绪 → 业务路由 false，无桶路由仍 true
    table = undefined;
    expect(rt.isPathMerged('/wallet')).toBe(false);
    expect(rt.isPathMerged('/login')).toBe(true);
  });

  it('未传 livePrefixes 时平滑退回 declMap.modules[mod].prefixes', () => {
    const rt = createLocalBucketRuntime({
      files: {},
      prefixMap: pm,
      declMap,
      currentLocale: () => 'zh_CN',
      getLocaleMessages: () => ({ 'deposit.btn': 'Go', 'withdraw.btn': '提现' }),
    });

    expect(rt.isPathMerged('/deposit')).toBe(true);
    expect(rt.isPathMerged('/wallet')).toBe(false); // 缺 cp.wallet
  });

  it('ensureForPath 显式传 localeKey 时按目标语种加载桶（不等 currentLocale 切完）', async () => {
    const merged: Array<{ locale: string; data: Record<string, string> }> = [];
    const rt = createLocalBucketRuntime({
      files: {
        './modules/finance/zh-CN.json': async () => ({ default: { 'wallet.balance': '余额' } }),
        './modules/finance/en.json': async () => ({ default: { 'wallet.balance': 'Balance' } }),
      },
      prefixMap: pm,
      declMap,
      livePrefixes: { finance: ['wallet'] },
      currentLocale: () => 'en_US',
      localeToFile: (l) => (l === 'zh_CN' ? 'zh-CN' : 'en'),
      merge: (locale, data) => merged.push({ locale, data }),
    });

    await rt.ensureForPath('/wallet/overview', 800, 'zh_CN');
    expect(merged.some((m) => m.locale === 'zh_CN' && m.data['wallet.balance'] === '余额')).toBe(true);
  });
});
