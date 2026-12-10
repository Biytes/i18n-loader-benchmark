import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { splitLocale } from './tools/splitter';
import { buildLivePrefixes, buildManifest, buildPrefixMap } from './tools/manifest';
import { writeJsonMinified, writeJsonPretty } from './tools/io';
import type { ModulesMap, SplitResult } from './tools/splitter';

/**
 * vite 插件：把「词条切桶」挂进构建管线，dev 冷启动与 build 前自动执行。
 *
 * 取代宿主自己维护 split 胶水脚本 + 在 gen-i18n 里挂钩的做法 —— 那套每个宿主
 * 要抄一遍且两条路径（dev / build）都得记得接。插件化后宿主只在 vite 配置里加一行。
 *
 * 产物落在 outDir（默认 <langDir>/../modules），应 gitignore —— 它是构建期生成物，
 * 与词条 json 同策略。宿主源码里的静态 import（core）与懒 glob 依赖它在 vite
 * 模块解析前就位，所以挂在 config 阶段同步执行。
 */
export interface I18nBucketsPluginOptions {
  /** 声明表路径（相对 vite root 或绝对），如 '../../i18n/modules.web-portal.json' */
  declPath: string;
  /** 平台词条目录（含 en.json / zh-CN.json …），如 'src/lang/json' */
  langDir: string;
  /** 产物目录，默认 join(langDir, '../modules') */
  outDir?: string;
  /** 词条目录不存在时的提示（通常是要先跑拉取脚本） */
  missingLangHint?: string;
}

/** 形状对齐 vite Plugin，不 import vite 类型 —— 避免把 vite 变成运行时依赖 */
interface PluginShape {
  name: string;
  config: (config: { root?: string }) => void;
}

export function i18nBucketsPlugin(opts: I18nBucketsPluginOptions): PluginShape {
  return {
    name: 'i18n-buckets',
    config(config) {
      const root = config.root ?? process.cwd();
      const declPath = resolve(root, opts.declPath);
      const langDir = resolve(root, opts.langDir);
      const outDir = opts.outDir ? resolve(root, opts.outDir) : join(langDir, '../modules');
      if (!existsSync(declPath)) throw new Error(`[i18n-buckets] 声明表不存在: ${declPath}`);
      if (!existsSync(langDir)) {
        throw new Error(
          `[i18n-buckets] 词条目录不存在: ${langDir}${opts.missingLangHint ? `\n  ${opts.missingLangHint}` : ''}`
        );
      }

      const map = JSON.parse(readFileSync(declPath, 'utf8')) as ModulesMap & { app?: string };
      const locales = map.emitLocales.includes('all')
        ? readdirSync(langDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
        : map.emitLocales;

      rmSync(outDir, { recursive: true, force: true });
      mkdirSync(outDir, { recursive: true });

      const gzSize = (obj: Record<string, string>) =>
        gzipSync(Buffer.from(JSON.stringify(obj), 'utf8')).length / 1024;

      const results: Record<string, SplitResult> = {};
      for (const loc of locales) {
        const full = JSON.parse(readFileSync(join(langDir, `${loc}.json`), 'utf8')) as Record<string, string>;
        const result = splitLocale(full, map); // strict 默认开：声明表有错直接 fail build
        results[loc] = result;
        for (const [mod, bucket] of Object.entries(result.buckets)) {
          mkdirSync(join(outDir, mod), { recursive: true });
          writeJsonMinified(join(outDir, mod, `${loc}.json`), bucket);
        }
      }

      const first = locales[0];
      writeJsonPretty(
        join(outDir, '_manifest.json'),
        buildManifest({ app: map.app ?? 'app', generatedFrom: declPath, results, map, gzSize }),
        1
      );
      writeJsonMinified(join(outDir, '_prefixMap.json'), buildPrefixMap(results[first].owner));
      writeJsonMinified(join(outDir, '_livePrefixes.json'), buildLivePrefixes(results, map));

      console.log(`[i18n-buckets] ✓ ${locales.length} 语种 × ${Object.keys(map.modules).length + 1} 桶 → ${outDir}`);
    },
  };
}
