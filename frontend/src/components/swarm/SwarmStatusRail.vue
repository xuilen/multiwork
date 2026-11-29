<script setup>
import { computed } from 'vue'
import zh from '../../locales/zh.js'
import en from '../../locales/en.js'

const props = defineProps({
  run: { type: Object, required: true },
  locale: { type: String, default: 'zh' },
})

const dict = computed(() => (props.locale === 'en' ? en : zh))

const totalTokens = computed(() => {
  const input = props.run?.budget?.usedInputTokens || 0
  const output = props.run?.budget?.usedOutputTokens || 0
  return input + output
})

const maxTokens = computed(() => props.run?.budget?.maxTotalTokens || null)

const activeWorktrees = computed(() => {
  return (props.run?.tasks || []).filter((t) => Boolean(t.worktreeId))
})

const hasEstimated = computed(() => {
  return (props.run?.tasks || []).some((t) => Boolean(t.usage?.estimated))
})

function formatNumber(n) {
  return Number(n || 0).toLocaleString('en-US')
}
</script>

<template>
  <aside class="swarm-rail">
    <div v-if="run.activeGateId" class="rail-card gate-alert">
      <strong>{{ dict['swarm.rail.gateWaiting'] }}</strong>
      <code>{{ run.activeGateId }}</code>
    </div>

    <div class="rail-card">
      <h4 class="rail-title">{{ dict['swarm.rail.budgetTitle'] }}</h4>
      <div class="rail-metric">
        <span>{{ formatNumber(totalTokens) }}</span>
        <span v-if="maxTokens"> / {{ formatNumber(maxTokens) }}</span>
      </div>
      <span v-if="hasEstimated" class="rail-tag">{{ dict['swarm.rail.estimated'] }}</span>
    </div>

    <div class="rail-card">
      <h4 class="rail-title">{{ dict['swarm.rail.worktreesTitle'] }}</h4>
      <div class="rail-metric">{{ activeWorktrees.length }}</div>
    </div>
  </aside>
</template>

<style scoped>
.swarm-rail {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.rail-card {
  padding: 12px;
  border: 1px solid var(--border, #d2dde2);
  border-radius: 10px;
  background: var(--surface, #f9fbfc);
}
.rail-card.gate-alert {
  background: var(--accent-fill, #f7e3df);
  border-color: var(--accent, #d45f52);
}
.rail-title {
  margin: 0 0 6px;
  font-size: 12px;
  color: var(--text-secondary, #4d606c);
}
.rail-metric {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary, #26343c);
}
.rail-tag {
  display: inline-block;
  margin-top: 4px;
  font-size: 11px;
  color: var(--text-muted, #6b7d87);
}
</style>
