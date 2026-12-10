import { describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';
import { useI18nModules, I18nModules, createI18nModulesPlugin, I18N_MODULE_LOADER } from '../src/vue';

/** 假 loader：只关心 ensure 的时序与调用参数 */
const mkLoader = (opts: { delay?: number; fail?: boolean } = {}) => {
  const { delay = 5, fail = false } = opts;
  return {
    ensure: vi.fn(
      (mods: string[]) =>
        new Promise<void>((res, rej) =>
          setTimeout(() => (fail ? rej(new Error('boom')) : res()), delay)
        )
    ),
    ensureByPath: vi.fn(async () => {}),
    resolveByPath: vi.fn(() => [] as string[]),
    loaded: () => [],
    reset: () => {},
  } as any;
};

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

describe('useI18nModules', () => {
  it('先 false，词条到位后翻 true', async () => {
    const loader = mkLoader();
    const { ready } = useI18nModules(['kyc'], loader);
    expect(ready.value).toBe(false);
    expect(loader.ensure).toHaveBeenCalledWith(['kyc']);
    await tick();
    expect(ready.value).toBe(true);
  });

  it('加载失败也放行 —— 卡住整块 UI 比闪裸 key 更糟', async () => {
    const loader = mkLoader({ fail: true });
    const { ready, error } = useI18nModules(['kyc'], loader);
    await tick();
    expect(ready.value).toBe(true);
    expect(error.value).toBeInstanceOf(Error);
  });

  it('names 是 getter 时，变化会重跑', async () => {
    const loader = mkLoader({ delay: 1 });
    const names = ref(['kyc']);
    const scope = effectScope();
    scope.run(() => useI18nModules(() => names.value, loader));
    await tick();
    names.value = ['wallet'];
    await nextTick();
    await tick();
    expect(loader.ensure).toHaveBeenCalledTimes(2);
    expect(loader.ensure).toHaveBeenLastCalledWith(['wallet']);
    scope.stop();
  });

  it('竞态：快速切换只认最后一次的结果', async () => {
    // 先发的请求慢、后发的快 —— 旧请求回来时不能把 ready 翻错
    let n = 0;
    const loader = {
      ...mkLoader(),
      ensure: vi.fn(() => new Promise<void>((res) => setTimeout(res, ++n === 1 ? 40 : 2))),
    } as any;
    const names = ref(['slow']);
    const scope = effectScope();
    const r = scope.run(() => useI18nModules(() => names.value, loader))!;
    names.value = ['fast'];
    await nextTick();
    await tick(15);
    expect(r.ready.value).toBe(true);   // 快的那次已完成
    await tick(50);                      // 慢的那次此刻才回来
    expect(r.ready.value).toBe(true);   // 不该被它翻回 false
    scope.stop();
  });

  it('reload 手动重跑', async () => {
    const loader = mkLoader({ delay: 1 });
    const { reload } = useI18nModules(['kyc'], loader);
    await tick();
    reload();
    await tick();
    expect(loader.ensure).toHaveBeenCalledTimes(2);
  });

  it('既没传 loader 又没装插件 → 报错，且说清怎么修', () => {
    expect(() => useI18nModules(['kyc'])).toThrow(/app\.use\(createI18nModulesPlugin/);
  });
});

describe('I18nModules 组件', () => {
  const render = (loader: any, slots: any) => {
    const scope = effectScope();
    const r = scope.run(() =>
      (I18nModules.setup as any)({ names: ['kyc'], loader }, { slots })
    ) as () => unknown;
    return { render: r, stop: () => scope.stop() };
  };

  it('词条没到位渲染 fallback，到位后渲染内容', async () => {
    const loader = mkLoader();
    const slots = { default: () => 'CONTENT', fallback: () => 'SKELETON' };
    const { render: r, stop } = render(loader, slots);
    expect(r()).toBe('SKELETON');
    await tick();
    expect(r()).toBe('CONTENT');
    stop();
  });

  it('没给 fallback 就什么都不渲染 —— 空白好过闪一屏裸 key', async () => {
    const loader = mkLoader();
    const { render: r, stop } = render(loader, { default: () => 'CONTENT' });
    expect(r()).toBeUndefined();
    await tick();
    expect(r()).toBe('CONTENT');
    stop();
  });
});

describe('插件', () => {
  it('install 把 loader provide 到 app 上', () => {
    const loader = mkLoader();
    const provide = vi.fn();
    createI18nModulesPlugin(loader).install({ provide } as any);
    expect(provide).toHaveBeenCalledWith(I18N_MODULE_LOADER, loader);
  });
});
