import { i18nLoader } from "./i18nLoader";
import type { I18nLoaderOptions } from "../types";
import type { ModuleDef, ModulesMap } from "./tools/splitter";

/**
 * 按模块加载 i18n 词条的工厂。
 *
 * **机制与策略分离**：这里只提供「确保这些模块的词条到位」这一个幂等动作，
 * 什么时候调完全由项目决定 —— 路由守卫里 await、首屏完 requestIdleCallback 预热、
 * 重型弹窗 setup 里按需拉、hover 导航时预测性加载，都行。
 * 声明表里的 routes 只是一份现成的「路由→模块」映射，用不用你说了算。
 *
 * 封的是三件每个接入方都要重写、且写错会出线上事故的事：
 *   · cacheKey 约定    —— 各家自己拼容易不一致，一不一致缓存就互相覆盖
 *   · 小语种成对加载    —— 不拉 fallback 那份，缺翻译的 key 直接渲染成裸 key
 *   · 已完成 memo      —— 不做的话每次调用都白跑一趟版本查询
 */

export interface ModuleLoaderConfig<M extends string = string> {
  map: ModulesMap & { modules: Record<M, ModuleDef> };
  /** 每次读当前语言，不是快照 —— 切语言后无需重建 loader */
  locale: () => string;
  /**
   * 兜底语言。设了它，加载目标语言模块时会同时拉这一份。
   * 小语种翻译常年不全（实测 kk 覆盖率 43.3%），不成对拉就会渲染裸 key。
   */
  fallbackLocale?: string;
  /** 除 language / cacheKey 外的全部 i18nLoader 参数，这两个由本工厂接管 */
  loaderOptions: Omit<I18nLoaderOptions, "language" | "cacheKey">;
  /** 缓存键生成，默认 `${locale}__${mod}` */
  cacheKeyOf?: (locale: string, mod: string) => string;
}

export interface ModuleLoader<M extends string = string> {
  /** 确保这些模块的词条到位。幂等，已加载的直接跳过 */
  ensure(mods: ReadonlyArray<M | (string & {})>): Promise<void>;
  /** 按路径解析出模块并加载 */
  ensureByPath(path: string): Promise<void>;
  /** 纯函数：这个路径需要哪些模块（含 coreModule）。不触发任何加载 */
  resolveByPath(path: string): string[];
  /** 已加载的 `locale::module` 列表 */
  loaded(): string[];
  /** 清空 memo。仅用于测试或强制重载 */
  reset(): void;
}

export function createModuleLoader<M extends string = string>(
  cfg: ModuleLoaderConfig<M>
): ModuleLoader<M> {
  const cacheKeyOf =
    cfg.cacheKeyOf ?? ((locale: string, mod: string) => `${locale}__${mod}`);

  /** `locale::module` -> 已成功加载。in-flight 去重在 i18nLoader 内部，这里只管已完成 */
  const done = new Set<string>();

  // 路由正则预编译。非法正则不该让整个 loader 崩掉 —— lintModulesMap 会在构建期抓它
  const routeMatchers: Array<[string, RegExp]> = [];
  for (const [mod, def] of Object.entries(cfg.map.modules) as Array<[string, ModuleDef]>) {
    if (!def.routes) continue;
    try {
      routeMatchers.push([mod, new RegExp(def.routes)]);
    } catch {
      // 静默跳过：构建期的 lint 才是报这个错的地方
    }
  }

  async function loadOne(mod: string, locale: string): Promise<void> {
    const memoKey = `${locale}::${mod}`;
    if (done.has(memoKey)) return;

    const res = await i18nLoader({
      ...cfg.loaderOptions,
      language: locale,
      cacheKey: cacheKeyOf(locale, mod),
    } as I18nLoaderOptions);

    // i18nLoader 彻底失败时不 reject，而是 resolve 一个空包（version=-1）。
    // 空包绝不能入 memo，否则一次网络抖动就把这个模块永久标记成「已加载」，再也不重试
    if (Object.keys(res?.data ?? {}).length > 0) done.add(memoKey);
  }

  async function ensureOne(mod: string): Promise<void> {
    const locale = cfg.locale();
    const tasks = [loadOne(mod, locale)];
    if (cfg.fallbackLocale && cfg.fallbackLocale !== locale) {
      tasks.push(loadOne(mod, cfg.fallbackLocale));
    }
    // allSettled：兜底那份挂了不该阻塞主语言，反之亦然
    await Promise.allSettled(tasks);
  }

  return {
    ensure(mods) {
      return Promise.all([...new Set(mods as string[])].map(ensureOne)).then(() => undefined);
    },
    ensureByPath(path) {
      return this.ensure(this.resolveByPath(path));
    },
    resolveByPath(path) {
      const hit = routeMatchers.filter(([, re]) => re.test(path)).map(([mod]) => mod);
      return [cfg.map.coreModule, ...hit];
    },
    loaded() {
      return [...done];
    },
    reset() {
      done.clear();
    },
  };
}
