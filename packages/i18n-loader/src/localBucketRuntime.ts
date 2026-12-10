import { createBucketResolver, createMissingHandler } from './missingHandler';
import type { PrefixMapArtifact } from './tools/manifest';

/**
 * 本地桶运行时：非 core 桶走「构建产物 chunk 按需加载」的整套宿主逻辑。
 *
 * 背景：`createModuleLoader` 按「桶走网络」设计，但真实宿主（host-app web-portal）的桶数据
 * 只存在于构建产物（平台接口只有整语言维度），于是宿主手写了 ~130 行平行胶水。
 * 本模块把那份在 web-portal 上验证过的实现收编进包 —— 幂等三本账、小语种成对加载、
 * 切语言预拉（含路由桶）、miss 上报过滤，宿主从此只提供无法下沉的「本地事实」。
 *
 * 不能替宿主做的三件事（构建期语法/实例归属，只能作为配置传入）：
 *   files    import.meta.glob(modules/<bucket>/<lang>.json 通配) —— vite 编译期语法，必须写在宿主源码里
 *   merge    往哪个 i18n 实例的哪张表 merge（可建 runtime 后用 bindMerge 迟绑定，解宿主循环依赖）
 *   declMap  声明表（routes 正则供路由守卫 ensureForPath / 切语言预拉反查「当前页面在用哪个桶」）
 *
 * localeToFile 有中性默认（原样返回 locale key）；currentLocale 必传 —— 实例挂在哪
 * 是宿主的事，包不替它假设。
 */

interface BucketFiles {
  [path: string]: () => Promise<{ default?: Record<string, string> } & Record<string, unknown>>;
}

export interface LocalBucketRuntimeOptions {
  /** 宿主源码里的 import.meta.glob(modules/<bucket>/<lang>.json 通配) 结果，懒 glob */
  files: BucketFiles;
  /** 构建产物 _prefixMap.json（{maxSeg, map}，兼容旧扁平形状） */
  prefixMap: PrefixMapArtifact | Record<string, string>;
  /** 声明表 modules.<app>.json。routes 正则是切语言预拉的关键来源 */
  declMap?: {
    coreModule?: string;
    modules: Record<string, { routes?: string | null; prefixes?: string[] }>;
  };
  /**
   * 构建期产物 _livePrefixes.json（{ [module]: string[] }），由 i18nBucketsPlugin 自动生成。
   * 供 isPathMerged() 按实际落地前缀判定业务桶是否已全量在表；未传时退回 declMap.modules[mod].prefixes。
   */
  livePrefixes?: Record<string, string[]>;
  /**
   * 读取指定语种当前已合并进 i18n 实例的词条表（供 isPathMerged() 查真值）。
   */
  getLocaleMessages?: (localeKey: string) => Record<string, unknown> | undefined;
  /**
   * 桶词条 merge 进 vue-i18n：mergeLocaleKey 是 locale key（en_US），词条是哪个语言的就进哪张表。
   * 可不传、建完 runtime 后用 bindMerge() 迟绑定（宿主常见循环依赖：i18n 实例要 missing，missing 要 runtime，
   * runtime 要实例的 merge）。绑定前到达的词条会暂存，绑定时一次性 flush，不丢。
   */
  merge?: (mergeLocaleKey: string, data: Record<string, string>) => void;
  /**
   * 当前 locale key（en_US / zh_CN），每次调用时读。
   * 必传：i18n 实例挂在哪、locale 怎么读是宿主的事，包不替它假设（曾默认读
   * window.i18nInstance —— 那是 @demo/third-i18n 的挂载约定，不该烧进通用包）
   */
  currentLocale: () => string;
  /** locale key → 产物文件名（en_US → en）。默认原样返回（产物按 locale key 命名时零配置） */
  localeToFile?: (localeKey: string) => string;
  /**
   * 兜底语言的 locale key 与文件名。小语种翻译不全（实测 kk 覆盖率 43%），
   * 加载任何桶时同时拉这一份，缺的 key 由 vue-i18n fallbackLocale 链落过去。
   * 默认 en / en_US；显式传 null 关闭成对加载。
   */
  fallback?: { file: string; localeKey: string } | null;
  /** miss 上报（已做非 key 串过滤与会话级去重）。bucket=null 表示未认领 */
  onMiss?: (key: string, locale: string, bucket: string | null) => void;
  /** DEV 日志开关，默认关。宿主传 import.meta.env.DEV */
  debug?: boolean;
}

