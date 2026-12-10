/**
 * i18n-monitor —— 可嵌入任意工程的 i18n 加载监控探针。
 *
 * 定位：不只服务 playground。把它挂进真实 CP（或任何用 i18n-loader 的工程），
 * 每次用户操作后它告诉你：这一步下载了哪些词条包、多大、多久、相比全量基线省了多少。
 *
 * 最小接入（真实工程里三行）：
 *   import { createI18nMonitor } from '@demo/i18n-loader/monitor'
 *   const mon = createI18nMonitor({ baselineKB: 298.5, match: /i18n|locale|modules/ })
 *   mon.mount()          // 右下角浮球 + 面板；不调用则纯数据模式（mon.ops 自己消费）
 *
 * 只在测试/预发环境挂载 —— 它会 observe 全部 resource timing，生产环境没必要带着。
 *
 * 捕获方式（三选一可叠加）：
 *   ① 自动：PerformanceObserver 抓所有匹配 match 的资源请求，归入"当前操作"
 *   ② 手动：mon.op('打开钱包页') 标记操作边界；mon.track({name, bytes, ms, meta}) 记单条
 *   ③ 包装：const wrapped = mon.wrapLoader(i18nLoader) —— 记录每次调用的语言/耗时/结果
 *
 * 零依赖、Shadow DOM（不污染宿主样式）、可 mon.destroy() 摘除。
 */
export interface MonitorItem {
  /** 资源名（自动捕获时取 URL 末两段） */
  name: string;
  /** 传输体积（KB）。生产走 gzip/brotli 时即压缩后大小 */
  kb: number;
  ms: number;
  meta?: string;
}

export interface MonitorOp {
  ts: string;
  label: string;
  items: MonitorItem[];
  totalKB: number;
  totalMs: number;
  /** 从挂载至今的累计体积 */
  cumKB: number;
}

export interface MonitorOptions {
  /** 老方案全量基线（gz KB），给了才能算省了多少 */
  baselineKB?: number;
  /** 哪些资源算 i18n。默认 /i18n|locale|modules/ */
  match?: RegExp;
  maxOps?: number;
  title?: string;
}

interface CurrentOp {
  ts: string;
  label: string;
  items: MonitorItem[];
  t0: number;
}

export interface MonitorState {
  ops: MonitorOp[];
  current: CurrentOp | null;
  totalKB: number;
  listeners: Set<(s: MonitorState) => void>;
}

export interface I18nMonitor {
  op(label: string): I18nMonitor;
  track(item: { name: string; kb?: number; bytes?: number; ms?: number; meta?: string }): void;
  settle(): void;
  wrapLoader<T extends (o: any) => Promise<any>>(loaderFn: T): T;
  mount(container?: HTMLElement): I18nMonitor;
  destroy(): void;
  observe(): void;
  readonly ops: MonitorOp[];
  readonly totalKB: number;
  onChange(f: (s: MonitorState) => void): () => void;
}

