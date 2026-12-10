import { describe, expect, it, vi } from 'vitest';
import { createCoreMessageFilter, createSyncCache } from '../src/syncCache';
import type { SyncCacheStorage } from '../src/syncCache';
import { splitLocale } from '../src/tools/splitter';
import type { ModulesMap } from '../src/tools/splitter';

function createMemoryStorage(): SyncCacheStorage & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v);
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };
}

function pack(prefix: string, count = 60, tag = 'v1'): Record<string, string> {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => [`${prefix}.k${i}`, `${tag}-${i}`]));
}

const flush = () => new Promise((r) => setTimeout(r, 10));

describe('createCoreMessageFilter（与 splitter 严格等价）', () => {
  const map: ModulesMap = {
    coreModule: 'core',
    crossModuleKeys: ['wallet.menu.title'],
    emitLocales: ['en'],
    modules: {
      finance: { prefixes: ['wallet', 'wallet.earn'], routes: '^/wallet' },
      payment: { prefixes: ['deposit'], routes: '^/deposit' },
    },
  };

  it('产出键集与 splitLocale().buckets.core 完全一致，且按段边界匹配不串桶', () => {
    const full: Record<string, string> = {
      'common.ok': 'OK',
      'wallet.menu.title': 'My Wallet', // crossModuleKeys → 必须留在 core
      'wallet.home.balance': '100', // 命中 wallet → 剔除
      'wallet.earn.apr': '5%', // 命中 wallet.earn → 剔除
      'walletEarn.promo': 'Promo', // 段边界不匹配 wallet → 必须留在 core
      'deposit.submit': 'Submit', // 命中 deposit → 剔除
      deposit: 'Deposit', // 精确等于 prefix → 剔除
    };
    const filter = createCoreMessageFilter(map);
    const filtered = filter({ ...full, nestedObj: { a: 1 }, num: 123 });
    const splitCore = splitLocale(full, map).buckets.core;

    expect(Object.keys(filtered).sort()).toEqual(Object.keys(splitCore).sort());
    expect(filtered).toEqual(splitCore);
  });
});

