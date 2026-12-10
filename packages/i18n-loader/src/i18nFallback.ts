import type { I18nLoaderOptions } from "../types";

/**
 * 把 import.meta.glob 结果按【文件名】分组成 fallbackLocales。
 *
 * ⚠️ fallbackLocales 的 key 必须是文件名格式（en / zh-CN / vn / my），不是 locale key
 * （en_US / zh_CN / vi / ms）—— i18nLoader 内部拿传入的 language 参数直接查表。
 * 曾有宿主把 key 反向映射成 locale key，导致 6 个 key≠文件名的语言 fallback 静默失效、
 * CDN 再挂就切不动语言（TASK-101）。本 helper 按 glob 路径的文件名分组，把这个坑封死。
 *
 * @param glob import.meta.glob('./modules/core/*.json') 的结果（glob 是编译期语法，留宿主）
 */
export function groupFallbackByFile(
  glob: Record<string, () => Promise<unknown>>
): Record<string, Array<() => Promise<Record<string, any>>>> {
  const result: Record<string, Array<() => Promise<any>>> = {};
  for (const [path, loader] of Object.entries(glob)) {
    const fileName = path.split("/").pop()!.split(".").shift()!;
    (result[fileName] ??= []).push(loader);
  }
  return result;
}

/**
 * 加载回退 locale 数据
 * @param language 语言
 * @param fallbackLocales 回退 locale 数据
 * @param mergeLocale 合并 locale 数据
 * @returns 回退数据结果
 */
export async function loadFallbackLocales(
  language: string,
  fallbackLocales: I18nLoaderOptions["fallbackLocales"],
  mergeLocale: I18nLoaderOptions["mergeLocale"]
): Promise<{
  language: string;
  version: number;
  data: Record<string, any>;
}> {
  const fallbackList: Array<() => Promise<Record<string, any>>> =
    fallbackLocales[language] || [];

  let result: Record<string, any> = {};

  for (const fn of fallbackList) {
    try {
      const res = await fn();
      const data = res?.default || res || {};
      result = {
        ...result,
        ...data,
      };
      mergeLocale?.(language, data);
    } catch (error) {
      console.warn(`Failed to load fallback locale for ${language}:`, error);
    }
  }
  
  return {
    language,
    version: -1,
    data: result,
  };
}

/**
 * 检查是否有可用的回退数据
 * @param language 语言
 * @param fallbackLocales 回退 locale 数据
 * @returns 是否有可用的回退数据
 */
export function hasFallbackData(
  language: string,
  fallbackLocales: I18nLoaderOptions["fallbackLocales"]
): boolean {
  const fallbackList = fallbackLocales[language] || [];
  return fallbackList.length > 0;
}

/**
 * 获取支持的语言列表
 * @param fallbackLocales 回退 locale 数据
 * @returns 支持的语言列表
 */
export function getSupportedLanguages(
  fallbackLocales: I18nLoaderOptions["fallbackLocales"]
): string[] {
  return Object.keys(fallbackLocales);
}
