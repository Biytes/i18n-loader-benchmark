import { buildOwnerIndex, makeBucketOf, splitLocale } from './splitter';
import type { ModulesMap, SplitResult } from './splitter';

type GzSizeFn = (obj: Record<string, string>) => number;

export interface BaselineComparison {
  /** ① 今天：平台导出序，乱序单包 */
  todayGzKB: number;
  /** ② 只给全量词条排序 */
  sortedOnlyGzKB: number;
  /** ③ 排序 + 模块化（core 单独的体积） */
  sortedAndModularGzKB: number;
  /** 排序净贡献占总收益的比例（0-1） */
  sortContributionRatio: number;
  /** 模块化净贡献占总收益的比例（0-1） */
  modularContributionRatio: number;
}

/**
 * 三态 baseline 对比 —— 把「排序的功劳」和「模块化的功劳」分开算账
 */
export function compareBaselines(
  full: Record<string, string>,
  map: ModulesMap,
  gzSize: GzSizeFn
): BaselineComparison {
  const sorted: Record<string, string> = {};
  for (const k of Object.keys(full).sort()) sorted[k] = full[k];

  const { buckets } = splitLocale(full, map);
  const todayGzKB = gzSize(full);
  const sortedOnlyGzKB = gzSize(sorted);
  const sortedAndModularGzKB = gzSize(buckets[map.coreModule] ?? {});

  const totalGain = todayGzKB - sortedAndModularGzKB;
  const sortGain = todayGzKB - sortedOnlyGzKB;
  const modularGain = sortedOnlyGzKB - sortedAndModularGzKB;

  return {
    todayGzKB,
    sortedOnlyGzKB,
    sortedAndModularGzKB,
    sortContributionRatio: totalGain > 0 ? sortGain / totalGain : 0,
    modularContributionRatio: totalGain > 0 ? modularGain / totalGain : 0,
  };
}

export interface RouteFirstLoadResult {
  route: string;
  modules: string[];
  gzKB: number;
}

/**
 * 模拟某路由首屏需要加载 core + 指定模块时的合并体积
 */
export function simulateRouteFirstLoad(
  splitResult: SplitResult,
  route: string,
  targetModules: string[],
  map: ModulesMap,
  gzSize: GzSizeFn
): RouteFirstLoadResult {
  const modules = [map.coreModule, ...targetModules];
  const merged = Object.assign(
    {},
    ...modules.map((m) => splitResult.buckets[m] ?? {})
  );
  return { route, modules, gzKB: gzSize(merged) };
}

export interface RoiStep {
  cumulativeModules: string[];
  remainingGzKB: number;
  savedPercent: number;
}

/**
 * 收益阶梯：按体积从大到小逐个切出模块，看 core 剩余体积的累计降幅
 */
export function computeRoiLadder(
  full: Record<string, string>,
  splitResult: SplitResult,
  map: ModulesMap,
  gzSize: GzSizeFn
): RoiStep[] {
  const baseline = gzSize(full);
  const mods = Object.keys(map.modules)
    .filter((m) => splitResult.buckets[m])
    .sort((a, b) => gzSize(splitResult.buckets[b]) - gzSize(splitResult.buckets[a]));

  const acc: Record<string, string> = { ...full };
  const steps: RoiStep[] = [];
  const cumulative: string[] = [];
  for (const m of mods) {
    cumulative.push(m);
    for (const k of Object.keys(splitResult.buckets[m])) delete acc[k];
    const g = gzSize(acc);
    steps.push({
      cumulativeModules: [...cumulative],
      remainingGzKB: g,
      savedPercent: (1 - g / baseline) * 100,
    });
  }
  return steps;
}

export interface UnclaimedPrefixStat {
  prefix: string;
  count: number;
}

/**
 * 未被任何模块前缀认领、落进 core 的前缀统计（人工裁决 modules.<app>.json 的输入）
 */
export function topUnclaimedPrefixes(
  full: Record<string, string>,
  map: ModulesMap,
  n = 15
): UnclaimedPrefixStat[] {
  const owner = buildOwnerIndex(map);
  const bucketOf = makeBucketOf(map, owner);
  const cross = new Set(map.crossModuleKeys ?? []);

  const unclaimed: Record<string, number> = {};
  for (const k of Object.keys(full)) {
    if (bucketOf(k) !== map.coreModule) continue;
    if (cross.has(k)) continue; // 跨模块声明落 core 不算"未认领"
    const p = k.split('.')[0];
    unclaimed[p] = (unclaimed[p] ?? 0) + 1;
  }

  return Object.entries(unclaimed)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([prefix, count]) => ({ prefix, count }));
}
