import { defineBuildConfig } from 'unbuild'
import { buildConfig } from '../../scripts/build-config.mjs';

const configs = buildConfig({ packageName: 'i18nLoader' });
const baseConfig = Array.isArray(configs) ? configs[0] : configs;

const extendedConfig = {
    ...baseConfig,
    entries: [
        { input: './index', outDir: 'dist' },
        { input: './src/tools/index.ts', outDir: 'dist/tools' },
        { input: './src/monitor.ts', outDir: 'dist' },
        { input: './src/vue.ts', outDir: 'dist' },
        { input: './src/vitePlugin.ts', outDir: 'dist' },
    ],
}

export default defineBuildConfig(extendedConfig as any);
