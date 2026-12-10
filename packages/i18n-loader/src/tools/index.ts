export {
  buildOwnerIndex,
  buildGroupIndex,
  makeBucketOf,
  maxPrefixSegments,
  splitLocale,
  SplitIntegrityError,
} from './splitter';
export type { ModuleDef, ModulesMap, SplitResult, SplitOptions, HealthThresholds } from './splitter';

export { lintModulesMap, ModulesMapError } from './lint';
export type { ModulesMapIssue, IssueCode, IssueSeverity } from './lint';

export { buildLivePrefixes, buildManifest, buildPrefixMap } from './manifest';
export type { ModuleManifestEntry, ModuleMeta, I18nManifest, BuildManifestInput, PrefixMapArtifact, LivePrefixesArtifact } from './manifest';

export {
  compareBaselines,
  simulateRouteFirstLoad,
  computeRoiLadder,
  topUnclaimedPrefixes,
} from './analyzer';
export type {
  BaselineComparison,
  RouteFirstLoadResult,
  RoiStep,
  UnclaimedPrefixStat,
} from './analyzer';

export {
  SCOPE_ENUM,
  FALLBACK_DOMAIN_WORDS,
  buildDomainWords,
  parseKey,
  validateKey,
  suggestKey,
  isLegalMisplaced,
  isCommonSuspect,
  isDynamicLooking,
  matchesWhitelist,
} from './naming';
export type { NamingConfig, NamingIssue, NamingCode, KeyParts, KeyStructure, SuggestInput, KeySuggestion } from './naming';

export { checkHealth } from './health';
export type { HealthFinding, CheckHealthInput } from './health';

export { benchParse, benchMem, gzSize, brotliSize } from './perf';
export type { ParseBenchResult, MemBenchResult } from './perf';

export { readJson, writeJsonPretty, writeJsonMinified, ensureDir, cleanDir } from './io';
