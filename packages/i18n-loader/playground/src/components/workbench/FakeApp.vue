<script setup>
import { computed } from 'vue'
import { useCore } from '../../composables/useCore'
import AppSection from './AppSection.vue'
import TKey from './TKey.vue'

const { s, A } = useCore()
const page = computed(() => s.value.pages?.[s.value.route])
const activeTab = computed(() => page.value?.tabs?.find(t => t.id === s.value.activeTab))
const stat = computed(() => {
  // 必须直接读 s.value 建立依赖：page 是 computed 且返回同一对象引用，
  // triggerRef 后它虽重新求值但 hasChanged 判定未变，不会把更新传下来（卸载模块时 legend 不刷新就是这个坑）
  s.value
  const ks = [...(page.value?.sections ?? []).flatMap(x => x.keys), ...(activeTab.value?.keys ?? [])]
  const c = { hit: 0, fallback: 0, missing: 0 }
  ks.forEach(k => c[A.keyState(k)]++)
  return { n: ks.length, ...c }
})
</script>

<template>
  <div class="appwrap">
    <div class="appframe">
      <div class="abar">demo-brand<span>CP 后台（演示）</span></div>
      <div class="anav">
        <button v-for="(pg, p) in (s.pages ?? {})" :key="p"
                :class="{ act: s.route === p }" @click="A.navigate(p)">{{ pg.icon }} {{ pg.title }}</button>
      </div>
      <div class="abody">
        <AppSection v-for="(sec, i) in (page?.sections ?? [])" :key="i" :sec="sec" />
        <template v-if="page?.tabs?.length">
          <div class="tabbar">
            <button :class="{ act: !s.activeTab }" @click="A.openTab(null)">概览</button>
            <button v-for="t in page.tabs" :key="t.id" :class="{ act: s.activeTab === t.id }"
                    @click="A.openTab(t.id)">{{ t.label }}</button>
          </div>
          <div v-if="activeTab" class="cardlist">
            <div v-for="k in activeTab.keys" :key="k" class="ci"><TKey :k="k" /></div>
          </div>
        </template>
      </div>
      <div class="toasts">
        <div v-for="(t, i) in s.toasts" :key="i" class="toast" :class="{ frozen: t.frozen }">
          <template v-if="t.frozen">⚠️ </template>{{ t.text }}<template v-if="t.frozen">（定格为裸 key · C2 现场）</template>
        </div>
      </div>
    </div>
    <div class="legend">
      本页 {{ stat.n }} 条文案：<b class="ok">{{ stat.hit }}</b> 正常 ·
      <b class="amb">{{ stat.fallback }}</b> 英文兜底 · <b class="bad">{{ stat.missing }}</b> 裸 key
    </div>
  </div>
</template>

<style>
/* ⚠️ 这里的颜色**故意硬编码**，不要换成 var(--*)。
   FakeApp 是「被观测的假 CP 后台」，模仿真实产品外观；它不是 playground 的 UI，
   不该跟着 playground 切主题 —— 就像 iframe 里的第三方页面不跟宿主主题走。
   playground 自身的组件一律用语义 token（见 styles/tokens.css）。 */
/* 不能用 scoped：菜单/表单/表格这些元素由子组件 AppSection 渲染，
   而 scoped 只给子组件根元素加 scope 属性，内部元素一律选不中（曾导致假 App 样式整片失效）。
   改用 .appwrap 前缀隔离 —— 类名 .mi/.st/.ic 太通用，不加前缀会污染全局。 */

