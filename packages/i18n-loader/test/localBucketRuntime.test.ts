import { describe, expect, it, vi } from 'vitest';
import { createLocalBucketRuntime } from '../src/localBucketRuntime';

const PM = { maxSeg: 2, map: { wallet: 'wallet', 'wallet.earn': 'walletEarn', kyc: 'kyc' } };
const DECL = {
  coreModule: 'core',
  modules: {
    wallet: { routes: '^/wallet' },
    kyc: { routes: '^/kyc' },
    promotion: { routes: '^/(promotion|luckyDraw)' },
  },
};

const mkFiles = (data: Record<string, Record<string, string>> = {}) => {
  const calls: string[] = [];
  const files: Record<string, () => Promise<{ default: Record<string, string> }>> = {};
  for (const [path, d] of Object.entries(data)) {
    files[path] = vi.fn(async () => {
      calls.push(path);
      await new Promise((r) => setTimeout(r, 3));
      return { default: d };
    });
  }
  return { files, calls };
};

const mk = (over: Record<string, unknown> = {}, data?: Record<string, Record<string, string>>) => {
  const { files, calls } = mkFiles(
    data ?? {
      './modules/wallet/en.json': { 'wallet.a': 'A' },
      './modules/wallet/zh-CN.json': { 'wallet.a': '甲' },
      './modules/core/zh-CN.json': { 'common.x': '通' },
      './modules/kyc/en.json': { 'kyc.b': 'B' },
      './modules/kyc/zh-CN.json': { 'kyc.b': '乙' },
      './modules/promotion/zh-CN.json': { 'promotion.c': '丙' },
    }
  );
  const merged: Array<[string, number]> = [];
  const rt = createLocalBucketRuntime({
    files,
    prefixMap: PM,
    declMap: DECL,
    merge: (lk, d) => merged.push([lk, Object.keys(d).length]),
    currentLocale: () => 'zh_CN',
    localeToFile: (l) => ({ zh_CN: 'zh-CN', en_US: 'en' })[l] ?? 'en',
    ...over,
  });
  return { rt, calls, merged, files };
};

describe('ensure（成对加载）', () => {
  it('当前语言 + en 兜底各拉一份，各 merge 各表', async () => {
    const { rt, merged } = mk();
    await rt.ensure(['wallet']);
    expect(merged.sort()).toEqual([['en_US', 1], ['zh_CN', 1]]);
  });

  it('幂等：重复 ensure 不再发请求', async () => {
    const { rt, calls } = mk();
    await rt.ensure(['wallet']);
    await rt.ensure(['wallet']);
    expect(calls.filter((c) => c.includes('wallet')).length).toBe(2); // zh-CN + en 各一次
  });

  it('无产物的桶静默跳过（小语种正常）', async () => {
    const { rt } = mk({}, { './modules/wallet/en.json': { a: 'A' } }); // 无 zh-CN
    await expect(rt.ensure(['wallet'])).resolves.toBeUndefined();
  });

  it('fallback: null 关闭成对', async () => {
    const { rt, merged } = mk({ fallback: null });
    await rt.ensure(['wallet']);
    expect(merged).toEqual([['zh_CN', 1]]);
  });

  it('空包不入 loaded，下次可重试', async () => {
    const { rt, files } = mk({}, { './modules/wallet/zh-CN.json': {} });
    await rt.ensure(['wallet']);
    expect(rt.loaded()).toEqual([]);
    await rt.ensure(['wallet']);
    expect(files['./modules/wallet/zh-CN.json']).toHaveBeenCalledTimes(2);
  });
});

describe('preloadLocale（切语言预拉）', () => {
  // 全部用「跨语言」切换：同语言下历史桶会被 loadBucket 幂等跳过，
  // 掩盖掉「按历史拉」的缺陷，测不出真实行为
  it('只拉 core + 当前路由命中桶', async () => {
    const { rt, calls } = mk({ currentLocale: () => 'en_US' });
    // node 环境无 window：给 runtime 的路由匹配一个最小替身
    ;(globalThis as any).window = { location: { pathname: '/wallet/home' } };
    await rt.ensure(['kyc']); // 逛过 kyc，进 loaded 账本
    calls.length = 0;
    await rt.preloadLocale('zh_CN');
    expect(new Set(calls.map((c) => c.split('/')[2]))).toEqual(new Set(['core', 'wallet']));
  });

  it('历史访问过的桶不跟着切：已离开的页面组件已卸载，词条这一帧无消费方', async () => {
    const { rt, calls } = mk({ currentLocale: () => 'en_US' });
    ;(globalThis as any).window = { location: { pathname: '/wallet/home' } };
    await rt.ensure(['kyc']);
    calls.length = 0;
    await rt.preloadLocale('zh_CN');
    expect(calls.some((c) => c.includes('/kyc/'))).toBe(false);
  });

  it('路由不属于任何桶（/home）→ 只拉 core，并发与已逛模块数无关', async () => {
    const { rt, calls } = mk({ currentLocale: () => 'en_US' });
    ;(globalThis as any).window = { location: { pathname: '/home' } };
    await rt.ensure(['kyc', 'wallet', 'promotion']); // 逛过 3 个模块
    calls.length = 0;
    await rt.preloadLocale('zh_CN');
    expect(new Set(calls.map((c) => c.split('/')[2]))).toEqual(new Set(['core']));
  });

  it('声明表坏正则不炸', () => {
    expect(() =>
      createLocalBucketRuntime({
        files: {}, prefixMap: PM,
        declMap: { modules: { x: { routes: '^/(unclosed' } } },
        merge: () => {}, currentLocale: () => 'en_US', localeToFile: () => 'en',
      })
    ).not.toThrow();
  });
});