describe('createSyncCache', () => {
  it('空闲写入后可 0ms 同步读出，skipLocales（默认 en_US）与非匹配语种返回 null', async () => {
    const storage = createMemoryStorage();
    const cache = createSyncCache({ storageKey: 'CACHE_TEST', storage });

    cache.scheduleWrite('zh_CN', pack('common', 60, 'zh'));
    await flush();

    expect(cache.read('zh_CN')?.['common.k0']).toBe('zh-0');
    expect(cache.read('ja')).toBeNull();
    expect(cache.read('en_US')).toBeNull();
  });

  it('P1：多语种同帧 merge 时，flush 仅落 getCurrentLocale() 对应语种，不污染当前语言缓存', async () => {
    const storage = createMemoryStorage();
    let current = 'zh_CN';
    const cache = createSyncCache({
      storageKey: 'CACHE_P1',
      storage,
      getCurrentLocale: () => current,
    });

    cache.scheduleWrite('zh_CN', pack('common', 60, 'zh-v1'));
    await flush();
    expect(cache.read('zh_CN')?.['common.k0']).toBe('zh-v1-0');

    // 模拟 hover 预加载 zh_TW：当前 locale 仍是 zh_CN，不得覆盖缓存
    cache.scheduleWrite('zh_TW', pack('common', 60, 'tw-v1'));
    await flush();
    expect(cache.read('zh_CN')?.['common.k0']).toBe('zh-v1-0');
    expect(cache.read('zh_TW')).toBeNull();

    // 模拟 visibilitychange 依次刷 zh_CN 与 zh_TW：同帧两语种入 Map，flush 只落 zh_CN
    cache.scheduleWrite('zh_CN', pack('common', 60, 'zh-v2'));
    cache.scheduleWrite('zh_TW', pack('common', 60, 'tw-v2'));
    await flush();
    expect(cache.read('zh_CN')?.['common.k0']).toBe('zh-v2-0');

    // 切回 en_US（skipLocales）→ 整 key 移除释放空间
    current = 'en_US';
    cache.scheduleClear('en_US');
    await flush();
    expect(storage.store.has('CACHE_P1')).toBe(false);
    expect(cache.read('zh_CN')).toBeNull();
  });

  it('P4：setTemporary(true) 期间 flush 直接丢弃，离开后恢复正常落盘', async () => {
    const storage = createMemoryStorage();
    let current = 'zh_CN';
    const cache = createSyncCache({
      storageKey: 'CACHE_P4',
      storage,
      getCurrentLocale: () => current,
    });

    cache.scheduleWrite('zh_CN', pack('common', 60, 'zh'));
    await flush();

    // 进入 limitLang = 'ja' 临时路由
    current = 'ja';
    cache.setTemporary(true);
    cache.scheduleWrite('ja', pack('common', 60, 'ja'));
    await flush();

    expect(cache.read('zh_CN')?.['common.k0']).toBe('zh-0');
    expect(cache.read('ja')).toBeNull();

    // 离开临时路由切回 ja 作为正式偏好 → 恢复落盘
    cache.setTemporary(false);
    cache.scheduleWrite('ja', pack('common', 60, 'ja-real'));
    await flush();
    expect(cache.read('ja')?.['common.k0']).toBe('ja-real-0');
  });

  it('{raw, parsed} 解析缓存：未变更时复用对象免重复 JSON.parse，外部改写后自动失效', async () => {
    const storage = createMemoryStorage();
    const cache = createSyncCache({ storageKey: 'CACHE_PARSE', storage });

    cache.scheduleWrite('zh_CN', pack('common', 60, 'v1'));
    await flush();

    const parseSpy = vi.spyOn(JSON, 'parse');
    const first = cache.read('zh_CN');
    const second = cache.read('zh_CN');
    expect(first).toBe(second);
    // writeRaw 已经更新了 parsedCache，因此两次 read 均 0 次 JSON.parse
    expect(parseSpy).toHaveBeenCalledTimes(0);

    // 外部直接改写 storage → raw 变化，重新 parse 拿到新值
    storage.setItem('CACHE_PARSE', JSON.stringify({ lang: 'zh_CN', messages: pack('common', 60, 'ext') }));
    const third = cache.read('zh_CN');
    expect(third?.['common.k0']).toBe('ext-0');
    expect(parseSpy).toHaveBeenCalledTimes(1);
    parseSpy.mockRestore();
  });

  it('低于 minKeys 不覆写已有好缓存；超出 maxChars 跳过写入且 onOversize 只告警一次', async () => {
    const storage = createMemoryStorage();
    const onOversize = vi.fn();
    const cache = createSyncCache({
      storageKey: 'CACHE_LIMITS',
      storage,
      minKeys: 50,
      maxChars: 2000,
      onOversize,
    });

    cache.scheduleWrite('zh_CN', pack('common', 60, 'good'));
    await flush();
    expect(cache.read('zh_CN')?.['common.k0']).toBe('good-0');

    // 残缺包（10 条 < 50）不覆盖好缓存
    cache.scheduleWrite('zh_CN', pack('common', 10, 'partial'));
    await flush();
    expect(cache.read('zh_CN')?.['common.k0']).toBe('good-0');

    // 超大包（> 2000 字符）跳过写入并清除可能残留的旧缓存，且连续两次超限只告警一次
    const huge = pack('common', 150, 'x'.repeat(20));
    cache.scheduleWrite('zh_CN', huge);
    await flush();
    cache.scheduleWrite('zh_CN', huge);
    await flush();
    expect(onOversize).toHaveBeenCalledTimes(1);
    expect(onOversize.mock.calls[0][0].maxChars).toBe(2000);
    expect(cache.read('zh_CN')).toBeNull();
    expect(storage.store.has('CACHE_LIMITS')).toBe(false);
  });

  it('损坏 JSON 与 storage 抛错时静默降级不炸', async () => {
    const storage = createMemoryStorage();
    storage.setItem('CACHE_BAD', '{broken json');
    const cache = createSyncCache({ storageKey: 'CACHE_BAD', storage });
    expect(cache.read('zh_CN')).toBeNull();

    const throwingStorage: SyncCacheStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    const cache2 = createSyncCache({ storageKey: 'CACHE_ERR', storage: throwingStorage });
    expect(cache2.read('zh_CN')).toBeNull();
    cache2.scheduleWrite('zh_CN', pack('common', 60));
    await flush();
    cache2.scheduleClear('en_US');
    await flush();
  });

  it('scheduleClear 对非 skipLocales 语种同样生效，不受 minKeys 拦截', async () => {
    const storage = createMemoryStorage();
    const cache = createSyncCache({
      storageKey: 'CACHE_CLEAR',
      storage,
      getCurrentLocale: () => 'zh_CN',
      skipLocales: ['en_US'],
    });
    cache.scheduleWrite('zh_CN', pack('common', 60));
    await flush();
    expect(cache.read('zh_CN')).not.toBeNull();

    cache.scheduleClear('zh_CN');
    await flush();
    expect(cache.read('zh_CN')).toBeNull();
    expect(storage.store.has('CACHE_CLEAR')).toBe(false);
  });
});
