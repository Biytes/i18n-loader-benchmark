export interface ModulePrefixesLike {
  prefixes?: string[];
}

export interface PrefixMapLike {
  crossModuleKeys?: string[];
  modules: Record<string, ModulePrefixesLike>;
}

/**
 * 建前缀索引 prefix -> moduleId。
 * 放在无构建工具依赖的叶模块中，供 runtime（syncCache）与构建期工具（tools/splitter）共用，
 * 避免浏览器运行时入口传递打包 lint / split 等构建期代码。
 */
export function buildOwnerIndex(map: PrefixMapLike): Map<string, string> {
  const owner = new Map<string, string>();
  for (const [mod, def] of Object.entries(map.modules)) {
    for (const p of def.prefixes ?? []) owner.set(p, mod);
  }
  return owner;
}

/**
 * 声明表里最深前缀的段数（兜底为 1，防空表 Math.max(...[]) 返回 -Infinity）。
 */
export function maxPrefixSegments(owner: Map<string, string>): number {
  return Math.max(...[...owner.keys()].map((p) => p.split('.').length), 1);
}
