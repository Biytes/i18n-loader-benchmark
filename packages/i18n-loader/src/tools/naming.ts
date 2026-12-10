import type { ModulesMap } from './splitter';

/**
 * i18n key 命名规范的**判定内核**。
 *
 * 规则的权威定义在 host-app 的 `.claude/skills/i18n-key-guard/references/naming-convention.md`，
 * 那份 `check.mjs` 与 playground 的 key 工作台都调这里 —— 判定逻辑只能有一份，
 * 各自实现一遍必然漂移。CLI 参数解析、报告格式化、品牌敏感词扫描（依赖 @demo/security）
 * 留在各自的宿主里，本文件零依赖。
 *
 * Schema：{scope}.{domain}.{feature...}.{leafKey}
 */

export const SCOPE_ENUM = ['cp', 'ib', 'h5', 'common'] as const;

/**
 * 内置业务域词表。
 *
 * ⚠️ 与「懒加载模块声明表」是**两份立场不同的表**，必须**合并**而不是互相替换：
 * 声明表按「值不值得单独懒加载」定模块（体量小的域不建桶），本表按「是不是合法业务域」定域 ——
 * 域小不代表不该有独立命名空间。host-app 侧曾把合并改成纯替换，web-portal 的 common 滥用检出数
 * 立刻从 74 掉到 35，因为丢了这几个词的覆盖。回滚成合并，不能让分发器的取舍决定规范的覆盖面。
 */
export const FALLBACK_DOMAIN_WORDS = [
  'wallet', 'kyc', 'transfer', 'promotion', 'payment', 'trade',
  'copyTrading', 'campaign', 'account', 'accountHub', 'thirdParty', 'base',
];

const LEGAL_RE = /agreement|privacy|terms|policy|disclaimer|legal/i;
const DOMAIN_ONLY_RE = /^[A-Za-z][A-Za-z0-9]*\.[A-Za-z]/;
/**
 * 叶子段以数字收尾（含 error410 这种字母数字粘连）或整段全大写 = 疑似代码里拼接构造。
 * 只判断「是不是动态拼接」，不判断「谁驱动的」—— 后端 code 还是前端循环下标，
 * 光看 key 字符串分不出来，那个交给人判断。
 */
const DYNAMIC_LOOKING_RE = /\.[A-Za-z]*\d+$|\.[A-Z][A-Z_]*$/;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface NamingConfig {
  scopes?: readonly string[];
  /** 额外域词，与内置表及 map 派生的词合并 */
  extraDomainWords?: string[];
  /** 从声明表派生域词（module key + 各自 prefixes） */
  map?: ModulesMap;
  /** 动态拼接 key 的登记白名单（正则字符串） */
  dynamicWhitelist?: string[];
}

/** 合并三个来源的域词：内置 fallback ∪ 声明表派生 ∪ 调用方补充 */
export function buildDomainWords(cfg: NamingConfig = {}): string[] {
  const words = new Set(FALLBACK_DOMAIN_WORDS);
  for (const [name, def] of Object.entries(cfg.map?.modules ?? {})) {
    words.add(name);
    for (const p of def.prefixes ?? []) words.add(p);
  }
  for (const w of cfg.extraDomainWords ?? []) words.add(w);
  return [...words];
}

export type KeyStructure = 'scoped' | 'domainOnlyNoScope' | 'noPrefix';

export interface KeyParts {
  key: string;
  structure: KeyStructure;
  scope?: string;
  domain?: string;
  /** 中间的 feature 段，可能为空 */
  features: string[];
  leafKey: string;
}

export function parseKey(key: string, cfg: NamingConfig = {}): KeyParts {
  const scopes = cfg.scopes ?? SCOPE_ENUM;
  const seg = key.split('.');
  const leafKey = seg[seg.length - 1] ?? '';

  const scopedRe = new RegExp(`^(${scopes.map(escapeRe).join('|')})\\.[A-Za-z][A-Za-z0-9]*\\.`);
  if (scopedRe.test(key)) {
    return {
      key,
      structure: 'scoped',
      scope: seg[0],
      domain: seg[1],
      features: seg.slice(2, -1),
      leafKey,
    };
  }
  if (DOMAIN_ONLY_RE.test(key)) {
    return { key, structure: 'domainOnlyNoScope', domain: seg[0], features: seg.slice(1, -1), leafKey };
  }
  return { key, structure: 'noPrefix', features: [], leafKey };
}

export type NamingCode =
  | 'no-prefix'
  | 'missing-scope'
  | 'legal-misplaced'
  | 'common-suspect'
  | 'dynamic-unregistered'
  | 'underscore';

