<script setup>
import { ref, watch, computed } from 'vue'
import { useCore } from '../../composables/useCore'

/** 原页把这 90 行弹窗复制了两份（时间线一份、模块地图一份），抽成组件即消掉重复 */
const p = defineProps({ mod: String })
const emit = defineEmits(['close'])
const { s, A } = useCore()
const d = ref(null)

watch(() => p.mod, async m => { d.value = m ? await A.moduleDetail(m) : null }, { immediate: true })

const enKeys = computed(() => d.value?.byLocale?.en?.keys ?? 0)
const rows = computed(() => Object.entries(d.value?.byLocale ?? {})
  .filter(([, v]) => v && typeof v === 'object' && 'keys' in v)
  .map(([loc, v]) => ({ loc, ...v, cover: enKeys.value ? v.keys / enKeys.value * 100 : 100 })))
const isLoaded = computed(() => d.value && (d.value.mod === 'core' || d.value.loaded.length))
const load = async () => { await A.loadModules([p.mod], '模块详情手动加载'); A.recompute(); A.emit() }
</script>

<template>
  <div v-if="d" class="mask" @click="emit('close')">
    <div class="modal" @click.stop>
      <div class="mh"><b>{{ d.mod }}</b><span class="x" @click="emit('close')">✕</span></div>

      <p class="intro">这是切分产物里的一个桶：以下方前缀开头的 key 都会分发进它，用户访问匹配路由时按需下载。</p>

      <div class="state" :class="{ on: isLoaded }">
        <template v-if="d.mod === 'core'">● core 常驻首屏 —— 它是唯一不懒加载的桶</template>
        <template v-else-if="d.loaded.length">● 已加载（{{ d.loaded.join('、') }}）—— 页面上它的 key 显示正常</template>
        <template v-else>○ 尚未加载 —— 现在页面上用到它的 key 会显示裸 key
          <button class="loadbtn" @click="load">立即加载</button></template>
      </div>

      <div class="sec">各语言体积与翻译覆盖率</div>
      <table class="lt"><tbody>
        <tr><th>语言</th><th>keys</th><th>gz</th><th>覆盖率（相对 en）</th></tr>
        <tr v-for="r in rows" :key="r.loc">
          <td class="mono">{{ r.loc }}</td><td class="mono">{{ r.keys }}</td><td class="mono">{{ r.gzKB }} KB</td>
          <td class="mono" :class="{ low: r.cover < 60 }">{{ r.cover.toFixed(0) }}%
            <span v-if="r.cover < 60" class="lown">缺的走 en 兜底 → 必须成对加载</span></td>
        </tr>
      </tbody></table>

      <div class="sec">认领的 key 前缀（最长前缀优先）</div>
      <div class="chips"><span v-for="x in d.prefixes" :key="x" class="c">{{ x }}</span>
        <span v-if="!d.prefixes.length" class="dim">（无显式前缀，作为兜底桶接收未认领的 key）</span></div>
      <p class="note">同时匹配多个前缀时取最长的：<code>wallet.earn.x</code> 归 walletEarn 而非 wallet。</p>

      <template v-if="d.routes">
        <div class="sec">触发它的路由</div>
        <code class="rt">{{ d.routes }}</code>
      </template>

      <div class="sec">样例词条 <span class="dim">— 感受这个桶装的是什么文案</span></div>
      <div class="samples">
        <div v-for="([k, v]) in d.samples" :key="k" class="sp2"><code>{{ k }}</code><span>{{ v }}</span></div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mask { position: fixed; inset: 0; background: rgba(0, 0, 0, .5); z-index: 60; display: flex;
  align-items: center; justify-content: center; padding: var(--sp-5) }
.modal { background: var(--panel); border: 1px solid var(--line); border-radius: var(--r-lg);
  width: 620px; max-height: 84vh; overflow: auto; padding: var(--sp-4) var(--sp-5); box-shadow: var(--sh-pop) }
.mh { display: flex; align-items: center; font-size: var(--fs-md) }
.mh b { flex: 1 } .mh .x { cursor: pointer; color: var(--dim) }
.intro { font-size: var(--fs-sm); color: var(--dim); margin-top: 6px; line-height: 1.6 }
.state { margin-top: var(--sp-3); padding: var(--sp-2) 11px; border-radius: var(--r-sm);
  background: var(--soft); font-size: var(--fs-sm); color: var(--dim) }
.state.on { color: var(--green) }
.loadbtn { margin-left: var(--sp-2); padding: 3px 10px; border: 1px solid var(--blue); background: none;
  color: var(--blue); border-radius: var(--r-sm); font-size: var(--fs-xs); cursor: pointer }
.sec { font-size: var(--fs-sm); font-weight: 700; margin: var(--sp-4) 0 6px }
.sec .dim, .dim { color: var(--dim); font-weight: 400 }
.lt { width: 100%; border-collapse: collapse; font-size: var(--fs-sm) }
.lt th, .lt td { text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--line) }
.lt th { color: var(--dim); font-weight: 500; font-size: var(--fs-xs) }
.mono { font-family: var(--mono) }
.lt .low { color: var(--amber) }
.lown { font-size: var(--fs-xs); margin-left: 6px }
.chips { display: flex; gap: 5px; flex-wrap: wrap }
.chips .c { font: var(--fs-mx) var(--mono); border: 1px solid var(--line); border-radius: var(--r-sm);
  padding: 2px 7px; color: var(--violet) }
.note { font-size: var(--fs-xs); color: var(--dim); margin-top: 6px }
.note code, .rt { font-family: var(--mono); background: var(--soft); border-radius: 4px; padding: 1px 5px }
.samples { display: flex; flex-direction: column; gap: 3px }
.sp2 { display: grid; grid-template-columns: 220px 1fr; gap: var(--sp-2); font-size: var(--fs-xs) }
.sp2 code { font: var(--fs-mx) var(--mono); color: var(--violet); overflow: hidden; text-overflow: ellipsis }
.sp2 span { color: var(--dim) }
</style>
