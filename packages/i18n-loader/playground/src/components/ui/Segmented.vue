<script setup>
defineProps({ modelValue: [String, Number], options: Array, disabled: Boolean })
defineEmits(['update:modelValue'])
</script>

<template>
  <div class="seg">
    <button v-for="o in options" :key="o.value" :class="{ on: o.value === modelValue }"
            :disabled="disabled" @click="$emit('update:modelValue', o.value)">{{ o.label }}</button>
  </div>
</template>

<style scoped>
.seg { display: inline-flex; border: 1px solid var(--line); border-radius: var(--r-md);
  overflow: hidden; font-size: var(--fs-sm) }
.seg button { border: 0; background: var(--panel); color: var(--dim);
  padding: var(--sp-2) var(--sp-4); cursor: pointer; font-size: var(--fs-sm) }
.seg button.on { background: var(--ink); color: var(--bg) }
.seg button:disabled { opacity: .45; cursor: default }
</style>
