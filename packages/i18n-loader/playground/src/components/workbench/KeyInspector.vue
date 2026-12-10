<script setup>
import { ref } from 'vue'
import { useCore } from '../../composables/useCore'

const { A } = useCore()
const q = ref('')
const r = ref(null)
const run = () => { if (q.value.trim()) r.value = A.inspectKey(q.value.trim()) }
const heal = async () => {
  await A.loadModules([r.value.mod], 'key 查询自愈')
  A.recompute(); A.emit(); run()
}
</script>

<template>
  <div>
    <div class="kq">
      <input v-model="q" @keydown.enter="run" spellcheck="false"
             placeholder="wallet.earn.history.title 或 responseMsg.4001 或随便输一个不存在的">
      <button @click="run">查</button>
    </div>
    <div v-if="r" class="kqr">
      <div class="path">{{ r.key }} → 最长前缀命中 <b>{{ r.matchedPrefix ?? '（无，兜底）' }}</b>
        → 归 <b>{{ r.mod }}</b> · {{ r.loaded ? '✅ 已加载' : '○ 未加载' }}</div>
      <div>t() 返回：<span class="val" :class="{ miss: r.status === 'missing' }">{{ r.value }}</span>
        <template v-if="r.status === 'fallback'">（英文兜底）</template>
        <template v-else-if="r.status === 'missing'">（裸 key）</template></div>
      <button v-if="!r.loaded" class="heal" @click="heal">加载 {{ r.mod }}，看它自愈 →</button>
    </div>
  </div>
</template>

<style scoped>
.kq { display: flex; gap: 6px }
.kq input { flex: 1; background: var(--soft); border: 1px solid var(--line); color: var(--ink);
  border-radius: var(--r-sm); padding: 6px 10px; font: var(--fs-ms) var(--mono) }
.kq button { background: var(--blue); color: #fff; border: 0; border-radius: var(--r-sm);
  padding: 6px 16px; font-size: var(--fs-sm); cursor: pointer }
.kqr { margin-top: 7px; font-size: var(--fs-sm); background: var(--soft); border: 1px solid var(--line);
  border-radius: var(--r-sm); padding: var(--sp-2) 10px; line-height: 1.8 }
.path { font: var(--fs-ms) var(--mono); color: var(--dim) }
.path b { color: var(--ink) }
.val { font-family: var(--mono) } .val.miss { color: var(--red) }
.heal { margin-top: 5px; padding: 4px 12px; border: 1px solid var(--blue); background: none;
  color: var(--blue); border-radius: var(--r-sm); font-size: var(--fs-xs); cursor: pointer }
</style>
