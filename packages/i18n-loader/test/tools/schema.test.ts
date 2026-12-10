import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import schema from '../../schema/modules.schema.json';
import demoMap from '../../playground/fixtures/modules.demo.json';
import auCpMap from '../../playground/fixtures/web-portal/modules.playground.json';

const ROOT = resolve(__dirname, '../..');

/** 从 TS 源码里抽出一个 interface 的字段名。schema 与类型定义漂移是最容易发生的事 */
const fieldsOf = (file: string, iface: string): string[] => {
  const src = readFileSync(resolve(ROOT, file), 'utf8');
  const block = src.match(new RegExp(`export interface ${iface} \\{([\\s\\S]*?)\\n\\}`));
  if (!block) throw new Error(`找不到 interface ${iface}`);
  return [...block[1].matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]).sort();
};

describe('schema 与 TS 类型不许漂移', () => {
  it('ModuleDef 的字段集一致', () => {
    const inSchema = Object.keys(schema.properties.modules.additionalProperties.properties).sort();
    expect(inSchema).toEqual(fieldsOf('src/tools/splitter.ts', 'ModuleDef'));
  });

  it('ModulesMap 的字段集一致（schema 侧额外允许 $schema 与 app/version）', () => {
    const inSchema = Object.keys(schema.properties).filter(
      (k) => !['$schema', 'app', 'version'].includes(k)
    );
    expect(inSchema.sort()).toEqual(fieldsOf('src/tools/splitter.ts', 'ModulesMap'));
  });

  it('HealthThresholds 的字段集一致', () => {
    expect(Object.keys(schema.properties.health.properties).sort()).toEqual(
      fieldsOf('src/tools/splitter.ts', 'HealthThresholds')
    );
  });
});

describe('两张真实声明表符合 schema 的关键约束', () => {
  const maps = [
    ['demo', demoMap as any],
    ['web-portal', auCpMap as any],
  ] as const;

  const badPrefix = /^\.|\.$|\.\./;
  const modIdRe = /^[a-zA-Z][a-zA-Z0-9]*$/;

  it.each(maps)('%s: 必填字段齐全', (_n, m) => {
    for (const k of schema.required) expect(m).toHaveProperty(k);
  });

  it.each(maps)('%s: 模块名文件系统安全', (_n, m) => {
    for (const mod of Object.keys(m.modules)) expect(mod).toMatch(modIdRe);
  });

  it.each(maps)('%s: 前缀只禁掉会让匹配器失效的形态，带空格的照常放行', (_n, m) => {
    for (const def of Object.values<any>(m.modules)) {
      for (const p of def.prefixes ?? []) {
        expect(p.length).toBeGreaterThan(0);
        expect(p).not.toMatch(badPrefix);
      }
    }
  });

  it.each(maps)('%s: 没有 schema 之外的字段（抓 crossModulKeys 这类拼写错）', (_n, m) => {
    const allowed = new Set(Object.keys(schema.properties));
    for (const k of Object.keys(m)) expect(allowed.has(k), `多余字段 ${k}`).toBe(true);
    const modAllowed = new Set(Object.keys(schema.properties.modules.additionalProperties.properties));
    for (const [mod, def] of Object.entries<any>(m.modules)) {
      for (const k of Object.keys(def)) expect(modAllowed.has(k), `${mod}.${k}`).toBe(true);
    }
  });
});
