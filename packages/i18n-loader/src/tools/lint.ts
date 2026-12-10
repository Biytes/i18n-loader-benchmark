import type { ModulesMap } from './splitter';

export type IssueSeverity = 'error' | 'warn';

export type IssueCode =
  | 'duplicate-prefix'
  | 'duplicate-group'
  | 'core-module-collision'
  | 'empty-declaration'
  | 'empty-prefix'
  | 'invalid-route-regex'
  | 'redundant-child-prefix';

export interface ModulesMapIssue {
  code: IssueCode;
  severity: IssueSeverity;
  /** 人读的说明，已含模块名与前缀，可直接打进 CLI 输出 */
  message: string;
  module?: string;
  /** duplicate-* 时列出全部争抢方 */
  modules?: string[];
  prefix?: string;
  group?: string;
}

/** 与 SplitIntegrityError 同构：把结构化 issues 挂在异常上，供上层格式化 */
export class ModulesMapError extends Error {
  constructor(public readonly issues: ModulesMapIssue[]) {
    super(
      `[i18n-loader] 声明表有 ${issues.filter((i) => i.severity === 'error').length} 个错误:\n` +
        issues.map((i) => `  · ${i.message}`).join('\n')
    );
    this.name = 'ModulesMapError';
  }
}

/** a 是 b 的段边界父前缀？（wallet 是 wallet.earn 的父，但不是 walletEarn 的父） */
const isAncestorPrefix = (a: string, b: string): boolean => b.startsWith(a + '.');

/**
 * 校验声明表本身的一致性。**不碰词条数据**，只看这张表自洽不自洽。
 *
 * 刻意不报的两类，因为报了就是噪声、大家会学会无视告警：
 *   · 跨模块父子前缀（wallet / wallet.earn）—— 这是最长前缀匹配的全部意义，
 *     旗舰声明表 web-portal 就在这么用，合法即静默
 *   · 同模块内重复 prefix —— 归属结果完全一致，无害
 *
 * issues 顺序确定（按 Object.entries 插入序），否则报错信息不可复现、测试也难写。
 */
export function lintModulesMap(map: ModulesMap): ModulesMapIssue[] {
  const issues: ModulesMapIssue[] = [];
  const prefixOwners = new Map<string, string[]>();
  const groupOwners = new Map<string, string[]>();

  for (const [mod, def] of Object.entries(map.modules)) {
    const prefixes = def.prefixes ?? [];
    const groups = def.groups ?? [];

    if (mod === map.coreModule) {
      issues.push({
        code: 'core-module-collision',
        severity: 'error',
        module: mod,
        message: `模块 "${mod}" 与 coreModule 同名 —— 它会既是常驻桶又是懒加载桶，ROI 第一步会变成「切出 core」`,
      });
    }

    if (!prefixes.length && !groups.length) {
      issues.push({
        code: 'empty-declaration',
        severity: 'error',
        module: mod,
        message: `模块 "${mod}" 既没有 prefixes 也没有 groups，永远分不到任何 key`,
      });
    }

    for (const p of prefixes) {
      if (!p.trim()) {
        issues.push({
          code: 'empty-prefix',
          severity: 'error',
          module: mod,
          prefix: p,
          message: `模块 "${mod}" 有一个空前缀，它永远不可能被命中`,
        });
        continue;
      }
      if (!prefixOwners.has(p)) prefixOwners.set(p, []);
      prefixOwners.get(p)!.push(mod);
    }

    // 同模块内父子：子前缀赢不到父前缀赢不到的东西，是死声明
    for (const child of prefixes) {
      for (const parent of prefixes) {
        if (parent !== child && isAncestorPrefix(parent, child)) {
          issues.push({
            code: 'redundant-child-prefix',
            severity: 'warn',
            module: mod,
            prefix: child,
            message: `模块 "${mod}" 同时声明了 "${parent}" 和 "${child}"，后者是死声明（父前缀已覆盖它）`,
          });
        }
      }
    }

    for (const g of groups) {
      if (!groupOwners.has(g)) groupOwners.set(g, []);
      groupOwners.get(g)!.push(mod);
    }

    if (def.routes) {
      try {
        new RegExp(def.routes);
      } catch (e) {
        issues.push({
          code: 'invalid-route-regex',
          severity: 'error',
          module: mod,
          message: `模块 "${mod}" 的 routes 不是合法正则：${def.routes}（${(e as Error).message}）`,
        });
      }
    }
  }

  for (const [prefix, mods] of prefixOwners) {
    if (mods.length > 1) {
      issues.push({
        code: 'duplicate-prefix',
        severity: 'error',
        prefix,
        modules: mods,
        message: `前缀 "${prefix}" 被 ${mods.join(' / ')} 同时声明 —— 归属由 JSON 书写顺序决定，等于没定`,
      });
    }
  }

  for (const [group, mods] of groupOwners) {
    if (mods.length > 1) {
      issues.push({
        code: 'duplicate-group',
        severity: 'error',
        group,
        modules: mods,
        message: `平台分组 "${group}" 被 ${mods.join(' / ')} 同时声明 —— 兜底归属不唯一`,
      });
    }
  }

  return issues;
}
