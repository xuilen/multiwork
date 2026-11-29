<script setup>
import { computed } from 'vue'
import zh from '../../locales/zh.js'
import en from '../../locales/en.js'

const props = defineProps({
  run: { type: Object, required: true },
  locale: { type: String, default: 'zh' },
})

const emit = defineEmits(['control-task', 'inspect-diff'])

const dict = computed(() => (props.locale === 'en' ? en : zh))

function statusLabel(status) {
  return dict.value[`swarm.status.${status}`] || status
}

function isRunningLike(status) {
  return status === 'running' || status === 'in_review' || status === 'ready'
}

function isRetryable(status) {
  return status === 'failed' || status === 'blocked' || status === 'cancelled'
}
</script>

<template>
  <section class="swarm-board">
    <article
      v-for="task in run.tasks"
      :key="task.taskId"
      class="swarm-task-card"
      :data-status="task.status"
    >
      <header class="swarm-task-header">
        <strong class="swarm-task-title">{{ task.title }}</strong>
        <span class="swarm-task-status">{{ statusLabel(task.status) }}</span>
      </header>

      <p v-if="task.summary || task.description" class="swarm-task-summary">
        {{ task.summary || task.description }}
      </p>

      <div class="swarm-task-meta">
        <span>Worker: {{ task.assignedAgentId }}</span>
        <span v-if="task.verifierAgentId">Verifier: {{ task.verifierAgentId }}</span>
        <span v-if="task.verificationReport" class="swarm-verdict">
          {{ task.verificationReport.verdict }}
        </span>
      </div>

      <footer class="swarm-task-actions">
        <button
          v-if="task.worktreeId"
          type="button"
          class="swarm-btn"
          :data-test="`task-diff-${task.taskId}`"
          @click="emit('inspect-diff', task.worktreeId)"
        >
          {{ dict['swarm.action.openDiff'] }}
        </button>
        <button
          v-if="isRunningLike(task.status)"
          type="button"
          class="swarm-btn danger"
          :data-test="`task-cancel-${task.taskId}`"
          @click="emit('control-task', { taskId: task.taskId, action: 'cancel' })"
        >
          {{ dict['swarm.action.cancelTask'] }}
        </button>
        <button
          v-if="isRetryable(task.status)"
          type="button"
          class="swarm-btn"
          :data-test="`task-retry-${task.taskId}`"
          @click="emit('control-task', { taskId: task.taskId, action: 'retry' })"
        >
          {{ dict['swarm.action.retryTask'] }}
        </button>
      </footer>
    </article>
  </section>
</template>

<style scoped>
.swarm-board {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
  padding: 12px 0;
}
.swarm-task-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--border, #d2dde2);
  border-radius: 12px;
  background: var(--surface, #f9fbfc);
}
.swarm-task-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.swarm-task-title {
  font-size: 14px;
  color: var(--text-primary, #26343c);
}
.swarm-task-status {
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--surface-muted, #edf2f5);
}
.swarm-task-summary {
  margin: 0;
  font-size: 13px;
  color: var(--text-secondary, #4d606c);
}
.swarm-task-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
  color: var(--text-muted, #6b7d87);
}
.swarm-task-actions {
  display: flex;
  gap: 8px;
  margin-top: auto;
}
.swarm-btn {
  padding: 5px 10px;
  border: 1px solid var(--border, #d2dde2);
  border-radius: 6px;
  background: var(--surface, #ffffff);
  font-size: 12px;
  cursor: pointer;
}
.swarm-btn.danger {
  color: var(--accent, #d45f52);
  border-color: var(--accent, #d45f52);
}
</style>
