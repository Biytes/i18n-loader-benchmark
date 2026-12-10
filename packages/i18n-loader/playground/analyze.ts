/**
 * 接入检测引擎 —— 在 node 侧跑，供 playground 的 /sandbox 页调用。
 *
 * 为什么不在浏览器跑：tools 里的分析函数要一个**同步**的 gzSize（computeRoiLadder 在循环里
 * 边删 key 边压缩，无法预先算好喂给它），而浏览器只有异步的 CompressionStream。
 * node 有 zlib.gzipSync，直接复用 src/tools/perf 的实现即可，不必为此在前端再写一份 gzip。
 *
 * 同事的词条只经过本机 dev server，不出网。
 */
import {
  buildOwnerIndex,
  maxPrefixSegments,
  buildGroupIndex,
  splitLocale,
  SplitIntegrityError,
  topUnclaimedPrefixes,
  computeRoiLadder,
  simulateRouteFirstLoad,
  lintModulesMap,
  checkHealth,
  buildManifest,
  gzSize,
} from '../src/tools';
import type { ModulesMap, ModulesMapIssue, HealthFinding } from '../src/tools';

type Full = Record<string, string>;
const kb = (n: number) => +n.toFixed(1);

/**
 * 只有 full.json 时的自动分桶建议。
 *
 * 规则粗暴但够用：按一级前缀的 key 数排序，取前 topN 各成一桶，其余留 core。
 * 这不是最优拆分 —— 真实业务边界只有同事自己知道，这里的作用是给他一个能立刻跑起来的起点，
 * 让他在报告里看着数字改，而不是对着一万条 key 从零写 modules.json。
 */
export function suggestModules(full: Full, topN = 10): ModulesMap {
  const count: Record<string, number> = {};
  for (const k of Object.keys(full)) {
    const p = k.split('.')[0];
    count[p] = (count[p] ?? 0) + 1;
  }
  const CORE = 'core';
  const top = Object.entries(count)
    // 与 coreModule 同名的前缀不能建成业务模块，否则它既是常驻桶又是懒加载桶，
    // 报告里会出现两行 core、ROI 第一步变成「切出 core」这种自相矛盾的结果
    .filter(([prefix]) => prefix !== CORE)
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN);

  const modules: ModulesMap['modules'] = {};
  for (const [prefix] of top) {
    modules[prefix] = { prefixes: [prefix], routes: `^/${prefix}` };
  }
  return { coreModule: CORE, crossModuleKeys: [], modules, emitLocales: ['en'] };
}

export interface AnalyzeReport {
  ok: boolean;
  error?: { name: string; message: string; lostKeys?: string[] };
  /** 声明表体检。沙盒要宽容 —— 有问题照常出报告，把问题当报告的一部分呈现 */
  issues: ModulesMapIssue[];
  health: HealthFinding[];
  /** 有多少 key 是靠平台分组（③）而非前缀（②）归位的 */
  byGroup: number;
  suggested: boolean;
  map: ModulesMap;
  totals: { keys: number; fullGzKB: number };
  core: { keys: number; gzKB: number; savedPercent: number };
  modules: Array<{ id: string; keys: number; gzKB: number; prefixes: string[]; routes?: string | null }>;
  unclaimed: Array<{ prefix: string; count: number }>;
  roi: Array<{ cumulativeModules: string[]; remainingGzKB: number; savedPercent: number }>;
  routes: Array<{ route: string; modules: string[]; gzKB: number }>;
  /** 结构树：每个桶 → 认领它的规则 → 规则下的二级前缀 → 叶子 key */
  tree: BucketNode[];
}

export interface PrefixNode {
  /** 二级前缀，如 promotion.referAFriendNew */
  prefix: string;
  count: number;
}

export interface RuleNode {
  /** 认领方式：① crossModuleKeys / ② 前缀 xxx / ③ 分组 xxx / ④ 无人认领 */
  rule: string;
  via: '1' | '2' | '3' | '4';
  count: number;
  prefixes: PrefixNode[];
}

export interface BucketNode {
  module: string;
  isCore: boolean;
  keys: number;
  gzKB: number;
  routes?: string | null;
  rules: RuleNode[];
}

