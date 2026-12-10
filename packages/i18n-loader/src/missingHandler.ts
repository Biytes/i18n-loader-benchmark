import type { ModuleLoader } from './moduleLoader';
import type { PrefixMapArtifact } from './tools/manifest';

/**
 * missing-key 自愈：vue-i18n 渲染到一个不存在的 key 时，反查它归哪个桶、
 * 补拉那个桶，词条到达后 vue-i18n 响应式自动重渲染。
 *
 * 为什么它是必需项而不是可选项：动态拼接的 key（t(`wallet.${type}.title`)）
 * 构建期静态扫描抓不到 —— 声明表切错桶、或路由守卫没拉到，用户看到的就是裸 key。
 * 这是整个按需加载方案唯一的硬风险点，missing handler 是它的兜底。
 *
 * 同时它是**验证切分规则召回率的唯一真实来源**：onMiss 上报的数据比任何
 * 静态分析都准。灰度期看 miss 率，降到接近 0 再全量。
 */

/**
 * key → 模块的反查函数。与构建期 makeBucketOf 同一套段边界语义
 * （wallet 命中 wallet.home.x，不命中 walletEarn.x）。
 *
 * 输入就是构建产物 _prefixMap.json（{maxSeg, map}）。也兼容旧的扁平形状
 * （此时按单段匹配，与旧行为一致）。
 */
export function createBucketResolver(
  prefixMap: PrefixMapArtifact | Record<string, string>
): (key: string) => string | null {
  const isArtifact = typeof (prefixMap as PrefixMapArtifact).maxSeg === 'number';
  const maxSeg = isArtifact ? (prefixMap as PrefixMapArtifact).maxSeg : 1;
  const map = isArtifact
    ? (prefixMap as PrefixMapArtifact).map
    : (prefixMap as Record<string, string>);

  return (key: string) => {
    const seg = key.split('.');
    for (let i = Math.min(seg.length, maxSeg); i > 0; i--) {
      const mod = map[seg.slice(0, i).join('.')];
      if (mod) return mod;
    }
    return null; // 未认领 —— 它属于 core，而 core 常驻，缺了说明是真缺翻译
  };
}

export interface MissingHandlerOptions {
  resolver: (key: string) => string | null;
  loader: Pick<ModuleLoader, 'ensure' | 'loaded'>;
  /**
   * 每次 miss 都会调（含补桶后仍缺的）。拿它上报 —— 这是验证切分召回率的唯一真实数据。
   * bucket 为 null 表示 key 未被任何前缀认领（真缺翻译或 key 写错）。
   */
  onMiss?: (key: string, locale: string, bucket: string | null) => void;
}

/**
 * 生成 vue-i18n 的 missing 回调。
 *
 * ```ts
 * const i18n = createI18n({
 *   missing: createMissingHandler({
 *     resolver: createBucketResolver(prefixMap),
 *     loader: i18nModules,
 *     onMiss: (key, locale, bucket) => report({ key, locale, bucket }),
 *   }),
 * })
 * ```
 *
 * 行为约束：
 * - 补桶是 fire-and-forget：missing 回调是同步的，等不了网络。到达后
 *   mergeLocaleMessage 触发响应式重渲染，那一帧起就是正常文案
 * - 同一 (locale, bucket) 只补一次：loader.ensure 本身幂等，但这里再挡一层，
 *   避免一屏 20 个 miss key 打出 20 次 ensure 调用的开销
 * - 返回 key 本身：补载完成前先渲染 key，好过渲染空白（与 vue-i18n 默认一致）
 */
export function createMissingHandler(opts: MissingHandlerOptions) {
  const { resolver, loader, onMiss } = opts;
  const attempted = new Set<string>();

  return (locale: string, key: string): string => {
    const bucket = resolver(key);

    if (bucket) {
      const attemptKey = `${locale}::${bucket}`;
      if (!attempted.has(attemptKey)) {
        attempted.add(attemptKey);
        // 不 await：missing 回调是同步的。失败不重试由这里管 ——
        // loader 对空包不入 memo，下一个 miss key 撞到同桶时 loader 会再试，
        // 但本 handler 的 attempted 挡住了同桶重复触发；所以失败后要放行重试：
        void Promise.resolve(loader.ensure([bucket])).catch(() => {
          attempted.delete(attemptKey);
        });
      }
    }

    onMiss?.(key, locale, bucket);
    return key;
  };
}
