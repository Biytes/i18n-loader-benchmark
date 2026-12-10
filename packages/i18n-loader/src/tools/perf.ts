import { gzipSync, brotliCompressSync } from 'node:zlib';

export interface ParseBenchResult {
  p50: number;
  p95: number;
}

/**
 * JSON.parse 耗时实测（主线程阻塞，首屏必付）
 */
export function benchParse(txt: string, runs = 40): ParseBenchResult {
  JSON.parse(txt); // 预热
  const ts: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    JSON.parse(txt);
    ts.push(performance.now() - t);
  }
  ts.sort((a, b) => a - b);
  return { p50: ts[Math.floor(runs * 0.5)], p95: ts[Math.floor(runs * 0.95)] };
}

export interface MemBenchResult {
  kb: number;
  n: number;
}

/**
 * 对象常驻内存实测
 */
export function benchMem(txt: string): MemBenchResult {
  (globalThis as any).gc?.();
  const before = process.memoryUsage().heapUsed;
  const keep = JSON.parse(txt);
  const after = process.memoryUsage().heapUsed;
  return { kb: (after - before) / 1024, n: Object.keys(keep).length };
}

/**
 * gzip 体积（KB），可作为 manifest.buildManifest 的 gzSize 依赖注入实现
 */
export function gzSize(input: string | Record<string, string>): number {
  const s = typeof input === 'string' ? input : JSON.stringify(input);
  return gzipSync(Buffer.from(s, 'utf8')).length / 1024;
}

/**
 * brotli 体积（KB）
 */
export function brotliSize(input: string | Record<string, string>): number {
  const s = typeof input === 'string' ? input : JSON.stringify(input);
  return brotliCompressSync(Buffer.from(s, 'utf8')).length / 1024;
}
