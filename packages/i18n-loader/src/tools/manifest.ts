import { buildOwnerIndex, maxPrefixSegments } from './splitter';
import type { ModulesMap, SplitResult } from './splitter';

export interface ModuleManifestEntry {
  keys: number;
  gzKB: number;
}

/** 不影响分桶、但要跟着产物走的模块元信息 */
export interface ModuleMeta {
  groups?: string[];
  note?: string;
}

export interface I18nManifest {
  app: string;
  generatedFrom: string;
  locales: string[];
  modules: Record<string, Record<string, ModuleManifestEntry>>;
  routes: Record<string, string | null>;
  /** 模块元信息（归属分组、裁决记录）。纯追加，不影响任何既有字段 */
  meta: Record<string, ModuleMeta>;
}

export interface PrefixMapArtifact {
  /** 所有前缀里最深的段数，消费方据此逐级回退 */
  maxSeg: number;
  /** prefix -> moduleId */
  map: Record<string, string>;
}

export type LivePrefixesArtifact = Record<string, string[]>;

/**
 * 统计每个业务桶在全语种切分结果里「实际有词条落地」的声明前缀（{ [module]: string[] }）。
 *
 * 背景：声明表常为未来的 scoped key 预声明前缀，但现网词条尚未落地；运行时拿声明表全量
 * prefixes 判「业务桶是否已全部 merge」会恒为 false。由切分结果在内存直接派生，与切桶
 * 共用同一套最长匹配规则且零额外磁盘 IO。
 */
export function buildLivePrefixes(
  results: Record<string, SplitResult>,
  map: ModulesMap
): LivePrefixesArtifact {
  const owner = buildOwnerIndex(map);
  const maxSeg = maxPrefixSegments(owner);
  const cross = new Set(map.crossModuleKeys ?? []);

  const live: LivePrefixesArtifact = {};
  for (const mod of Object.keys(map.modules)) {
    const found = new Set<string>();
    for (const result of Object.values(results)) {
      const bucket = result.buckets[mod];
      if (!bucket) continue;
      for (const key of Object.keys(bucket)) {
        if (cross.has(key)) continue;
        const seg = key.split('.');
        for (let i = Math.min(seg.length, maxSeg); i > 0; i--) {
          const prefix = seg.slice(0, i).join('.');
          if (owner.get(prefix) === mod) {
            found.add(prefix);
            break;
          }
          if (owner.has(prefix)) break;
        }
      }
    }
    live[mod] = [...found].sort();
  }
  return live;
}

/**
 * prefix -> moduleId 的反查表，供运行时 missing-key 自愈做 O(1) 反查。
 *
 * 产物自描述带上 maxSeg：消费方不必自己扫 key 重算。
 * 扁平形状（旧）会让读取方静默降级成单段匹配 —— 二级前缀声明就此失效且不报错。
 */
export function buildPrefixMap(owner: Map<string, string>): PrefixMapArtifact {
  return { maxSeg: maxPrefixSegments(owner), map: Object.fromEntries(owner) };
}

export interface BuildManifestInput {
  app: string;
  generatedFrom: string;
  /** locale -> 该 locale 的切分结果 */
  results: Record<string, SplitResult>;
  map: ModulesMap;
  /** 体积计算依赖注入：Node 端传 node:zlib 的 gzipSync 封装，浏览器端传 CompressionStream 封装 */
  gzSize: (obj: Record<string, string>) => number;
}

/**
 * 由多 locale 的切分结果派生 manifest，供 playground / 健康度 gate 读体积
 */
export function buildManifest(input: BuildManifestInput): I18nManifest {
  const { app, generatedFrom, results, map, gzSize } = input;
  const locales = Object.keys(results);

  const modules: Record<string, Record<string, ModuleManifestEntry>> = {};
  for (const [loc, result] of Object.entries(results)) {
    for (const [mod, data] of Object.entries(result.buckets)) {
      (modules[mod] ??= {})[loc] = {
        keys: Object.keys(data).length,
        gzKB: +gzSize(data).toFixed(1),
      };
    }
  }

  // routes 保持独立不并进 meta：app-core.js 与 analyze.ts 都在读 manifest.routes[mod]，
  // 轻微冗余换零破坏
  const routes: Record<string, string | null> = {};
  const meta: Record<string, ModuleMeta> = {};
  for (const [m, d] of Object.entries(map.modules)) {
    routes[m] = d.routes ?? null;
    // 无元数据的模块也给 {}，消费方少写一层 ?.
    meta[m] = { ...(d.groups ? { groups: d.groups } : {}), ...(d.note ? { note: d.note } : {}) };
  }

  return { app, generatedFrom, locales, modules, routes, meta };
}
