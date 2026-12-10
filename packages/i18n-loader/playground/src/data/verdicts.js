/**
 * 边缘 case 判例集。
 *
 * 每一条都来自真实讨论中被问倒过的场景。带 probe 的可以现场跑真实内核算出答案，
 * 不是把结论写死在页面上 —— 规则改了，这里的判定结果会跟着变。
 */

export const CORE_RULE = {
  title: '归属判定的唯一判据',
  body: '这条 key 什么时候要被下载。维护者是谁、代码在哪个包、属于哪个业务域，都不参与分桶。',
  ladder: [
    { n: '①', k: 'crossModuleKeys 命中', v: '→ core', note: '人工白名单，最高优先级' },
    { n: '②', k: '项目前缀最长匹配', v: '→ 对应模块', note: '显式意图，压过平台分组' },
    { n: '③', k: '平台分组已注册', v: '→ 对应模块', note: '粗归属兜底，接管没人认领的 key' },
    { n: '④', k: '都没命中', v: '→ core', note: '铁律：切分绝不让 key 消失' },
  ],
}

export const VERDICTS = [
  {
    id: 'menu-wallet',
    title: '菜单里的「我的钱包」',
    story:
      '菜单是 common 组件、由账户组维护，但里面有一条 wallet.* 的 key，首页就要渲染。' +
      '而 wallet.* 的另外 800 条只在 /wallet 才用。',
    dims: [
      ['按业务域', 'wallet'],
      ['按维护者', '账户组（菜单是 common 组件）'],
      ['按代码位置', 'host-app 的菜单组件'],
      ['按加载时机', '首屏就要 ← 只有这条算数'],
    ],
    answer: 'core',
    why: '首屏要渲染它。前三个维度的答案都不改变这个结果。',
    probe: {
      keys: ['wallet.entry.title', 'wallet.history.list.empty'],
      variants: [
        { label: '不加 crossModuleKeys', patch: {} },
        { label: '把菜单那条列进 crossModuleKeys', patch: { crossModuleKeys: ['wallet.entry.title'] } },
      ],
      map: {
        coreModule: 'core',
        emitLocales: ['en'],
        modules: { wallet: { prefixes: ['wallet'], routes: '^/wallet' } },
      },
    },
    code: `"crossModuleKeys": [
  "wallet.entry.title"     // 菜单里的钱包入口，首屏渲染
]
// wallet.* 其余 800 条仍然在 /wallet 才拉`,
  },
  {
    id: 'worldcup',
    title: '世界杯活动要不要在平台开个组',
    story:
      '世界杯是三个月的活动，平台上它归在 promotion 组。但前端想把它单独切出来 —— ' +
      '用完就废，不该跟着 promotion 常驻。',
    dims: [
      ['平台分组', 'promotion（大组，变更成本高、跨项目共享）'],
      ['项目意图', '单独成桶（改一行 json，用完就删）'],
    ],
    answer: 'worldCup',
    why: '②压过③ —— 显式声明赢过隐式分类，否则项目内细分永远生效不了。判据是变更频率：平台分组的生命周期是组织架构，项目前缀的生命周期是一个活动。',
    probe: {
      keys: ['worldCupUnited.banner.title', 'campNext.step.one'],
      keyGroups: { 'worldCupUnited.banner.title': 'promotion', 'campNext.step.one': 'promotion' },
      variants: [
        {
          label: '只有平台分组',
          patch: { modules: { promotion: { groups: ['promotion'], routes: '^/promotion' } } },
        },
        { label: '前端加一行 worldCup 前缀声明', patch: {} },
      ],
      map: {
        coreModule: 'core',
        emitLocales: ['en'],
        modules: {
          promotion: { groups: ['promotion'], routes: '^/promotion' },
          worldCup: { prefixes: ['worldCupUnited'], routes: '^/worldCup' },
        },
      },
    },
    code: `"worldCup": {
  "prefixes": ["worldCupUnited"],   // 项目内细分，压过平台的 promotion 分组
  "routes": "^/worldCup",
  "note": "2026 世界杯活动，赛后可整块删除"
}`,
  },
  {
    id: 'sdk',
    title: 'pay-pkg 的 key 归谁',
    story: 'pay-pkg 被 web-portal 和 mobile-app 两个应用引用。它的 key 该跟着 SDK 走吗？',
    dims: [
      ['SDK 有没有 key', '没有 —— 它只是「使用」key'],
      ['谁拥有这些 key', 'Project（web-portal / mobile-app），平台上的 project 维度'],
      ['CP 表里没有这条会怎样', 'SDK 渲染出裸 key'],
    ],
    answer: '各 Project 各切各的',
    why: 'key 属于 Project 不属于 SDK，所以「一条 key 要进两个 Project 的桶」这个问题根本不存在。SDK 该做的是声明它需要哪些前缀，各 Project 在自己表里提供。',
    code: `// SDK 侧：只声明需要什么，不携带数据
export const I18N_PREFIXES = ['wallet', 'walletCard']

// 各 Project 的 modules.<app>.json 里各自登记，各切各的桶`,
  },
  {
    id: 'dynamic',
    title: '拼出来的 key（error410 这种）',
    story: '代码里写的是 t(`cp.wallet.error${code}`)，静态扫描抓不到字面量。',
    dims: [
      ['静态扫描能看到吗', '看不到 —— 会被判成死 key 清理掉'],
      ['驱动源是谁', 'key 字符串本身分不出来，后端 code 或前端枚举都可能'],
    ],
    answer: '登记进 dynamicWhitelist',
    why: '这一步只负责判「是不是动态拼接」，不负责「谁驱动的」。后端驱动型改动前要三源核对，前端枚举型读代码就能穷举。',
    probeNaming: {
      keys: ['cp.wallet.error410', 'common.keys.DATE', 'cp.wallet.entry.title'],
      whitelist: ['^cp\\.wallet\\.error\\d+$'],
    },
    code: `// demo-i18n.config.json
"dynamicWhitelist": ["^cp\\\\.wallet\\\\.error\\\\d+$"]`,
  },
  {
    id: 'pair',
    title: '小语种为什么必须成对加载',
    story: 'kk 的翻译覆盖率只有 43.3%，kk/propTrade 只有 2 条而 en 有 482 条。',
    dims: [
      ['只拉 kk 会怎样', '缺翻译的 key 直接渲染成裸 key'],
      ['谁来兜底', 'fallbackLocale 那一份，要和目标语言同时拉'],
    ],
    answer: 'createModuleLoader 的 fallbackLocale',
    why: '这不是容错，是小语种的常态。写错了不会报错，只会在页面上出现一堆 key 名 —— 所以它被封进包里，不留给各接入方自己实现。',
    code: `createModuleLoader({
  locale: () => store.locale,
  fallbackLocale: 'en',        // ← 目标语言与它同时拉
  ...
})`,
    seeAlso: '在「观测工作台」切到 kk、跑剧本② 能看到成对加载的实际账单',
  },
]