export interface NamingIssue {
  code: NamingCode;
  severity: 'error' | 'warn';
  key: string;
  message: string;
}

/** 命中协议/法务关键词却没走 .legal. 子路径 —— 一次 grep 揪不出全部法务文案 */
export function isLegalMisplaced(key: string): boolean {
  return LEGAL_RE.test(key) && !key.includes('.legal.');
}

/** common.* 下面又套业务域名 = 已经该拆到 {scope}.{domain}.* 了 */
export function isCommonSuspect(key: string, domainWords: string[]): boolean {
  if (!key.startsWith('common.')) return false;
  const rest = key.slice('common.'.length);
  return domainWords.some((w) => new RegExp(`(^|\\.)${escapeRe(w)}(\\.|$)`, 'i').test(rest));
}

export function isDynamicLooking(key: string): boolean {
  return DYNAMIC_LOOKING_RE.test(key);
}

export function matchesWhitelist(key: string, patterns: string[] = []): boolean {
  return patterns.some((p) => {
    try {
      return new RegExp(p).test(key);
    } catch {
      return false;
    }
  });
}

export function validateKey(key: string, cfg: NamingConfig = {}): NamingIssue[] {
  const issues: NamingIssue[] = [];
  const parts = parseKey(key, cfg);
  const scopes = cfg.scopes ?? SCOPE_ENUM;
  const push = (code: NamingCode, severity: 'error' | 'warn', message: string) =>
    issues.push({ code, severity, key, message });

  if (parts.structure === 'noPrefix') {
    push('no-prefix', 'error', '裸扁平 key，没有任何前缀结构');
  } else if (parts.structure === 'domainOnlyNoScope') {
    push(
      'missing-scope',
      'error',
      `只有业务域前缀，缺 scope 层（应以 ${scopes.filter((s) => s !== 'common').join('/')} 之一开头）`
    );
  }

  if (isLegalMisplaced(key)) {
    push('legal-misplaced', 'error', '命中协议/法务关键词却未走 .legal. 子路径');
  }

  if (key.includes('_')) {
    push('underscore', 'error', 'key 段必须 camelCase，不允许下划线');
  }

  if (isCommonSuspect(key, buildDomainWords(cfg))) {
    push(
      'common-suspect',
      'warn',
      'common.* 下又套了业务域词，疑似把业务文案塞进共享池 —— 要证明它在 cp/ib/h5 之间字面一致且语义不会分叉'
    );
  }

  if (isDynamicLooking(key) && !matchesWhitelist(key, cfg.dynamicWhitelist)) {
    push(
      'dynamic-unregistered',
      'warn',
      '疑似动态拼接的 key，但没登记进 dynamicWhitelist —— 会被死 key 扫描器误删'
    );
  }

  return issues;
}

export interface SuggestInput {
  /** 文案原文，用来推导 leafKey */
  text: string;
  scope: string;
  domain: string;
  /** 可选的中间层，如 'entry' / 'apply' */
  features?: string[];
  /** 这条文案是不是协议/法务类 */
  legal?: boolean;
}

export interface KeySuggestion {
  key: string;
  /** 每一段的依据，给人看的，不只给结论 */
  reasons: string[];
  issues: NamingIssue[];
}

/** 文案 → camelCase 叶子段。取前 4 个词，够可读又不啰嗦 */
function toLeafKey(text: string): string {
  const words = text
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4);
  if (!words.length) return 'label';
  return words
    .map((w, i) => {
      const lower = w.toLowerCase();
      return i === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join('');
}

/**
 * 按规范拼一个候选 key，并解释每一段为什么这么来。
 * 这是**机械生成**，不猜业务语义 —— scope/domain 由调用方给，它只负责拼对结构并自检。
 */
export function suggestKey(input: SuggestInput, cfg: NamingConfig = {}): KeySuggestion {
  const reasons: string[] = [];
  const segs = [input.scope, input.domain];
  reasons.push(`scope=${input.scope}：这条文案的消费方`);
  reasons.push(`domain=${input.domain}：业务域，与 core/ 目录同名便于 grep 溯源`);

  if (input.legal) {
    segs.push('legal');
    reasons.push('legal：协议/法务类强制走 .legal. 子路径，一次 grep 能揪出全部法务文案');
  }
  for (const f of input.features ?? []) segs.push(f);
  if (input.features?.length) reasons.push(`feature=${input.features.join('.')}：功能层，不限层数`);

  const leaf = toLeafKey(input.text);
  segs.push(leaf);
  reasons.push(`leafKey=${leaf}：由文案前几个词转 camelCase`);

  const key = segs.filter(Boolean).join('.');
  return { key, reasons, issues: validateKey(key, cfg) };
}
