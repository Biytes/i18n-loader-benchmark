<script setup>
import { ref, computed, shallowRef } from 'vue'
import { makeBucketOf, buildOwnerIndex } from '@demo/i18n-loader/splitter'
import { validateKey } from '@demo/i18n-loader/naming'

/**
 * 结构浏览器：桶 → 认领规则 → 二级前缀 → 叶子 key。
 *
 * 叶子不走网络 —— 组件手上有 full，按前缀本地筛就行。
 * 带上叶子的话一万条 key 会让响应体从 175KB 涨到 969KB，还得在浏览器里再解析一遍。
 *
 * 命名体检也按需算。不是因为慢（实测全量一万条约 66ms），而是因为它挂在 computed 上会
 * 随每次交互重算 —— 展开一个前缀就重跑一万条毫无必要。展开哪几十条算哪几十条。
 */
const props = defineProps({
  tree: { type: Array, required: true },
  full: { type: Object, required: true },
  map: { type: Object, required: true },
})

const openB = ref(new Set())   // 展开的桶
const openR = ref(new Set())   // 展开的规则
const openP = ref(new Set())   // 展开的二级前缀
const toggle = (set, id) => { const s = new Set(set.value); s.has(id) ? s.delete(id) : s.add(id); set.value = s }

const q = ref('')
const viaFilter = ref('')
const PREFIX_PAGE = 40
const shown = ref({})   // ruleId -> 已显示多少个前缀

const cfg = computed(() => ({ map: props.map }))
const bucketOf = computed(() => makeBucketOf(props.map, buildOwnerIndex(props.map)))

/** 某个二级前缀下的叶子，本地筛 */
const leavesOf = (prefix) =>
  Object.keys(props.full)
    .filter((k) => k === prefix || k.startsWith(prefix + '.'))
    .sort()
    .map((key) => ({ key, bad: validateKey(key, cfg.value).map((i) => i.code) }))

/** 搜索模式：跨全量找 key，直接告诉你它归哪、有没有命名问题 */
const hits = computed(() => {
  const s = q.value.trim()
  if (s.length < 2) return null
  const all = Object.keys(props.full).filter((k) => k.toLowerCase().includes(s.toLowerCase()))
  return {
    total: all.length,
    rows: all.slice(0, 100).map((key) => ({
      key,
      bucket: bucketOf.value(key),
      bad: validateKey(key, cfg.value).map((i) => i.code),
    })),
  }
})

const VIA_LABEL = { 1: '① 白名单', 2: '② 前缀', 3: '③ 分组', 4: '④ 无人认领' }
const visibleRules = (b) => (viaFilter.value ? b.rules.filter((r) => r.via === viaFilter.value) : b.rules)
const visibleBuckets = computed(() =>
  viaFilter.value ? props.tree.filter((b) => b.rules.some((r) => r.via === viaFilter.value)) : props.tree
)
</script>

<template>
<div class="st">
  <div class="bar">
    <input v-model="q" class="inp" placeholder="搜 key（≥2 字符，跨全量搜，告诉你它归哪个桶）">
    <div class="vf">
      <button :class="{ on: !viaFilter }" @click="viaFilter = ''">全部</button>
      <button v-for="(l, k) in VIA_LABEL" :key="k" :class="{ on: viaFilter === k }"
              @click="viaFilter = viaFilter === k ? '' : k">{{ l }}</button>
    </div>
  </div>

  <!-- 搜索结果 -->
  <div v-if="hits" class="hits">
    <div class="hh">命中 {{ hits.total }} 条{{ hits.total > 100 ? '，显示前 100' : '' }}</div>
    <div v-for="r in hits.rows" :key="r.key" class="hit">
      <span class="k">{{ r.key }}</span>
      <span class="bk" :class="{ core: r.bucket === map.coreModule }">{{ r.bucket }}</span>
      <span v-for="b in r.bad" :key="b" class="bad">{{ b }}</span>
    </div>
    <p v-if="!hits.rows.length" class="empty">没有命中的 key</p>
  </div>

  <!-- 结构树 -->
  <template v-else>
    <div v-for="b in visibleBuckets" :key="b.module" class="bucket">
      <div class="bh" @click="toggle(openB, b.module)">
        <span class="caret">{{ openB.has(b.module) ? '▼' : '▶' }}</span>
        <span class="dot" :class="{ core: b.isCore }" />
        <b>{{ b.module }}</b>
        <span class="meta">{{ b.keys.toLocaleString() }} keys · {{ b.gzKB }}KB</span>
        <span v-if="b.isCore" class="pill">常驻首屏</span>
        <span v-else-if="b.routes" class="mono rt">{{ b.routes }}</span>
      </div>

      <div v-if="openB.has(b.module)" class="rules">
        <div v-for="r in visibleRules(b)" :key="r.rule" class="rule">
          <div class="rh" @click="toggle(openR, b.module + r.rule)">
            <span class="caret">{{ openR.has(b.module + r.rule) ? '▼' : '▶' }}</span>
            <span class="rname" :class="'via' + r.via">{{ r.rule }}</span>
            <span class="meta">{{ r.count.toLocaleString() }} keys · {{ r.prefixes.length }} 个二级前缀</span>
          </div>

          <div v-if="openR.has(b.module + r.rule)" class="prefixes">
            <template v-for="p in r.prefixes.slice(0, shown[b.module + r.rule] || PREFIX_PAGE)" :key="p.prefix">
              <div class="ph" @click="toggle(openP, p.prefix)">
                <span class="caret">{{ openP.has(p.prefix) ? '▼' : '▶' }}</span>
                <span class="mono">{{ p.prefix }}.*</span>
                <span class="cnt">{{ p.count }}</span>
              </div>
              <div v-if="openP.has(p.prefix)" class="leaves">
                <div v-for="l in leavesOf(p.prefix)" :key="l.key" class="leaf">
                  <span class="mono">{{ l.key }}</span>
                  <span v-for="x in l.bad" :key="x" class="bad">{{ x }}</span>
                </div>
              </div>
            </template>
            <button v-if="r.prefixes.length > (shown[b.module + r.rule] || PREFIX_PAGE)" class="more"
                    @click="shown[b.module + r.rule] = (shown[b.module + r.rule] || PREFIX_PAGE) + 200">
              还有 {{ r.prefixes.length - (shown[b.module + r.rule] || PREFIX_PAGE) }} 个前缀，再显示 200 个
            </button>
          </div>
        </div>
      </div>
    </div>
  </template>
