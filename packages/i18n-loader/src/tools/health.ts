import type { ModulesMap, SplitResult } from './splitter';
import type { I18nManifest } from './manifest';

/**
 * 声明表体检。**无状态、不落盘。**
 *
 * 为什么不做历史趋势存储：`_manifest.json` 是提交进仓的产物，`git log -p` 就是那条体积趋势线，
 * 而且自带 blame 和关联 commit。另建一套存储是把 git 已经做好的事重做一遍，且做得更差。
 *
 * 决策回路的终点是人去改声明表，体检报告在 build 当刻服务这个回路就够了。
 */

export interface HealthFinding {
  code: 'core-too-big' | 'module-too-big' | 'dead-prefix' | 'empty-module';
  severity: 'warn' | 'info';
  module?: string;
  locale?: string;
  prefix?: string;
  actual?: number;
  limit?: number;
  message: string;
}

export interface CheckHealthInput {
  map: ModulesMap;
  manifest: I18nManifest;
  /** 传了才能查 dead-prefix —— 需要真实 key 集合 */
  results?: Record<string, SplitResult>;
}

/** key 是否落在 prefix 的段边界内（与 makeBucketOf 同一套语义） */
const coveredBy = (key: string, prefix: string): boolean =>
  key === prefix || key.startsWith(prefix + '.');

export function checkHealth(input: CheckHealthInput): HealthFinding[] {
  const { map, manifest, results } = input;
  const findings: HealthFinding[] = [];
  const th = map.health ?? {};

  // ── 体积：没声明阈值就不报。工具不该替业务定「多大算大」
  for (const [mod, byLocale] of Object.entries(manifest.modules)) {
    const isCore = mod === map.coreModule;
    const limit = isCore ? th.warnCoreGzKB : th.warnModuleGzKB;
    if (limit == null) continue;

    for (const [locale, entry] of Object.entries(byLocale)) {
      if (entry.gzKB <= limit) continue;
      findings.push({
        code: isCore ? 'core-too-big' : 'module-too-big',
        severity: 'warn',
        module: mod,
        locale,
        actual: entry.gzKB,
        limit,
        message: isCore
          ? `core 在 ${locale} 下 ${entry.gzKB}KB，超过阈值 ${limit}KB —— 它常驻首屏，每个用户都要付`
          : `模块 ${mod} 在 ${locale} 下 ${entry.gzKB}KB，超过阈值 ${limit}KB，考虑再拆`,
      });
    }
  }

  // ── 空模块：声明了却一条 key 都没分到
  for (const [mod, byLocale] of Object.entries(manifest.modules)) {
    const total = Object.values(byLocale).reduce((s, e) => s + e.keys, 0);
    if (total > 0) continue;
    findings.push({
      code: 'empty-module',
      severity: 'warn',
      module: mod,
      message: `模块 ${mod} 在所有语言下都是空的 —— 它的 prefixes/groups 可能没有命中任何 key`,
    });
  }

  // ── 死前缀：声明了但一条 key 都认领不到，多半是手打拼错
  // 这是本函数最有价值的一条：web-portal 里有 transcationHistory（注意拼写）这种猜测性前缀，
  // 靠肉眼永远看不出来，但一条「认领了 0 条 key」就直接指出来了
  if (results) {
    const allKeys = new Set<string>();
    for (const r of Object.values(results)) {
      for (const bucket of Object.values(r.buckets)) {
        for (const k of Object.keys(bucket)) allKeys.add(k);
      }
    }

    for (const [mod, def] of Object.entries(map.modules)) {
      for (const prefix of def.prefixes ?? []) {
        let hit = false;
        for (const k of allKeys) {
          if (coveredBy(k, prefix)) {
            hit = true;
            break;
          }
        }
        if (hit) continue;
        findings.push({
          code: 'dead-prefix',
          severity: 'warn',
          module: mod,
          prefix,
          message: `模块 ${mod} 声明的前缀 "${prefix}" 认领了 0 条 key —— 检查是不是拼错了`,
        });
      }
    }
  }

  return findings;
}
