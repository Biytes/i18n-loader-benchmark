export interface BucketDecl {
  routes?: string | null;
  prefixes?: string[];
}

export interface LocalBucketRuntimeOptions {
  declMap: {
    coreModule?: string;
    crossModuleKeys?: string[];
    modules: Record<string, BucketDecl>;
  };
  getLocale: () => string;
  getLocaleMessages: (lang: string) => Record<string, string> | undefined;
  fetchBucket: (moduleName: string, lang: string) => Promise<Record<string, string>>;
  mergeLocale: (lang: string, messages: Record<string, string>) => void;
}

export function createLocalBucketRuntime(opts: LocalBucketRuntimeOptions) {
  function matchModules(pathname: string): string[] {
    const matched: string[] = [];
    for (const [mod, cfg] of Object.entries(opts.declMap.modules)) {
      if (!cfg.routes) continue;
      if (new RegExp(cfg.routes).test(pathname)) {
        matched.push(mod);
      }
    }
    return matched;
  }

  function isPathMerged(pathname: string, lang: string = opts.getLocale()): boolean {
    const mods = matchModules(pathname);
    if (mods.length === 0) return true;
    const messages = opts.getLocaleMessages(lang);
    if (!messages) return false;
    const keys = Object.keys(messages);
    if (keys.length === 0) return false;

    const prefixes: string[] = [];
    for (const mod of mods) {
      const modPrefixes = opts.declMap.modules[mod]?.prefixes ?? [];
      prefixes.push(...modPrefixes);
    }
    if (prefixes.length === 0) return false;

    return prefixes.every((p) => keys.some((k) => k === p || k.startsWith(`${p}.`)));
  }

  async function ensureForPath(pathname: string, lang: string = opts.getLocale()): Promise<void> {
    if (isPathMerged(pathname, lang)) return;
    const mods = matchModules(pathname);
    const chunks = await Promise.all(mods.map((mod) => opts.fetchBucket(mod, lang)));
    for (const chunk of chunks) {
      opts.mergeLocale(lang, chunk);
    }
  }

  return { matchModules, isPathMerged, ensureForPath };
}
