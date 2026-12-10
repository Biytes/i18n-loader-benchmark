import { describe, expect, it } from 'vitest';
import { splitLocale } from '../../src/tools/splitter';
import { buildManifest, buildPrefixMap } from '../../src/tools/manifest';
import type { ModulesMap } from '../../src/tools/splitter';

const map: ModulesMap = {
  coreModule: 'core',
  emitLocales: ['en'],
  modules: {
    wallet: { prefixes: ['wallet'], routes: '^/wallet' },
    payment: { prefixes: ['deposit'], routes: null },
  },
};

const en: Record<string, string> = {
  'wallet.home.title': 'Wallet',
  'deposit.confirm.button': 'Confirm',
  'unclaimed.mystery.key': 'Mystery',
};

// 固定的假体积函数，测试只关心结构不关心真实 gzip 数值
const fakeGzSize = (obj: Record<string, string>) => Object.keys(obj).length;

describe('buildManifest', () => {
  it('产出的 modules 结构按 moduleId -> locale -> {keys, gzKB}', () => {
    const results = { en: splitLocale(en, map) };
    const manifest = buildManifest({
      app: 'demo',
      generatedFrom: 'i18n/modules.demo.json',
      results,
      map,
      gzSize: fakeGzSize,
    });

    expect(manifest.app).toBe('demo');
    expect(manifest.locales).toEqual(['en']);
    expect(manifest.modules.wallet.en).toEqual({ keys: 1, gzKB: 1 });
    expect(manifest.modules.core.en).toEqual({ keys: 1, gzKB: 1 });
    expect(manifest.routes).toEqual({ wallet: '^/wallet', payment: null });
  });
});

describe('buildPrefixMap', () => {
  it('产物自描述：带上 maxSeg 供消费方逐级回退', () => {
    const owner = new Map([['wallet', 'wallet'], ['deposit', 'payment']]);
    expect(buildPrefixMap(owner)).toEqual({
      maxSeg: 1,
      map: { wallet: 'wallet', deposit: 'payment' },
    });
  });

  it('maxSeg 由最深前缀推导', () => {
    const owner = new Map([['wallet', 'wallet'], ['wallet.earn', 'walletEarn']]);
    expect(buildPrefixMap(owner).maxSeg).toBe(2);
  });

  it('空表的 maxSeg 是 1', () => {
    expect(buildPrefixMap(new Map()).maxSeg).toBe(1);
  });
});

describe('buildManifest 的 meta（纯追加）', () => {
  it('透出 groups 与 note，无元数据的模块给空对象', () => {
    const map: ModulesMap = {
      coreModule: 'core',
      emitLocales: ['en'],
      modules: {
        wallet: { prefixes: ['wallet'], groups: ['transfer'], note: '资金域主桶' },
        bare: { prefixes: ['bare'] },
      },
    };
    const m = buildManifest({
      app: 'demo',
      generatedFrom: 'test',
      results: { en: splitLocale({ 'wallet.a': 'A', 'bare.b': 'B' }, map) },
      map,
      gzSize: () => 1,
    });
    expect(m.meta.wallet).toEqual({ groups: ['transfer'], note: '资金域主桶' });
    expect(m.meta.bare).toEqual({});
  });
});