export interface LocalBucketRuntime {
  /** vue-i18n 的 missing 选项：反查归属桶 → 补拉本地 chunk → 响应式重渲染 */
  missing: (locale: string, key: string) => string;
  /** 迟绑定 merge（options 未传 merge 时用）。绑定时 flush 暂存词条 */
  bindMerge(fn: (mergeLocaleKey: string, data: Record<string, string>) => void): void;
  /** 拉一个桶（含成对兜底）。幂等：已加载/在途/无产物都安全 */
  ensure(buckets: string[]): Promise<void>;
  /**
   * 路由守卫用：按声明表 routes 正则匹配 path 命中的桶并 await 就位，消除冷缓存首帧裸 key。
   * fail-open：超时/失败照样 resolve（miss 自愈兜底）—— 断网不卡路由导航；可选指定目标语种
   */
  ensureForPath(path: string, timeoutMs?: number, localeKey?: string): Promise<void>;
  /**
   * 判断 path 命中的业务桶词条是否已全量在当前语种（或指定 localeKey）词条表里：
   * 命中时路由守卫可跳过本地桶 chunk 加载（热缓存 0 业务桶快路径）；无业务桶的路由恒返回 true。
   */
  isPathMerged(path: string, localeKey?: string): boolean;
  /**
   * 切语言预拉：**core + 当前路由命中桶**，按目标语言就位后再切 locale，消除裸 key 窗口。
   * 不含历史访问过的桶 —— 并发只与当前页面有关，不随访问深度增长。
   * 已离开的页面回访时由 ensureForPath 拉；任一失败不阻塞（保底退回 miss 自愈）
   */
  preloadLocale(targetLocaleKey: string): Promise<void>;
  /** 已成功加载的 `${file}::${bucket}` 列表 */
  loaded(): string[];
}

/** 活动名等运营自由文本惯用 t(串) 吃 fallback 原样显示 —— 不是 key，不进 miss 报告 */
const looksLikeKey = (k: string): boolean => k.includes('.') && !/[\s\p{Script=Han}]/u.test(k);

