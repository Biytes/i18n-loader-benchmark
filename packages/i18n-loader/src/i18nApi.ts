
import axios from "axios";
import type { I18nRequestOptions, I18nCdnRequestOptions, I18nOptions } from "../types";
import { generateSignature } from "./generateSignature";


/**
 * 获取运行时当前域名（仅在浏览器环境可用），否则回退到默认值
 */
export function getRuntimeOrigin(): string {
  if (typeof window !== 'undefined' && window.location && window.location.origin) {
    return window.location.origin;
  }
  return '';
}

/**
 * 创建带超时的请求
 * @param timeout 超时时间
 * @returns 取消令牌源
 */
function createTimeoutRequest(timeout: number) {
  const source = axios.CancelToken.source();
  const timeoutId = setTimeout(() => {
    source.cancel(`Request timed out after ${timeout}ms`);
  }, timeout);
  
  return { source, timeoutId };
}

/**
 * 处理请求错误
 * @param err 错误对象
 * @param retryCount 当前重试次数
 * @param maxRetries 最大重试次数
 * @returns 是否应该重试
 */
function handleRequestError(err: any, retryCount: number, maxRetries: number): boolean {
  console.error(`i18n Request Error (attempt ${retryCount + 1}/${maxRetries}):`, err);
  
  // 如果是取消请求，不重试
  if (axios.isCancel(err)) {
    return false;
  }
  
  // 如果是最后一次重试，不重试
  if (retryCount === maxRetries - 1) {
    return false;
  }
  
  return true;
}

/**
 * 延迟函数
 * @param ms 延迟毫秒数
 */
function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
/**
 * 请求 i18n message 接口
 * @param options 请求选项
 * @returns 返回 i18n 内容和版本信息
 */
export async function requestI18nMessage(options: I18nRequestOptions): Promise<{
  content: Record<string, string>;
  version: number | string;
}> {
  const requestRetries = options?.requestRetries || 3;
  const requestTimeout = options?.requestTimeout || 5000;
  const requestBaseUrl = options?.requestBaseUrl || getRuntimeOrigin();
  const openDraft = options?.openDraft || false;
  const brand = options?.brand;
  const downloadI18nUrl = options?.downloadI18nUrl || `/hgw/msg-center-client-business/business/i18n/downloadI18n/${openDraft ? "test" : "release"}`;
  
  const params = {
    projectName: options?.project,
    languageCode: options?.language,
    timestamp: Date.now(),
    brand,
    latestVersion: options?.version || null,
  };

  const signature = generateSignature(params, options?.requestSecretKey);
  const newParams = { ...params, signature: signature?.signature };

  const url = `${requestBaseUrl}${downloadI18nUrl}`;

  for (let i = 0; i < requestRetries; i++) {
    const { source, timeoutId } = createTimeoutRequest(requestTimeout);
    
    try {
      const response = await axios.post(url, newParams, {
        cancelToken: source.token,
        headers: { product: brand },
      });

      clearTimeout(timeoutId);
      options?.showLog && console.log("🌟 i18n message response => ", response, response?.data);
      
      // 报错时 HTTP 仍是 200：业务报错 code=1、网关层报错 code=404/500；词条是扁平 string map，不会有数字 code
      if (typeof response?.data?.code === 'number') {
        throw { type: "InterfaceError", ...response.data };
      }

      return {
        content: response?.data && typeof response?.data === 'string' ? JSON.parse(response.data) : response?.data,
        version: response?.headers?.latestversion || response?.headers?.etag,
      };
    } catch (err) {
      clearTimeout(timeoutId);
      
      if (!handleRequestError(err, i, requestRetries)) {
        throw err;
      }
      
      // 指数退避重试
      await delay(1000 * Math.pow(2, i));
    }
  }
  
  // This should never be reached due to the throw in the catch block, but TypeScript needs it
  throw new Error('All retry attempts failed');
}
  
  
/**
 * 请求最新版本号接口
 * @param options 请求选项
 * @returns 返回文件路径和版本信息
 */
