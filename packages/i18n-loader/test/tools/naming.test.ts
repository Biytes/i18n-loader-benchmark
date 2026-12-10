import { describe, expect, it } from 'vitest';
import {
  parseKey, validateKey, suggestKey, buildDomainWords,
  isCommonSuspect, isDynamicLooking, isLegalMisplaced,
} from '../../src/tools/naming';
import type { ModulesMap } from '../../src/tools/splitter';

const codes = (key: string, cfg = {}) => validateKey(key, cfg).map((i) => i.code);

describe('parseKey', () => {
  it('完整结构：scope.domain.feature.leaf', () => {
    const p = parseKey('cp.wallet.entry.title');
    expect(p).toMatchObject({
      structure: 'scoped', scope: 'cp', domain: 'wallet',
      features: ['entry'], leafKey: 'title',
    });
  });

  it('缺 scope 层', () => {
    expect(parseKey('wallet.entry.title').structure).toBe('domainOnlyNoScope');
  });

  it('裸扁平 key', () => {
    expect(parseKey('confirm').structure).toBe('noPrefix');
  });

  it('common 也是合法 scope', () => {
    expect(parseKey('common.button.confirm').structure).toBe('scoped');
  });
});

describe('validateKey', () => {
  it('规范 key 零问题', () => {
    expect(validateKey('cp.wallet.entry.title')).toEqual([]);
  });

  it('裸扁平 → error', () => {
    expect(codes('confirm')).toContain('no-prefix');
  });

  it('缺 scope → error', () => {
    expect(codes('wallet.entry.title')).toContain('missing-scope');
  });

  it('法务词没走 .legal. → error', () => {
    expect(codes('cp.wallet.privacyNotice')).toContain('legal-misplaced');
    expect(codes('cp.wallet.legal.privacyNotice')).not.toContain('legal-misplaced');
  });

  it('下划线 → error（必须 camelCase）', () => {
    expect(codes('cp.wallet.entry_title')).toContain('underscore');
  });

  it('动态拼接未登记 → warn；登记了就不报', () => {
    expect(codes('cp.wallet.error410')).toContain('dynamic-unregistered');
    expect(codes('cp.wallet.error410', { dynamicWhitelist: ['^cp\\.wallet\\.error\\d+$'] }))
      .not.toContain('dynamic-unregistered');
  });

  it('非法的白名单正则被忽略，不炸', () => {
    expect(() => validateKey('cp.wallet.error410', { dynamicWhitelist: ['^(unclosed'] })).not.toThrow();
  });
});

describe('common.* 滥用检测', () => {
  it('common 下套业务域词 → warn', () => {
    expect(codes('common.wallet.balance')).toContain('common-suspect');
  });

  it('纯 UI 通用词不报', () => {
    expect(codes('common.button.confirm')).not.toContain('common-suspect');
  });

  it('域词表按段边界匹配，不做子串误伤', () => {
    // walletish 不该被 wallet 命中
    expect(isCommonSuspect('common.walletish.x', ['wallet'])).toBe(false);
    expect(isCommonSuspect('common.wallet.x', ['wallet'])).toBe(true);
  });

  it('含正则特殊字符的域词被转义 —— wallet.earn 不能当成 wallet+任意字符', () => {
    expect(isCommonSuspect('common.walletXearn.a', ['wallet.earn'])).toBe(false);
    expect(isCommonSuspect('common.wallet.earn.a', ['wallet.earn'])).toBe(true);
  });
});

describe('buildDomainWords 三源合并（不是替换）', () => {
  // host-app 侧曾把合并改成纯替换，web-portal 的 common 滥用检出数从 74 掉到 35。
  // 两份表立场不同：声明表按「值不值得懒加载」定模块，域词表按「是不是合法业务域」定域
  const map: ModulesMap = {
    coreModule: 'core',
    emitLocales: ['en'],
    modules: { worldCup: { prefixes: ['worldCupUnited'] } },
  };

  it('声明表派生的词加进来，内置词一个不少', () => {
    const words = buildDomainWords({ map });
    expect(words).toContain('worldCup');        // module key
    expect(words).toContain('worldCupUnited');  // prefix
    expect(words).toContain('accountHub');      // 内置，声明表里没有，不能丢
    expect(words).toContain('trade');
  });

  it('调用方补充的词也合并', () => {
    expect(buildDomainWords({ extraDomainWords: ['myDomain'] })).toContain('myDomain');
  });

  it('不传任何配置就是内置表', () => {
    expect(buildDomainWords()).toContain('wallet');
  });
});

describe('suggestKey', () => {
  it('按规范拼结构，并解释每一段的依据', () => {
    const s = suggestKey({ text: 'My Wallet', scope: 'cp', domain: 'wallet', features: ['entry'] });
    expect(s.key).toBe('cp.wallet.entry.myWallet');
    expect(s.issues).toEqual([]);
    expect(s.reasons.length).toBeGreaterThanOrEqual(4);
  });

  it('法务类自动插入 legal 段', () => {
    const s = suggestKey({ text: 'Privacy Policy', scope: 'cp', domain: 'base', legal: true });
    expect(s.key).toBe('cp.base.legal.privacyPolicy');
    expect(s.issues).toEqual([]);   // 插了 legal 才不会自己触发 legal-misplaced
  });

  it('长文案只取前 4 个词', () => {
    const s = suggestKey({ text: 'one two three four five six', scope: 'cp', domain: 'wallet' });
    expect(s.key).toBe('cp.wallet.oneTwoThreeFour');
  });

  it('文案里的标点与中文不会污染 key', () => {
    const s = suggestKey({ text: 'Confirm, please!', scope: 'cp', domain: 'wallet' });
    expect(s.key).toBe('cp.wallet.confirmPlease');
  });

  it('产出的 key 自检 —— 生成器不该产出自己都判违规的 key', () => {
    const s = suggestKey({ text: 'Terms of Service', scope: 'cp', domain: 'base', legal: true });
    expect(s.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });
});

describe('工具函数', () => {
  it('isDynamicLooking 认数字尾巴和全大写段', () => {
    expect(isDynamicLooking('cp.wallet.error410')).toBe(true);
    expect(isDynamicLooking('common.keys.DATE')).toBe(true);
    expect(isDynamicLooking('cp.wallet.entry.title')).toBe(false);
  });

  it('isLegalMisplaced 只看有没有走 .legal.', () => {
    expect(isLegalMisplaced('cp.a.termsText')).toBe(true);
    expect(isLegalMisplaced('cp.a.legal.termsText')).toBe(false);
  });
});