export function createLocalBucketRuntime(opts: LocalBucketRuntimeOptions): LocalBucketRuntime {
  const {
    files, prefixMap, declMap, livePrefixes, getLocaleMessages,
    currentLocale,
    localeToFile = (l: string) => l,
    fallback = { file: 'en', localeKey: 'en_US' },
    onMiss, debug = false,
  } = opts;

  // merge 迟绑定：绑定前到达的词条暂存，绑定时 flush —— 不因宿主初始化时序丢词条
  let mergeFn = opts.merge ?? null;
  const pendingMerges: Array<[string, Record<string, string>]> = [];
  const merge = (localeKey: string, data: Record<string, string>): void => {
    if (mergeFn) mergeFn(localeKey, data);
    else pendingMerges.push([localeKey, data]);
  };

  const loaded = new Set<string>();
  const inFlight = new Map<string, Promise<void>>();

  const routeBuckets: Array<[string, RegExp]> = [];
  for (const [mod, def] of Object.entries(declMap?.modules ?? {})) {
    if (!def.routes) continue;
    try {
      routeBuckets.push([mod, new RegExp(def.routes)]);
    } catch {
      /* 坏正则由构建期 lintModulesMap 报，这里静默跳过 */
    }
  }

  function loadBucket(file: string, bucket: string, mergeLocaleKey: string): Promise<void> {
    const key = `${file}::${bucket}`;
    if (loaded.has(key)) return Promise.resolve();
    const existing = inFlight.get(key);
    if (existing != null) return existing;

    const loader = files[`./modules/${bucket}/${file}.json`];
    if (!loader) {
      if (debug) console.info(`[i18n-bucket] ⊘ ${bucket}/${file} 无产物（小语种翻译不全时正常）`);
      return Promise.resolve();
    }

    const t0 = Date.now();
    const p = loader()
      .then((mod) => {
        const data = (mod.default ?? mod) as Record<string, string>;
        const n = Object.keys(data).length;
        // 空包不入 loaded：一次网络抖动不能把桶永久标记成"已加载"
        if (n > 0) {
          merge(mergeLocaleKey, data);
          loaded.add(key);
          if (debug)
            console.info(`[i18n-bucket] ✓ ${bucket}/${file}.json → merge 进 ${mergeLocaleKey} 表（${n} keys · ${Date.now() - t0}ms）`);
        }
      })
      .catch(() => {
        if (debug) console.warn(`[i18n-bucket] ✗ ${bucket}/${file} 加载失败，下次 miss 会重试`);
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, p);
    return p;
  }

  function ensureFor(buckets: string[], localeKey: string): Promise<void> {
    const file = localeToFile(localeKey);
    const tasks: Promise<void>[] = [];
    for (const b of new Set(buckets)) {
      tasks.push(loadBucket(file, b, localeKey));
      if (fallback && fallback.file !== file) tasks.push(loadBucket(fallback.file, b, fallback.localeKey));
    }
    return Promise.allSettled(tasks).then(() => undefined);
  }

  const seenMiss = new Set<string>();
  const missing = createMissingHandler({
    resolver: createBucketResolver(prefixMap),
    loader: {
      ensure: (buckets: string[]) => ensureFor(buckets, currentLocale()),
      loaded: () => [...loaded],
    },
    onMiss: (key, locale, bucket) => {
      if (!looksLikeKey(key)) return;
      const k = `${locale}::${key}`;
      if (seenMiss.has(k)) return;
      seenMiss.add(k);
      if (debug) console.warn(`[i18n-miss] ${locale} ${key} → ${bucket ?? '未认领(真缺翻译或key写错)'}`);
      onMiss?.(key, locale, bucket);
    },
  });

  return {
    missing,
    bindMerge(fn) {
      mergeFn = fn;
      while (pendingMerges.length > 0) {
        const [lk, data] = pendingMerges.shift()!;
        fn(lk, data);
      }
    },
    ensure: (buckets) => ensureFor(buckets, currentLocale()),
    ensureForPath(path, timeoutMs = 800, localeKey) {
      const buckets = routeBuckets.filter(([, re]) => re.test(path)).map(([mod]) => mod);
      if (buckets.length === 0) return Promise.resolve();
      return Promise.race([
        ensureFor(buckets, localeKey ?? currentLocale()),
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
      ]).catch(() => {
        // fail-open：不阻塞导航
      });
    },
    isPathMerged(path, localeKey) {
      const buckets = routeBuckets.filter(([, re]) => re.test(path)).map(([mod]) => mod);
      if (buckets.length === 0) return true;
      const prefixes = buckets.flatMap((mod) =>
        livePrefixes ? (livePrefixes[mod] ?? []) : (declMap?.modules?.[mod]?.prefixes ?? [])
      );
      if (prefixes.length === 0) return false;
      const targetLocale = localeKey ?? currentLocale();
      // 目标语言表与兜底语言表都要齐：小语种缺翻译的 key 靠兜底表渲染，
      // 只看目标表会在快照命中时跳过兜底桶，缺翻译的 key 首帧直出裸 key
      const tables = [targetLocale];
      if (fallback && fallback.localeKey !== targetLocale) tables.push(fallback.localeKey);
      return tables.every((locale) => {
        const messages = getLocaleMessages?.(locale);
        if (!messages) return false;
        const keys = Object.keys(messages);
        return prefixes.every((p) => keys.some((k) => k === p || k.startsWith(`${p}.`)));
      });
    },
    preloadLocale(targetLocaleKey) {
      // 只拉「此刻正在渲染」的桶 —— core + 当前路由命中桶。
      // 不拉 loaded 里的历史桶：那是「本 session 曾经拉过什么」的账本，只增不减，
      // 与「此刻页面在用什么」在切语言这一刻分叉。已离开页面的组件早已卸载，
      // 它的词条这一帧没有消费方；用户真切回去时路由守卫 ensureForPath 会拉，
      // 那是页面切换、本就有加载窗口。按历史拉会让并发随访问深度线性增长
      // （web-portal 逛全站 = 8 桶，实需 1 桶）。
      const buckets = new Set<string>([declMap?.coreModule ?? 'core']);
      if (typeof window !== 'undefined') {
        for (const [mod, re] of routeBuckets) {
          if (re.test(window.location.pathname)) buckets.add(mod);
        }
      }
      return ensureFor([...buckets], targetLocaleKey);
    },
    loaded: () => [...loaded],
  };
}