export async function requestLatestVersionInfo(options: I18nRequestOptions): Promise<{
  filePath: string;
  version: number | string;
  isUpdated: boolean;
}> {
  const requestRetries = options?.requestRetries || 2;
  const requestTimeout = options?.requestTimeout || 5000;
  const requestBaseUrl = options?.requestBaseUrl || getRuntimeOrigin();
  const brand = options?.brand;
  const version = options?.version;
  const getLatestVersionInfoUrl = options?.getLatestVersionInfoUrl || `/hgw/msg-center-client-business/business/i18n/getLatestVersionInfo`;
  
  const params = {
    projectName: options?.project,
    languageCode: options?.language,
    timestamp: Date.now(),
    brand,
    latestVersion: options?.version || null,
  };

  const signature = generateSignature(params, options?.requestSecretKey);
  const newParams = { ...params, signature: signature?.signature };

  const url = `${requestBaseUrl}${getLatestVersionInfoUrl}`;

  for (let i = 0; i < requestRetries; i++) {
    const { source, timeoutId } = createTimeoutRequest(requestTimeout);
    
    try {
      const response = await axios.get(url, {
        params: newParams,
        cancelToken: source.token,
        headers: { product: brand },
        // latestVersion 是雪花ID（超过 Number.MAX_SAFE_INTEGER），JSON.parse 会丢精度
        // ponytail: 单字段正则，多字段溢出时换 json-bigint
        transformResponse: [(data: string) =>
          JSON.parse(data.replace(/("latestVersion"\s*:\s*)(\d{16,})/g, '$1"$2"'))
        ],
      });

      clearTimeout(timeoutId);
      options?.showLog && console.log("🌟 version info response => ", response);
      
      if (response?.data?.code !== 200) {
        throw { type: "InterfaceError", ...response.data };
      }

      const latestVersion = response?.data?.data?.latestVersion;
      const isUpdated = latestVersion !== version;
      options?.showLog && console.log('latestVersion => ', latestVersion, version)

      return {
        filePath: response?.data?.data?.i18nS3Url,
        version: latestVersion,
        isUpdated,
      };
    } catch (err) {
      clearTimeout(timeoutId);
      
      if (!handleRequestError(err, i, requestRetries)) {
        throw err;
      }
      
      await delay(1000 * (i + 1));
    }
  }
  
  // This should never be reached due to the throw in the catch block, but TypeScript needs it
  throw new Error('All retry attempts failed');
}
  
/**
 * 通过 CDN 链接获取 json 语言
 * @param options CDN 请求选项
 * @returns 返回 JSON 字符串内容
 */
export async function requestCdnI18nMessage(options: I18nCdnRequestOptions): Promise<string> {
  const cdnRequestRetries = options?.cdnRequestRetries || 2;
  const cdnRequestTimeout = options?.cdnRequestTimeout || 5000;
  const cdnRequestBaseUrl = options?.cdnRequestBaseUrl || getRuntimeOrigin();
  const filePath = options?.filePath || ''

  if (!cdnRequestBaseUrl) {
    throw new Error("cdnRequestBaseUrl is required");
  }

  if (!filePath) {
    throw new Error("CDN filePath is required");
  }

  const url = `${cdnRequestBaseUrl}/${filePath}`;

  for (let i = 0; i < cdnRequestRetries; i++) {
    const { source, timeoutId } = createTimeoutRequest(cdnRequestTimeout);
    
    try {
      const response = await axios.get(url, {
        cancelToken: source.token,
      });

      clearTimeout(timeoutId);
      options?.showLog && console.log("🌟 CDN response => ", response);
      
      if (response?.status !== 200) {
        throw { type: "InterfaceError", ...response.data };
      }

      return response?.data;
    } catch (err) {
      clearTimeout(timeoutId);
      
      if (!handleRequestError(err, i, cdnRequestRetries)) {
        throw err;
      }
      
      await delay(1000 * (i + 1));
    }
  }
  
  // This should never be reached due to the throw in the catch block, but TypeScript needs it
  throw new Error('All retry attempts failed');
}
  
/**
 * 默认请求获取语言内容
 * @param options 请求选项
 * @returns 返回语言内容和版本信息
 */
export async function defaultRequest(options: I18nOptions): Promise<{
  content: Record<string, string>;
  version: number | string;
} | boolean> {
  try {
    // 先获取版本信息
    const versionInfo = await requestLatestVersionInfo(options);
    options?.showLog && console.log('versionInfo => ', versionInfo)
    if (!versionInfo?.isUpdated) return false;
    
    // 然后通过 CDN 获取内容
    const content = await requestCdnI18nMessage({
      cdnRequestRetries: options?.cdnRequestRetries,
      cdnRequestTimeout: options?.cdnRequestTimeout,
      cdnRequestBaseUrl: options?.cdnRequestBaseUrl,
      filePath: versionInfo.filePath
    });
    
    return {
      content: typeof content === 'string' ? JSON.parse(content) : content,
      version: versionInfo.version,
    };
  } catch (error) {
    console.error('Default request failed, falling back to direct API call:', error);
    
    // 如果 CDN 请求失败，回退到直接 API 调用
    return await requestI18nMessage(options);
  }
}
