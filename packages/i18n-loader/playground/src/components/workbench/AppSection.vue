<script setup>
import { computed } from 'vue'
import { useCore } from '../../composables/useCore'
import TKey from './TKey.vue'

/** 假 App 的一个内容区块。原生版是 SECTION 映射表拼 innerHTML，这里改模板分派 */
const p = defineProps({ sec: Object })
const { s, A } = useCore()
const MENU_IC = ['💰', '📊', '🎁', '🪪', '📈', '🏆', '⭐', '⚙️']
const tiers = computed(() => (s.value, p.sec.arrayKeys?.[0] ? A.tArray(p.sec.arrayKeys[0]) : []))
</script>

<template>
  <div class="menu-grid" v-if="sec.type === 'menu'">
    <div v-for="(k, i) in sec.keys" :key="k" class="mi">
      <div class="ic">{{ MENU_IC[i % 8] }}</div><div class="mtxt"><TKey :k="k" /></div>
    </div>
  </div>

  <div v-else-if="sec.type === 'banner'" v-for="k in sec.keys" :key="k" class="bannerbox">📣 <TKey :k="k" /></div>

  <div v-else-if="sec.type === 'balance'" class="balcard">
    <div class="lbl"><TKey v-if="sec.keys[0]" :k="sec.keys[0]" /></div>
    <div class="amt">$ 12,340.55</div>
    <div style="font-size:10.5px;opacity:.75"><TKey v-if="sec.keys[1]" :k="sec.keys[1]" /></div>
  </div>

  <div v-else-if="sec.type === 'buttons'" class="btnrow">
    <button v-for="(k, i) in sec.keys" :key="k" class="ab" :class="{ sec: i }" @click="A.commandToast(k)">
      <TKey :k="k" /></button>
  </div>

  <table v-else-if="sec.type === 'table'" class="apptable"><tbody>
    <tr><th v-for="k in sec.keys.slice(0, 4)" :key="k"><TKey :k="k" /></th></tr>
    <tr><td>08-25</td><td>+ $500.00</td><td>USD</td><td>✓</td></tr>
    <tr><td>08-24</td><td>− $120.00</td><td>USD</td><td>✓</td></tr>
    <tr><td v-for="k in sec.keys.slice(4, 8)" :key="k"><TKey :k="k" /></td></tr>
  </tbody></table>

  <div v-else-if="sec.type === 'notice'" class="noticebar">
    <template v-for="k in sec.keys" :key="k">🔔 <TKey :k="k" />　</template>
  </div>

  <div v-else-if="sec.type === 'cards'" class="cardlist">
    <div v-for="k in sec.keys" :key="k" class="ci"><TKey :k="k" /></div>
  </div>

  <div v-else-if="sec.type === 'form'" class="formbox">
    <div v-for="k in sec.keys" :key="k" class="fr"><label><TKey :k="k" /></label><input class="inp" placeholder="…"></div>
  </div>

  <div v-else-if="sec.type === 'steps'" class="stepbar">
    <div v-for="(k, i) in sec.keys" :key="k" class="st" :class="{ done: i < 2 }"><TKey :k="k" /></div>
  </div>

  <template v-else-if="sec.type === 'tiers'">
    <div v-for="k in sec.keys" :key="k" class="tierbox">🏅 <TKey :k="k" /></div>
    <div v-if="tiers.length" class="tierbox"><b>等级权益</b><ul><li v-for="x in tiers" :key="x">{{ x }}</li></ul></div>
    <div v-else class="tier-empty">⚠️ 等级权益列表消失 —— 数组式取值在模块未加载时静默返回空数组（C1 现场）。</div>
  </template>
</template>