export function analyze(
  full: Full,
  inputMap?: ModulesMap | null,
  keyGroups?: Record<string, string> | null
): AnalyzeReport {
  const suggested = !inputMap || !Object.keys(inputMap.modules ?? {}).length;
  const map = suggested ? suggestModules(full) : (inputMap as ModulesMap);

  const totals = { keys: Object.keys(full).length, fullGzKB: kb(gzSize(full)) };
  const issues = lintModulesMap(map);
  const empty = { ok: false, suggested, map, totals, issues, health: [], byGroup: 0 } as AnalyzeReport;

  let split;
  try {
    // strict:false —— 同事手写的表一炸就变 400，他什么也学不到。问题走 issues 呈现
    split = splitLocale(full, map, { keyGroups: keyGroups ?? undefined, strict: false });
  } catch (e) {
    const err = e as SplitIntegrityError;
    return {
      ...empty,
      error: { name: err.name, message: err.message, lostKeys: (err as any).lostKeys },
      issues,
      health: [],
      byGroup: 0,
      core: { keys: 0, gzKB: 0, savedPercent: 0 },
      modules: [],
      unclaimed: [],
      roi: [],
      routes: [],
    };
  }

  const coreBucket = split.buckets[map.coreModule] ?? {};
  const coreGzKB = kb(gzSize(coreBucket));

  const modules = Object.entries(map.modules)
    .map(([id, def]) => {
      const b = split.buckets[id] ?? {};
      return {
        id,
        keys: Object.keys(b).length,
        gzKB: kb(gzSize(b)),
        prefixes: def.prefixes,
        routes: def.routes,
      };
    })
    .sort((a, b) => b.gzKB - a.gzKB);

  // 每个声明了 routes 的模块，模拟「进这个路由首屏要拉 core + 它」
  const routes = modules
    .filter((m) => m.routes)
    .map((m) => {
      const r = simulateRouteFirstLoad(split, m.routes as string, [m.id], map, gzSize);
      return { route: r.route, modules: r.modules, gzKB: kb(r.gzKB) };
    });

  // 有多少 key 是靠③分组兜底归位的 —— 对照「不给 keyGroups」跑一遍就知道
  let byGroup = 0;
  if (keyGroups) {
    const noGroup = splitLocale(full, map, { strict: false });
    const coreNoGroup = Object.keys(noGroup.buckets[map.coreModule] ?? {}).length;
    byGroup = Math.max(coreNoGroup - Object.keys(coreBucket).length, 0);
  }

  const manifest = buildManifest({
    app: 'sandbox',
    generatedFrom: 'upload',
    results: { en: split },
    map,
    gzSize,
  });

  return {
    ok: true,
    tree: buildTree(full, map, split, keyGroups ?? undefined),
    suggested,
    issues,
    health: checkHealth({ map, manifest, results: { en: split } }),
    byGroup,
    map,
    totals,
    core: {
      keys: Object.keys(coreBucket).length,
      gzKB: coreGzKB,
      savedPercent: +((1 - coreGzKB / totals.fullGzKB) * 100).toFixed(1),
    },
    modules,
    unclaimed: topUnclaimedPrefixes(full, map, 15),
    roi: computeRoiLadder(full, split, map, gzSize).map((s) => ({
      cumulativeModules: s.cumulativeModules,
      remainingGzKB: kb(s.remainingGzKB),
      savedPercent: +s.savedPercent.toFixed(1),
    })),
    routes,
  };
}


/**
 * 把切分结果展开成可下钻的结构树。
 *
 * 关键是记录**每条 key 是被哪条规则认领的** —— 聚合数字看不出
 * 「promotion 这 1655 条里有 1554 条来自 promotion 前缀、61 条来自 questionReward」。
 */
function buildTree(
  full: Full,
  map: ModulesMap,
  split: { buckets: Record<string, Record<string, string>> },
  keyGroups?: Record<string, string>
): BucketNode[] {
  const owner = buildOwnerIndex(map);
  const maxSeg = maxPrefixSegments(owner);
  const byGroup = keyGroups ? buildGroupIndex(map) : null;
  const cross = new Set(map.crossModuleKeys ?? []);

  /** 与 makeBucketOf 同序：① cross → ② 前缀 → ③ 分组 → ④ 兜底 */
  const claimOf = (key: string): { rule: string; via: RuleNode['via'] } => {
    if (cross.has(key)) return { rule: '① crossModuleKeys', via: '1' };
    const seg = key.split('.');
    for (let i = Math.min(seg.length, maxSeg); i > 0; i--) {
      const p = seg.slice(0, i).join('.');
      if (owner.get(p)) return { rule: `② 前缀 ${p}`, via: '2' };
    }
    const g = keyGroups?.[key];
    if (byGroup && g && byGroup.get(g)) return { rule: `③ 分组 ${g}`, via: '3' };
    return { rule: '④ 无人认领', via: '4' };
  };

  const nodes: BucketNode[] = [];
  for (const [module, bucket] of Object.entries(split.buckets)) {
    const grouped = new Map<string, { via: RuleNode['via']; keys: string[] }>();
    for (const key of Object.keys(bucket)) {
      const { rule, via } = claimOf(key);
      if (!grouped.has(rule)) grouped.set(rule, { via, keys: [] });
      grouped.get(rule)!.keys.push(key);
    }

    const rules: RuleNode[] = [...grouped.entries()]
      .map(([rule, { via, keys }]) => {
        // 只给结构不给叶子：前端手上本来就有全量词条，叶子按前缀本地筛即可。
        // 带上叶子的话一万条 key 会让响应体从 60KB 涨到 969KB
        const byPrefix = new Map<string, number>();
        for (const k of keys) {
          const seg = k.split('.');
          const p = seg.length > 1 ? seg.slice(0, 2).join('.') : seg[0];
          byPrefix.set(p, (byPrefix.get(p) ?? 0) + 1);
        }
        return {
          rule,
          via,
          count: keys.length,
          prefixes: [...byPrefix.entries()]
            .map(([prefix, count]) => ({ prefix, count }))
            .sort((a, b) => b.count - a.count),
        };
      })
      .sort((a, b) => b.count - a.count);

    nodes.push({
      module,
      isCore: module === map.coreModule,
      keys: Object.keys(bucket).length,
      gzKB: kb(gzSize(bucket)),
      routes: map.modules[module]?.routes ?? null,
      rules,
    });
  }

  return nodes.sort((a, b) => (a.isCore ? -1 : b.isCore ? 1 : b.gzKB - a.gzKB));
}
