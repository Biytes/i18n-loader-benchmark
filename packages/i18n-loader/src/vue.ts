import {
  defineComponent,
  inject,
  provide,
  ref,
  watch,
  type App,
  type InjectionKey,
  type PropType,
  type Ref,
} from 'vue';
import type { ModuleLoader } from './moduleLoader';

/**
 * Vue 适配层：把「词条没到位就别渲染」这件事做成组件边界。
 *
 * 为什么不做成 composable：`const { ready } = useI18nModules(['kyc'])` 要业务方自己在模板里
 * 写 `v-if="ready"`，忘一次就闪裸 key，而且这种 bug 只在冷缓存 + 慢网下才复现，
 * code review 也看不出来。组件边界忘不了 —— 词条没到位，插槽内容根本不会被渲染。
 *
 * 路由守卫那条路不需要这个：守卫的 await 发生在渲染之前。这一层是给
 * 「重型 + 低频 + 有明确开关」的组件用的（弹窗、抽屉、懒加载 tab）。
 */

export const I18N_MODULE_LOADER: InjectionKey<ModuleLoader> = Symbol('i18nModuleLoader');

/** 注册到 app 上，之后组件与 composable 都不必再手动传 loader */
export function createI18nModulesPlugin(loader: ModuleLoader) {
  return {
    install(app: App) {
      app.provide(I18N_MODULE_LOADER, loader);
    },
  };
}

/** 组件树局部覆盖 loader（多实例场景，罕见） */
export function provideI18nModules(loader: ModuleLoader): void {
  provide(I18N_MODULE_LOADER, loader);
}

export interface UseI18nModulesResult {
  /** 词条是否已就位。首次为 false，加载完成后翻 true */
  ready: Ref<boolean>;
  /** 加载抛错时的原因。注意：loader 内部对失败是 allSettled 的，这里通常为 null */
  error: Ref<unknown>;
  /** 手动重跑一次（比如重试按钮） */
  reload: () => void;
}

/**
 * 确保这些模块的词条到位。names 变化或语言切换后会自动重跑。
 *
 * @param names 模块名。传 ref 或 getter 可响应式
 * @param loader 不传则从 inject 拿（需先安装插件）
 */
export function useI18nModules(
  names: string[] | Ref<string[]> | (() => string[]),
  loader?: ModuleLoader
): UseI18nModulesResult {
  const injected = loader ?? inject(I18N_MODULE_LOADER, null);
  if (!injected) {
    throw new Error(
      '[i18n-loader] 没找到 ModuleLoader。先 app.use(createI18nModulesPlugin(loader))，或者直接把 loader 作为第二个参数传进来'
    );
  }

  const ready = ref(false);
  const error = ref<unknown>(null);
  const resolve = (): string[] =>
    typeof names === 'function' ? names() : Array.isArray(names) ? names : names.value;

  /** 只认最后一次请求的结果，防止快速切换时旧请求回来把 ready 翻错 */
  let token = 0;
  const run = () => {
    const mine = ++token;
    ready.value = false;
    error.value = null;
    injected
      .ensure(resolve())
      .then(() => {
        if (mine === token) ready.value = true;
      })
      .catch((e) => {
        if (mine !== token) return;
        error.value = e;
        // 失败也放行：词条没到最多是裸 key，把整块 UI 卡住更糟
        ready.value = true;
      });
  };

  run();
  if (typeof names !== 'object' || !Array.isArray(names)) {
    watch(resolve, run, { deep: false });
  }

  return { ready, error, reload: run };
}

/**
 * 词条边界组件。
 *
 * ```vue
 * <I18nModules :names="['kyc']">
 *   <KycDialog />
 *   <template #fallback><Skeleton /></template>
 * </I18nModules>
 * ```
 *
 * 不给 fallback 就什么都不渲染 —— 对弹窗内容来说，空白比闪一屏裸 key 好。
 */
export const I18nModules = defineComponent({
  name: 'I18nModules',
  props: {
    names: { type: Array as PropType<string[]>, required: true },
    /** 局部指定 loader，覆盖 inject */
    loader: { type: Object as PropType<ModuleLoader>, default: undefined },
  },
  setup(props, { slots }) {
    const { ready } = useI18nModules(() => props.names, props.loader);
    return () => (ready.value ? slots.default?.() : slots.fallback?.());
  },
});
