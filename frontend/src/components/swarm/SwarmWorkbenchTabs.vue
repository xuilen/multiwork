<script setup>
import { computed } from 'vue'
import zh from '../../locales/zh.js'
import en from '../../locales/en.js'

const props = defineProps({
  modelValue: { type: String, default: 'stream' },
  reviewCount: { type: Number, default: 0 },
  locale: { type: String, default: 'zh' },
})

const emit = defineEmits(['update:modelValue'])

const dict = computed(() => (props.locale === 'en' ? en : zh))

const tabs = computed(() => [
  { id: 'board', label: dict.value['swarm.tabs.board'] },
  { id: 'stream', label: dict.value['swarm.tabs.stream'] },
  { id: 'review', label: dict.value['swarm.tabs.review'], badge: props.reviewCount },
])
</script>

<template>
  <nav class="swarm-tabs" role="tablist">
    <button
      v-for="tab in tabs"
      :key="tab.id"
      type="button"
      role="tab"
      :aria-selected="modelValue === tab.id"
      :class="['swarm-tab-btn', { active: modelValue === tab.id }]"
      @click="emit('update:modelValue', tab.id)"
    >
      <span>{{ tab.label }}</span>
      <span v-if="tab.badge > 0" class="swarm-tab-badge">{{ tab.badge }}</span>
    </button>
  </nav>
</template>

<style scoped>
.swarm-tabs {
  display: inline-flex;
  gap: 6px;
  padding: 4px;
  border-radius: 10px;
  background: var(--surface-muted, #edf2f5);
}
.swarm-tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary, #4d606c);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.swarm-tab-btn.active {
  background: var(--surface, #ffffff);
  color: var(--text-primary, #26343c);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}
.swarm-tab-badge {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  background: var(--accent-fill, #f7e3df);
  color: var(--accent, #d45f52);
}
</style>