export function createI18nMonitor(opts: MonitorOptions = {}): I18nMonitor {
  const cfg = {
    baselineKB: opts.baselineKB ?? 0,          // 老方案全量基线（gz KB），用于算收益
    match: opts.match ?? /i18n|locale|modules/,
    maxOps: opts.maxOps ?? 50,
    title: opts.title ?? 'i18n monitor',
  }

  const state: MonitorState = {
    ops: [],
    current: null,         // 当前操作（未封账）
    totalKB: 0,
    listeners: new Set(),
  }
  const emit = () => state.listeners.forEach(f => f(state))

  /** 空闲自动封账的定时器 */
  let settleTimer: ReturnType<typeof setTimeout> | undefined

  function ensureOp(label = '（未标记的操作）'): CurrentOp {
    if (!state.current) {
      state.current = { ts: new Date().toLocaleTimeString('zh-CN', { hour12: false }), label, items: [], t0: performance.now() }
    }
    return state.current
  }

  /** 标记一次用户操作的开始；之后的下载都归这一笔，直到下一次 op() 或 settle() */
  function op(label: string): I18nMonitor {
    settle()
    state.current = { ts: new Date().toLocaleTimeString('zh-CN', { hour12: false }), label, items: [], t0: performance.now() }
    // 空闲 1.2s 自动封账：真实工程里没人手动 settle
    clearTimeout(settleTimer); settleTimer = setTimeout(settle, 1200)
    return api
  }

  /** 封账：当前操作落入 ops */
  function settle(): void {
    const c = state.current
    if (!c) return
    state.current = null
    const totalKB = c.items.reduce((s, i) => s + i.kb, 0)
    state.totalKB += totalKB
    state.ops.unshift({
      ts: c.ts, label: c.label, items: c.items,
      totalKB: +totalKB.toFixed(1),
      totalMs: +(performance.now() - c.t0).toFixed(0),
      cumKB: +state.totalKB.toFixed(1),
    })
    if (state.ops.length > cfg.maxOps) state.ops.pop()
    emit(); render()
  }

  /** 手动记一条下载 */
  function track(item: { name: string; kb?: number; bytes?: number; ms?: number; meta?: string }): void {
    ensureOp().items.push({ name: item.name, kb: +(item.kb ?? (item.bytes ?? 0) / 1024), ms: +(item.ms ?? 0).toFixed(0), meta: item.meta })
    clearTimeout(settleTimer); settleTimer = setTimeout(settle, 1200)
    emit()
  }

  /** ① 自动捕获：网络面板级零侵入 */
  let po: PerformanceObserver | null = null
  function observe(): void {
    if (po || typeof PerformanceObserver === 'undefined') return
    po = new PerformanceObserver(list => {
      for (const e of list.getEntries() as PerformanceResourceTiming[]) {
        if (!cfg.match.test(e.name)) continue
        track({
          name: e.name.split('/').slice(-2).join('/').split('?')[0],
          bytes: e.transferSize || e.encodedBodySize || 0,
          ms: e.duration,
          meta: e.transferSize === 0 ? 'cache' : undefined,
        })
      }
    })
    po.observe({ entryTypes: ['resource'] })
  }

  /** ③ 包装 i18nLoader：记录每次调用 */
  function wrapLoader<T extends (o: any) => Promise<any>>(loaderFn: T): T {
    return (async function wrapped(options: any) {
      const t0 = performance.now()
      const r = await loaderFn(options)
      track({ name: `i18nLoader(${options?.language ?? '?'})`,
              kb: JSON.stringify(r?.data ?? {}).length / 1024 * 0.35,   // 估 gz
              ms: performance.now() - t0,
              meta: `v${r?.version ?? '?'} · ${Object.keys(r?.data ?? {}).length} keys` })
      return r
    }) as unknown as T
  }

  // ── 浮球 + 面板（Shadow DOM，样式与宿主完全隔离）──────────
  let host: HTMLElement | null = null, sh: ShadowRoot | null = null
  function mount(container: HTMLElement = document.body): I18nMonitor {
    if (host) return api
    host = document.createElement('div')
    host.id = 'i18n-monitor-host'
    sh = host.attachShadow({ mode: 'open' })
    sh.innerHTML = `<style>
      :host{all:initial}
      .ball{position:absolute;right:14px;bottom:14px;width:46px;height:46px;border-radius:50%;cursor:pointer;z-index:99999;
        background:linear-gradient(135deg,#5b8def,#a78bfa);display:flex;align-items:center;justify-content:center;
        font:700 10px/1 -apple-system,sans-serif;color:#fff;box-shadow:0 4px 16px rgba(30,50,120,.45);user-select:none}
      .ball .n{font-size:12px;font-family:ui-monospace,Menlo,monospace}
      .panel{position:absolute;right:14px;bottom:68px;width:340px;max-height:420px;overflow:auto;z-index:99999;display:none;
        background:#151c2e;color:#e2e8f4;border:1px solid #26304a;border-radius:12px;padding:12px;
        font:12px/1.55 -apple-system,"PingFang SC",sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.5)}
      .panel.open{display:block}
      .hd{display:flex;align-items:baseline;gap:8px;margin-bottom:8px}
      .hd b{font-size:12.5px}
      .hd .sum{margin-left:auto;font-family:ui-monospace,Menlo,monospace;font-size:11px;color:#8494b4}
      .save{color:#34d399;font-weight:700}
      .o{border:1px solid #26304a;border-radius:9px;padding:8px 10px;margin-bottom:7px;background:#1a2338}
      .o .l{display:flex;gap:8px;align-items:baseline}
      .o .l .t{font-family:ui-monospace,Menlo,monospace;font-size:9.5px;color:#8494b4}
      .o .l .lb{font-weight:600;font-size:12px}
      .o .l .kb{margin-left:auto;font-family:ui-monospace,Menlo,monospace;font-size:11px;color:#5b8def;white-space:nowrap}
      .it{display:flex;gap:6px;font-family:ui-monospace,Menlo,monospace;font-size:10.5px;color:#8494b4;padding:1.5px 0}
      .it .nm{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .it .c{color:#34d399}
      .empty{color:#8494b4;font-size:11.5px;padding:6px 0}
    </style>
    <div class="ball" part="ball"><div><div style="text-align:center">i18n</div><div class="n">0.0</div></div></div>
    <div class="panel"></div>`
    container.style.position ||= 'relative'
    container.appendChild(host)
    ;(sh.querySelector('.ball') as HTMLElement).onclick = () =>
      (sh as ShadowRoot).querySelector('.panel')!.classList.toggle('open')
    observe()
    render()
    return api
  }

  function render(): void {
    if (!sh) return
    sh.querySelector('.ball .n')!.textContent = state.totalKB.toFixed(0)
    const save = cfg.baselineKB ? ((1 - state.totalKB / cfg.baselineKB) * 100).toFixed(0) : null
    const panel = sh.querySelector('.panel')!
    panel.innerHTML = `<div class="hd"><b>${cfg.title}</b>
      <span class="sum">累计 ${state.totalKB.toFixed(1)}KB${cfg.baselineKB ? ` / 基线 ${cfg.baselineKB}KB · <span class="save">省${save}%</span>` : ''}</span></div>` +
      `<div style="font-size:10px;color:#8494b4;margin:-4px 0 8px">口径：网络实际传输字节（生产走 gzip/brotli 即压缩后大小；本地 dev 无压缩显示原始大小）</div>` +
      (state.ops.length ? state.ops.map(o => `
        <div class="o"><div class="l"><span class="t">${o.ts}</span><span class="lb">${o.label}</span>
          <span class="kb">${o.items.length ? `⬇${o.items.length} · ${o.totalKB}KB · ${o.totalMs}ms` : '0 下载'}</span></div>
          ${o.items.map(i => `<div class="it"><span class="nm">${i.name}</span>
            <span>${i.kb.toFixed(1)}KB·${i.ms}ms</span>${i.meta === 'cache' ? '<span class="c">cache</span>' : i.meta ? `<span>${i.meta}</span>` : ''}</div>`).join('')}
        </div>`).join('') : '<div class="empty">操作后这里出现加载账单。</div>')
  }

  function destroy(): void { po?.disconnect(); po = null; host?.remove(); host = null; sh = null }

  const api: I18nMonitor = { op, track, settle, wrapLoader, mount, destroy, observe,
    get ops() { return state.ops }, get totalKB() { return state.totalKB },
    onChange: (f) => (state.listeners.add(f), () => state.listeners.delete(f)) }
  return api
}
