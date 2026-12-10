import { lintModulesMap, ModulesMapError } from './lint';

export interface ModuleDef {
  /**
   * 项目内前缀 → 本模块。**显式意图，优先级高于 groups**。
   * 变更成本≈0，用来做平台分组表达不了的细切分（如把 worldCup 从 promotion 里拆出来）。
   */
  prefixes?: string[];
  /**
   * 平台分组 → 本模块。粗归属兜底，用来接管「没被任何前缀认领」的 key。
   * 平台分组变更成本高、跨项目共享，所以它是大组，只兜底不抢细分。
   */
  groups?: string[];
  routes?: string | null;
  /**
   * 裁决记录：为什么这么切。
   * 平台侧没有这个信息，只能记在这 —— 半年后没人记得 propTrade 为什么单独成桶。
   */
  note?: string;
}

export interface HealthThresholds {
  warnCoreGzKB?: number;
  warnModuleGzKB?: number;
}

export interface ModulesMap {
  coreModule: string;
  crossModuleKeys?: string[];
  modules: Record<string, ModuleDef>;
  emitLocales: string[];
  /** 体积告警阈值。web-portal 的 JSON 早就带着它，只是类型系统一直看不见 */
  health?: HealthThresholds;
  /** 这张表本身的说明 */
  note?: string;
  /** 国际化平台侧的 project 名（如 au-prod-cp）。P2 平台按模块下发时靠它定位词条表 */
  platformProject?: string;
  /** 本 app 认可的平台分组白名单，供 lint 查 module.groups 是否笔误 */
  groups?: string[];
}

export class SplitIntegrityError extends Error {
  constructor(public readonly lostKeys: string[]) {
    super(`[i18n-loader] key 在切分后消失: ${lostKeys.join(', ')}`);
    this.name = 'SplitIntegrityError';
  }
}

/**
 * 建前缀索引 prefix -> moduleId
 */
export function buildOwnerIndex(map: ModulesMap): Map<string, string> {
  const owner = new Map<string, string>();
  for (const [mod, def] of Object.entries(map.modules)) {
    for (const p of def.prefixes ?? []) owner.set(p, mod);
  }
  return owner;
}

/**
 * 建平台分组索引 group -> moduleId。
 * 与 buildOwnerIndex 同构，但服务的是「粗归属兜底」这条回退路径。
 */
export function buildGroupIndex(map: ModulesMap): Map<string, string> {
  const byGroup = new Map<string, string>();
  for (const [mod, def] of Object.entries(map.modules)) {
    for (const g of def.groups ?? []) byGroup.set(g, mod);
  }
  return byGroup;
}

/**
 * 声明表里最深前缀的段数。
 * 兜底为 1 不是防御性洁癖 —— `modules: {}` 是真实路径（沙盒在 suggestModules 之前就是空表），
 * 而 `Math.max(...[])` 返回 -Infinity，会让下面的循环一次都不进。
 */
export function maxPrefixSegments(owner: Map<string, string>): number {
  return Math.max(...[...owner.keys()].map((p) => p.split('.').length), 1);
}

/**
 * 归属函数：跨模块引用回落 core，未声明前缀也回落 core（切分只会让 bundle 变大，绝不让 key 消失）。
 *
 * 最长前缀匹配：`wallet.earn` 声明能从 `wallet` 手里把 `wallet.earn.*` 抢过来，
 * 这是「wallet 下的子域单独成桶」唯一的表达方式（web-portal 的 walletEarn/walletCard 就靠它）。
 *
 * ⚠️ 按**段边界**匹配，不是字符串前缀匹配。`slice(0,i).join('.')` 保证 `wallet` 命中
 * `wallet.home.x` 但**不**命中 `walletEarn.x`。谁把它「优化」成 `key.startsWith(p)`，
 * web-portal 的 wallet / walletCard / worldCup2026 会立刻串桶。
 *
 * 复杂度仍是 O(1)：maxSeg 是人类愿意手写的前缀深度（web-portal 实测 2），循环最多跑这么多次。
 *
 * 四级回退，顺序不能换：
 *   ① crossModuleKeys  人工白名单，最高优先级
 *   ② 前缀最长匹配      显式意图，压过平台分组
 *   ③ 平台分组          粗归属兜底，接管「没人认领」的 key
 *   ④ core             铁律：切分绝不让 key 消失
 *
 * ②压过③的理由：平台分组是大组（变更成本高、跨项目共享），项目前缀是细切分（改一行 json）。
 * worldCupUnited.* 在平台上分组是 promotion，但前端声明它单独成桶 ——
 * 显式声明必须赢过隐式分类，否则项目内细分永远生效不了。
 *
 * @param keyGroups key → 平台分组。不传则③整条路径不存在，行为与纯前缀模式完全一致。
 */
export function makeBucketOf(
  map: ModulesMap,
  owner: Map<string, string>,
  keyGroups?: Record<string, string>
): (key: string) => string {
  const cross = new Set(map.crossModuleKeys ?? []);
  const maxSeg = maxPrefixSegments(owner);
  const byGroup = keyGroups ? buildGroupIndex(map) : null;
  return (key: string) => {
    if (cross.has(key)) return map.coreModule;

    const seg = key.split('.');
    for (let i = Math.min(seg.length, maxSeg); i > 0; i--) {
      const mod = owner.get(seg.slice(0, i).join('.'));
      if (mod) return mod;
    }

    if (byGroup && keyGroups) {
      const mod = byGroup.get(keyGroups[key]);
      if (mod) return mod;
    }

    return map.coreModule;
  };
}

export interface SplitResult {
  buckets: Record<string, Record<string, string>>;
  owner: Map<string, string>;
}

/**
 * 对单个 locale 的全量词条做切分：分桶 + 排序（同前缀相邻提升 gzip 局部性）+ 铁律断言
 */
export interface SplitOptions {
  /**
   * key → 平台分组。作为前缀之后的兜底归属。
   * 不传 = 行为与纯前缀模式完全一致，所以平台侧还没就绪也能先接入。
   */
  keyGroups?: Record<string, string>;
  /**
   * 声明表有 error 级问题时抛 ModulesMapError。**默认开**。
   *
   * 这个包唯一的价值主张是「声明表即真相」，静默产出错误的分桶比崩溃糟得多。
   * 沙盒那类要「宽容出报告」的场景显式传 false，自己调 lintModulesMap 把问题呈现给人。
   */
  strict?: boolean;
}

export function splitLocale(
  full: Record<string, string>,
  map: ModulesMap,
  opts: SplitOptions = {}
): SplitResult {
  if (opts.strict !== false) {
    const errors = lintModulesMap(map).filter((i) => i.severity === 'error');
    if (errors.length) throw new ModulesMapError(errors);
  }

  const owner = buildOwnerIndex(map);
  const bucketOf = makeBucketOf(map, owner, opts.keyGroups);

  const rawBuckets: Record<string, Record<string, string>> = {};
  for (const [k, v] of Object.entries(full)) {
    (rawBuckets[bucketOf(k)] ??= {})[k] = v;
  }

  const union = new Set(Object.values(rawBuckets).flatMap((b) => Object.keys(b)));
  const lostKeys = Object.keys(full).filter((k) => !union.has(k));
  if (lostKeys.length > 0) throw new SplitIntegrityError(lostKeys);

  const buckets: Record<string, Record<string, string>> = {};
  for (const [mod, data] of Object.entries(rawBuckets)) {
    const ordered: Record<string, string> = {};
    for (const k of Object.keys(data).sort()) ordered[k] = data[k];
    buckets[mod] = ordered;
  }

  return { buckets, owner };
}
