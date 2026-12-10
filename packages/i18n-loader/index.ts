import { i18nLoader, loadFallbackLocales, switchLocaleWhenReady } from "./src/i18nLoader";
import { groupFallbackByFile } from "./src/i18nFallback";
import { createSessionPreloader } from "./src/i18nUtils";
import { createThirdLocaleLoader } from "./src/thirdLocale";
import { createModuleLoader } from "./src/moduleLoader";
import { createBucketResolver, createMissingHandler } from "./src/missingHandler";
import { createLocalBucketRuntime } from "./src/localBucketRuntime";
import {
  getCache,
  setCache,
  clearCache,
  closeDB,
  closeAllDB,
} from "./src/i18nCache";

export type { ModuleLoader, ModuleLoaderConfig } from "./src/moduleLoader";

export type { MissingHandlerOptions } from "./src/missingHandler";

export type { LocalBucketRuntime, LocalBucketRuntimeOptions } from "./src/localBucketRuntime";

export type { ThirdLocaleLoaderOptions } from "./src/thirdLocale";

export {
  createBucketResolver,
  createLocalBucketRuntime,
  createMissingHandler,
  createModuleLoader,
  createSessionPreloader,
  createThirdLocaleLoader,
  groupFallbackByFile,
  i18nLoader,
  loadFallbackLocales,
  switchLocaleWhenReady,
  getCache,
  setCache,
  clearCache,
  closeDB,
  closeAllDB,
};