describe('ensureForPath（路由守卫）', () => {
  it('按 path 匹配 routes 正则命中的桶并加载', async () => {
    const { rt, calls } = mk();
    await rt.ensureForPath('/wallet/home');
    const buckets = new Set(calls.map((c) => c.split('/')[2]));
    expect(buckets).toEqual(new Set(['wallet']));
  });

  it('未命中任何路由 → 直接 resolve 零请求', async () => {
    const { rt, calls } = mk();
    await rt.ensureForPath('/dashboard');
    expect(calls).toEqual([]);
  });

  it('fail-open：加载超时照样 resolve 不卡导航', async () => {
    const files = {
      './modules/wallet/zh-CN.json': () => new Promise<never>(() => {}), // 永不 resolve
    };
    const rt = createLocalBucketRuntime({
      files, prefixMap: PM, declMap: DECL,
      merge: () => {}, currentLocale: () => 'zh_CN',
      localeToFile: () => 'zh-CN', fallback: null,
    });
    await expect(rt.ensureForPath('/wallet', 20)).resolves.toBeUndefined();
  });
});

describe('bindMerge（迟绑定）', () => {
  it('绑定前到达的词条暂存，绑定时 flush 不丢', async () => {
    const { files } = mkFiles({ './modules/wallet/en.json': { 'wallet.a': 'A' } });
    const rt = createLocalBucketRuntime({
      files, prefixMap: PM, declMap: DECL,
      currentLocale: () => 'en_US', localeToFile: () => 'en', fallback: null,
    });
    await rt.ensure(['wallet']); // merge 未绑定，词条进暂存
    const merged: Array<[string, number]> = [];
    rt.bindMerge((lk, d) => merged.push([lk, Object.keys(d).length]));
    expect(merged).toEqual([['en_US', 1]]);
  });

  it('绑定后到达的词条直接透传，不再走暂存', async () => {
    const { files } = mkFiles({ './modules/wallet/en.json': { 'wallet.a': 'A' } });
    const rt = createLocalBucketRuntime({
      files, prefixMap: PM, declMap: DECL,
      currentLocale: () => 'en_US', localeToFile: () => 'en', fallback: null,
    });
    const merged: Array<[string, number]> = [];
    rt.bindMerge((lk, d) => merged.push([lk, Object.keys(d).length]));
    await rt.ensure(['wallet']);
    expect(merged).toEqual([['en_US', 1]]);
  });
});

describe('默认值', () => {
  it('localeToFile 缺省 = 原样返回 locale key', async () => {
    const { files, calls } = mkFiles({ './modules/wallet/en_US.json': { 'wallet.a': 'A' } });
    const rt = createLocalBucketRuntime({
      files, prefixMap: PM, merge: () => {},
      currentLocale: () => 'en_US', fallback: null,
    });
    await rt.ensure(['wallet']);
    expect(calls).toEqual(['./modules/wallet/en_US.json']);
  });
});

describe('missing', () => {
  it('miss → 反查桶 → 自动 ensure（含兜底）→ 返回 key', async () => {
    const { rt, calls } = mk();
    expect(rt.missing('zh_CN', 'wallet.a')).toBe('wallet.a');
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toContain('./modules/wallet/zh-CN.json');
    expect(calls).toContain('./modules/wallet/en.json');
  });

  it('非 key 串（活动名）不上报', () => {
    const onMiss = vi.fn();
    const { rt } = mk({ onMiss });
    rt.missing('en_US', '入金-多次-7day');
    rt.missing('en_US', 'JTest20b - Acct 活动标题');
    expect(onMiss).not.toHaveBeenCalled();
  });

  it('真 key 上报且会话级去重', () => {
    const onMiss = vi.fn();
    const { rt } = mk({ onMiss });
    rt.missing('en_US', 'orphan.not.claimed');
    rt.missing('en_US', 'orphan.not.claimed');
    expect(onMiss).toHaveBeenCalledTimes(1);
    expect(onMiss).toHaveBeenCalledWith('orphan.not.claimed', 'en_US', null);
  });
});
