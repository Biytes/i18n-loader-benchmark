import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

/**
 * 内部工具函数，供 CLI 胶水代码使用，签名不保证长期稳定
 */
export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

export function writeJsonPretty(path: string, data: unknown, indent = 2): void {
  writeFileSync(path, JSON.stringify(data, null, indent));
}

export function writeJsonMinified(path: string, data: unknown): void {
  writeFileSync(path, JSON.stringify(data));
}

export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true });
}

export function cleanDir(path: string): void {
  rmSync(path, { recursive: true, force: true });
}