</div>
</template>

<style scoped>
.st { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--panel) }
.bar { display: flex; gap: var(--sp-2); padding: var(--sp-2); border-bottom: 1px solid var(--line); flex-wrap: wrap }
.inp { flex: 1; min-width: 260px; background: var(--soft); border: 1px solid var(--line);
  border-radius: var(--r-sm); color: var(--ink); font: var(--fs-xs) var(--mono); padding: 6px var(--sp-2) }
.vf { display: flex; gap: 4px }
.vf button { border: 1px solid var(--line); background: var(--soft); color: var(--dim);
  border-radius: var(--r-sm); padding: 4px 9px; font-size: var(--fs-mx); cursor: pointer; white-space: nowrap }
.vf button.on { border-color: var(--blue); color: var(--blue) }

.bucket { border-bottom: 1px solid var(--line) }
.bucket:last-child { border-bottom: 0 }
.bh { display: flex; align-items: center; gap: var(--sp-2); padding: 7px var(--sp-3); cursor: pointer }
.bh:hover { background: var(--soft) }
.caret { color: var(--dim); font-size: 9px; width: 10px; flex: none }
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--blue); flex: none }
.dot.core { background: var(--amber) }
.bh b { font-family: var(--mono); font-size: var(--fs-sm) }
.meta { color: var(--dim); font: var(--fs-xs) var(--mono) }
.pill { font-size: var(--fs-mx); color: var(--amber); border: 1px solid var(--amber);
  border-radius: var(--r-full); padding: 1px 7px }
.rt { color: var(--grey); margin-left: auto }

.rules { padding-left: var(--sp-4); border-left: 1px solid var(--line); margin-left: var(--sp-4) }
.rh { display: flex; align-items: center; gap: var(--sp-2); padding: 4px var(--sp-2); cursor: pointer }
.rh:hover { background: var(--soft) }
.rname { font: var(--fs-xs) var(--mono) }
.rname.via1 { color: var(--violet) }
.rname.via2 { color: var(--green) }
.rname.via3 { color: var(--blue) }
.rname.via4 { color: var(--amber) }

.prefixes { padding-left: var(--sp-4); border-left: 1px solid var(--line); margin-left: var(--sp-2) }
.ph { display: flex; align-items: center; gap: var(--sp-2); padding: 2px var(--sp-2); cursor: pointer;
  font-size: var(--fs-xs) }
.ph:hover { background: var(--soft) }
.cnt { color: var(--dim); font: var(--fs-mx) var(--mono); margin-left: auto }
.leaves { padding-left: var(--sp-5); max-height: 320px; overflow-y: auto }
.leaf { display: flex; align-items: center; gap: 6px; padding: 1px 0; font-size: var(--fs-mx) }
.mono { font-family: var(--mono); font-size: var(--fs-xs) }
.bad { font: var(--fs-mx) var(--mono); background: rgba(232, 176, 75, .16); color: var(--amber);
  border-radius: 3px; padding: 0 4px }
.more { margin: 4px 0 6px; border: 1px dashed var(--line); background: none; color: var(--dim);
  border-radius: var(--r-sm); padding: 4px 10px; font-size: var(--fs-xs); cursor: pointer }
.more:hover { border-color: var(--violet); color: var(--violet) }

.hits { padding: var(--sp-2) var(--sp-3) }
.hh { font-size: var(--fs-xs); color: var(--dim); margin-bottom: var(--sp-2) }
.hit { display: flex; align-items: center; gap: 6px; padding: 2px 0; font-size: var(--fs-xs) }
.hit .k { font-family: var(--mono); flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.bk { font: var(--fs-mx) var(--mono); color: var(--green) }
.bk.core { color: var(--amber) }
.empty { color: var(--dim); font-size: var(--fs-sm) }
</style>
