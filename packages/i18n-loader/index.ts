import { i18nLoader, loadFallbackLocales, switchLocaleWhenReady } from "./src/i18nLoader";
import { groupFallbackByFile } from "./src/i18nFallback";
import { createSessionPreloader } from "./src/i18nUtils";
import { createLocalePackCache, createThirdLocaleLoader } from "./src/thirdLocale";
import { createModuleLoader } from "./src/moduleLoader";
import { createBucketResolver, createMissingHandler } from "./src/missingHandler";
import { createLocalBucketRuntime } from "./src/localBucketRuntime";
import { createCoreMessageFilter, createSyncSnapshot } from "./src/syncSnapshot";
import { createLocaleSession, isLoadSucceeded } from "./src/localeSession";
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

export type { LocalePackCache, ThirdLocaleLoaderOptions } from "./src/thirdLocale";

export type {
  SyncSnapshot,
  SyncSnapshotOptions,
  SyncSnapshotStorage,
} from "./src/syncSnapshot";

export type {
  HydrateOptions,
  LocaleSession,
  LocaleSessionOptions,
  PrepareLocaleOptions,
  SwitchLocaleOptions,
} from "./src/localeSession";

export {
  createBucketResolver,
  createCoreMessageFilter,
  createLocalBucketRuntime,
  createLocalePackCache,
  createLocaleSession,
  createMissingHandler,
  createModuleLoader,
  createSessionPreloader,
  createSyncSnapshot,
  createThirdLocaleLoader,
  groupFallbackByFile,
  i18nLoader,
  isLoadSucceeded,
  loadFallbackLocales,
  switchLocaleWhenReady,
  getCache,
  setCache,
  clearCache,
  closeDB,
  closeAllDB,
};