/* 假 App 是「被测物」：刻意保持浅色皮肤（深色观测台包浅色设备窗口），色值不跟主题 token 走 */
.appwrap {padding:16px;position:sticky;top:50px;align-self:start}
.appwrap .appframe {border-radius:12px;overflow:hidden;background:#f6f7f9;color:#1c2330;border:1px solid #2a3244;position:relative}
.appwrap .abar {background:#25355c;color:#fff;padding:10px 14px;font-weight:700;font-size:12.5px}
.appwrap .abar span {opacity:.6;font-weight:400;margin-left:6px}
.appwrap .anav {display:flex;background:#1c2a4c;padding:0 6px;overflow-x:auto}
.appwrap .anav button {padding:9px 11px;font-size:11.5px;color:#9fb0d4;background:none;border:0;cursor:pointer;white-space:nowrap}
.appwrap .anav button.act {color:#fff;box-shadow:inset 0 -2px #fff;font-weight:600}
.appwrap .abody {padding:14px;min-height:300px}
.appwrap .t.miss {color:#c23a37;border-bottom-color:#c23a37;font-family:var(--mono);font-size:.92em}
.appwrap .t.fb {color:#9a7b1c}
.appwrap .menu-grid {display:grid;grid-template-columns:repeat(4,1fr);gap:7px}
.appwrap .menu-grid .mi {background:#fff;border:1px solid #e6e9ef;border-radius:9px;padding:9px 5px;text-align:center;font-size:11px;overflow:hidden}
/* 长英文文案（如 "Manage your strategies, returns & risk"）在 93px 列宽里会逐字换行，
   把菜单撑到 300px+。两行截断，全文交给 title —— 这里演示的是「词条到没到」，不是排版 */
.appwrap .menu-grid .mi .mtxt { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical;
  overflow:hidden; line-height:1.35; word-break:break-word }
.appwrap .menu-grid .mi .ic {font-size:18px}
.appwrap .bannerbox {background:linear-gradient(100deg,#eef3fd,#e8f6ee);border-radius:9px;padding:10px 13px;margin-top:9px;font-size:11.5px}
.appwrap .balcard {background:#25355c;color:#fff;border-radius:11px;padding:14px;margin-bottom:10px}
.appwrap .balcard .lbl {font-size:11px;opacity:.8}
.appwrap .balcard .amt {font:800 24px/1.3 var(--mono)}
.appwrap .btnrow {display:flex;gap:7px;margin:9px 0}
.appwrap .btnrow .ab {flex:1;padding:9px 0;border:0;border-radius:8px;background:#3b5bdb;color:#fff;font-size:12px;cursor:pointer}
.appwrap .btnrow .ab.sec {background:#fff;color:#2d4f8f;border:1px solid #dbe1ec}
.appwrap .apptable {width:100%;border-collapse:collapse;font:11px/1.5 var(--mono);background:#fff;border-radius:9px;overflow:hidden;margin-top:5px}
.appwrap .apptable th {font-family:-apple-system,sans-serif;text-align:left;color:#8a94a6;font-size:10px;padding:6px 8px;border-bottom:1px solid #eef0f4;background:#fafbfc}
.appwrap .apptable td {padding:6px 8px;border-bottom:1px solid #f3f5f8}
.appwrap .noticebar {background:#fff8e6;border:1px solid #f2e3b3;border-radius:8px;padding:8px 10px;font-size:11px;margin-top:9px;display:flex;gap:9px;flex-wrap:wrap}
.appwrap .tabbar {display:flex;border-bottom:1px solid #e6e9ef;margin:11px 0 9px}
.appwrap .tabbar button {padding:7px 14px;border:0;background:none;font-size:12px;cursor:pointer;color:#8a94a6;border-bottom:2px solid transparent}
.appwrap .tabbar button.act {color:#2d4f8f;border-bottom-color:#2d4f8f;font-weight:600}
.appwrap .cardlist {display:grid;grid-template-columns:1fr 1fr;gap:7px}
.appwrap .cardlist .ci {background:#fff;border:1px solid #e6e9ef;border-radius:9px;padding:9px;font-size:11.5px}
.appwrap .formbox .fr {margin-bottom:8px}
.appwrap .formbox label {display:block;font-size:10.5px;color:#8a94a6;margin-bottom:2px}
.appwrap .formbox .inp {width:100%;padding:7px 10px;border:1px solid #e2e6ed;border-radius:7px;font-size:11.5px;background:#fff}
.appwrap .stepbar {display:flex;margin-bottom:11px}
.appwrap .stepbar .st {flex:1;text-align:center;font-size:10.5px;position:relative;padding-top:20px;color:#8a94a6}
.appwrap .stepbar .st::before {content:'';position:absolute;top:3px;left:50%;transform:translateX(-50%);width:13px;height:13px;border-radius:50%;background:#d8dce2}
.appwrap .stepbar .st.done::before {background:#3fa06a}
.appwrap .tierbox {background:#fff;border:1px solid #e6e9ef;border-radius:9px;padding:10px;margin-bottom:7px;font-size:11.5px}
.appwrap .tierbox ul {margin:5px 0 0;padding-left:16px;font-size:11px}
.appwrap .tier-empty {background:#fdeeee;border:1px dashed #d25d5a;border-radius:8px;padding:10px;font-size:11px;color:#b04a47}
.appwrap .toasts {position:absolute;left:50%;transform:translateX(-50%);top:52px;z-index:50;display:flex;flex-direction:column;gap:6px;pointer-events:none;width:88%}
.appwrap .toast {background:#2b3852;color:#fff;border-radius:8px;padding:8px 13px;font-size:12px;box-shadow:0 6px 18px rgba(0,0,0,.35)}
.appwrap .toast.frozen {background:#7a3b3b;font-family:var(--mono);font-size:11px}
.appwrap .legend {font-size:11px;color:var(--dim);margin-top:10px;padding:0 3px}
.appwrap .kqr .val.miss {color:var(--bad)}
.appwrap .legend .ok { color: var(--green) } .legend .amb { color: var(--amber) } .legend .bad { color: var(--red) }
</style>
