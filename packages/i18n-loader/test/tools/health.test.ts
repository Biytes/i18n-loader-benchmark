import { describe, expect, it } from 'vitest';
import { checkHealth } from '../../src/tools/health';
import { splitLocale } from '../../src/tools/splitter';
import { buildManifest } from '../../src/tools/manifest';
import type { ModulesMap } from '../../src/tools/splitter';

const build = (map: ModulesMap, full: Record<string, string>, gz = 1) => {
  const results = { en: splitLocale(full, map) };
  const manifest = buildManifest({ app: 'demo', generatedFrom: 't', results, map, gzSize: () => gz });
  return { results, manifest };
};

const full = { 'wallet.a': 'A', 'kyc.b': 'B', 'orphan.c': 'C' };

describe('体积检查', () => {
  const map: ModulesMap = {
    coreModule: 'core',
    emitLocales: ['en'],
    modules: { wallet: { prefixes: ['wallet'] }, kyc: { prefixes: ['kyc'] } },
    health: { warnCoreGzKB: 10, warnModuleGzKB: 5 },
  };

  it('超阈值才报，且 core 与普通模块用不同的码', () => {
    const { manifest, results } = build(map, full, 20);
    const codes = checkHealth({ map, manifest, results }).map((f) => f.code);
    expect(codes).toContain('core-too-big');
    expect(codes).toContain('module-too-big');
  });

  it('未超阈值不报', () => {
    const { manifest, results } = build(map, full, 1);
    const codes = checkHealth({ map, manifest, results }).map((f) => f.code);
    expect(codes).not.toContain('core-too-big');
    expect(codes).not.toContain('module-too-big');
  });

  it('没声明阈值就完全不报体积项 —— 不发明默认值', () => {
    const noTh: ModulesMap = { ...map, health: undefined };
    const { manifest, results } = build(noTh, full, 9999);
    const codes = checkHealth({ map: noTh, manifest, results }).map((f) => f.code);
    expect(codes).not.toContain('core-too-big');
    expect(codes).not.toContain('module-too-big');
  });
});

describe('dead-prefix（本函数最有价值的一条）', () => {
  it('声明了却一条 key 都认领不到 → 报出来，多半是拼错', () => {
    const map: ModulesMap = {
      coreModule: 'core',
      emitLocales: ['en'],
      // transcationHistory 是 web-portal 里真实存在的拼写错误（transaction 少个 a）
      modules: { wallet: { prefixes: ['wallet', 'transcationHistory'] } },
    };
    const { manifest, results } = build(map, full);
    const dead = checkHealth({ map, manifest, results }).filter((f) => f.code === 'dead-prefix');
    expect(dead).toHaveLength(1);
    expect(dead[0].prefix).toBe('transcationHistory');
  });

  it('按段边界判定 —— walletX 不算 wallet 的命中', () => {
    const map: ModulesMap = {
      coreModule: 'core',
      emitLocales: ['en'],
      modules: { w: { prefixes: ['wallet'] }, x: { prefixes: ['walletX'] } },
    };
    const { manifest, results } = build(map, { 'wallet.a': 'A' });
    const dead = checkHealth({ map, manifest, results }).filter((f) => f.code === 'dead-prefix');
    expect(dead.map((d) => d.prefix)).toEqual(['walletX']);
  });

  it('不传 results 就不查 dead-prefix（缺真实 key 集合）', () => {
    const map: ModulesMap = {
      coreModule: 'core',
      emitLocales: ['en'],
      modules: { wallet: { prefixes: ['wallet', 'typoooo'] } },
    };
    const { manifest } = build(map, full);
    expect(checkHealth({ map, manifest }).filter((f) => f.code === 'dead-prefix')).toEqual([]);
  });
});

describe('empty-module', () => {
  it('所有语言下都是空桶 → 报', () => {
    const map: ModulesMap = {
      coreModule: 'core',
      emitLocales: ['en'],
      modules: { wallet: { prefixes: ['wallet'] }, ghost: { groups: ['nobody'] } },
    };
    const { manifest, results } = build(map, full);
    // ghost 没分到 key，压根不会出现在 manifest.modules 里，所以这里验的是「有桶但空」的情形
    const withEmpty = {
      ...manifest,
      modules: { ...manifest.modules, ghost: { en: { keys: 0, gzKB: 0 } } },
    };
    const codes = checkHealth({ map, manifest: withEmpty, results }).map((f) => f.code);
    expect(codes).toContain('empty-module');
  });
});
