import { describe, expect, it } from 'vitest';
import { lintModulesMap, ModulesMapError } from '../../src/tools/lint';
import { splitLocale } from '../../src/tools/splitter';
import type { ModulesMap } from '../../src/tools/splitter';
import demoMap from '../../playground/fixtures/modules.demo.json';
import auCpMap from '../../playground/fixtures/web-portal/modules.playground.json';

const base = (modules: ModulesMap['modules']): ModulesMap => ({
  coreModule: 'core',
  emitLocales: ['en'],
  modules,
});

const codes = (map: ModulesMap) => lintModulesMap(map).map((i) => i.code);

describe('lintModulesMap', () => {
  it('跨模块父子前缀是合法细分，必须静默', () => {
    // 这条最重要：它把「wallet 与 wallet.earn 分属两个模块是对的」写成可执行契约。
    // 报了就是噪声 —— 旗舰声明表 web-portal 天天在这么用，大家会学会无视告警
    const map = base({
      wallet: { prefixes: ['wallet'] },
      walletEarn: { prefixes: ['wallet.earn'] },
    });
    expect(lintModulesMap(map)).toEqual([]);
  });

  it('两个模块抢同一个 prefix → error，并列出全部争抢方', () => {
    const map = base({
      wallet: { prefixes: ['wallet', 'shared'] },
      payment: { prefixes: ['shared'] },
    });
    const issues = lintModulesMap(map);
    const dup = issues.find((i) => i.code === 'duplicate-prefix')!;
    expect(dup.severity).toBe('error');
    expect(dup.prefix).toBe('shared');
    expect(dup.modules).toEqual(['wallet', 'payment']);
  });

  it('两个模块抢同一个平台分组 → error', () => {
    const map = base({
      a: { groups: ['transfer'] },
      b: { groups: ['transfer'] },
    });
    expect(codes(map)).toContain('duplicate-group');
  });

  it('同模块内父子前缀 → warn（子前缀是死声明）', () => {
    const map = base({ wallet: { prefixes: ['wallet', 'wallet.earn'] } });
    const issues = lintModulesMap(map);
    expect(issues).toHaveLength(1);
    expect(issues[0].code).toBe('redundant-child-prefix');
    expect(issues[0].severity).toBe('warn');
  });

  it('模块 id 与 coreModule 同名 → error', () => {
    expect(codes(base({ core: { prefixes: ['x'] } }))).toContain('core-module-collision');
  });

  it('既无 prefixes 也无 groups → error', () => {
    expect(codes(base({ ghost: { routes: '^/ghost' } }))).toContain('empty-declaration');
  });

  it('空串前缀 → error', () => {
    expect(codes(base({ wallet: { prefixes: ['', 'wallet'] } }))).toContain('empty-prefix');
  });

  it('routes 不是合法正则 → error', () => {
    expect(codes(base({ wallet: { prefixes: ['w'], routes: '^/(unclosed' } }))).toContain(
      'invalid-route-regex'
    );
  });

  it('带空格的脏前缀不算问题', () => {
    expect(lintModulesMap(base({ ct: { prefixes: ['copy Trading'] } }))).toEqual([]);
  });
});

describe('splitLocale 的 strict 闸', () => {
  const broken = base({
    wallet: { prefixes: ['shared'] },
    payment: { prefixes: ['shared'] },
  });

  it('默认 strict：声明表有 error 就抛，不产出错误分桶', () => {
    expect(() => splitLocale({ 'shared.x': 'x' }, broken)).toThrow(ModulesMapError);
  });

  it('strict:false 照常出结果 —— 沙盒要宽容，把问题当报告的一部分呈现', () => {
    const { buckets } = splitLocale({ 'shared.x': 'x' }, broken, { strict: false });
    expect(Object.keys(buckets)).toHaveLength(1);
  });

  it('ModulesMapError 携带结构化 issues', () => {
    try {
      splitLocale({ 'shared.x': 'x' }, broken);
      expect.unreachable();
    } catch (e) {
      expect((e as ModulesMapError).issues[0].code).toBe('duplicate-prefix');
    }
  });
});

describe('两张真实声明表必须 lint 全清', () => {
  // 防止新规则在生产表上误伤 —— 尤其是「跨模块父子」那条
  it('demo (4 桶)', () => {
    expect(lintModulesMap(demoMap as ModulesMap)).toEqual([]);
  });

  it('web-portal (14 桶，含二级前缀与带空格前缀)', () => {
    expect(lintModulesMap(auCpMap as ModulesMap)).toEqual([]);
  });
});
