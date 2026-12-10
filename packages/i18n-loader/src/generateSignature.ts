
import { HmacSHA256 } from 'crypto-es';

/**
 * 生成HMAC-SHA256签名
 * @param params 待签名参数（会按key排序）
 * @param secretKey 签名密钥，默认使用环境变量SECRET_KEY
 * @returns 签名结果和原始消息
 */
function generateSignature(params: Record<string, string | number | null>, secretKey: string = 'shared-secret') {
  const message = Object.keys(params)
    .sort()
    .map(key => `${key}=${params[key]}`)
    .join("&");
  
  const signature = HmacSHA256(message, secretKey).toString();
  
  return {
    signature,
    message
  };
}

export { generateSignature } 