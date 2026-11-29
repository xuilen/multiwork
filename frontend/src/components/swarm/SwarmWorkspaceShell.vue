<script setup>
import { computed, ref, watch } from 'vue'
import SwarmWorkbenchTabs from './SwarmWorkbenchTabs.vue'
import SwarmTaskBoard from './SwarmTaskBoard.vue'
import SwarmDiffReviewView from './SwarmDiffReviewView.vue'
import SwarmStatusRail from './SwarmStatusRail.vue'
import { useSwarmRun } from '../../composables/useSwarmRun.js'
import { useWorktreeDiff } from '../../composables/useWorktreeDiff.js'
import zh from '../../locales/zh.js'
import en from '../../locales/en.js'

const props = defineProps({
  conversationId: { type: String, default: '' },
  isGroup: { type: Boolean, default: false },
  agentKinds: { type: Array, default: () => [] },
  allowWrite: { type: Boolean, default: false },
  locale: { type: String, default: 'zh' },
})

const activeTab = ref('stream')
const dict = computed(() => (props.locale === 'en' ? en : zh))

const { activeRun, error: swarmError, loadConversationRuns, controlTask } = useSwarmRun()
const { diff, mergeError, loadDiff, merge, discard } = useWorktreeDiff()

const selectedWorktreeId = ref('')
const goalDraft = ref('')
const selectedWorker = ref('')
const selectedVerifier = ref('')
const writableEnabled = ref(false)
const starting = ref(false)

const reviewCount = computed(() => {
  return (activeRun.value?.tasks || []).filter((t) => Boolean(t.worktreeId)).length
})

const selectedReport = computed(() => {
  if (!selectedWorktreeId.value) return null
  const task = (activeRun.value?.tasks || []).find((t) => t.worktreeId === selectedWorktreeId.value)
  return task?.verificationReport || null
})

watch(
  () => [props.conversationId, props.agentKinds, props.allowWrite],
  ([nextId, kinds, allowWrite]) => {
    activeTab.value = 'stream'
    selectedWorktreeId.value = ''
    const list = Array.isArray(kinds) ? kinds.filter(Boolean) : []
    selectedWorker.value = list[0] || ''
    selectedVerifier.value = list[1] || list[0] || ''
    writableEnabled.value = Boolean(allowWrite)
    if (nextId && props.isGroup) {
      loadConversationRuns(nextId).catch(() => {})
    }
  },
  { immediate: true },
)

async function handleStartSwarm() {
  const api = globalThis.window?.meldworkDesktop?.swarm
  const goal = goalDraft.value.trim()
  if (!api?.start || !goal || !selectedWorker.value || !props.conversationId) return
  starting.value = true
  try {
    const worker = selectedWorker.value
    const verifier = selectedVerifier.value || worker
    const sameModelIsolatedReview = verifier === worker
    const created = await api.start({
      conversationId: props.conversationId,
      mode: 'swarm',
      goal,
      roster: {
        leadAgentId: verifier,
        workerAgentIds: [worker],
        verifierAgentId: verifier,
      },
      tasks: [
        {
          taskId: 'task-1',
          title: goal.slice(0, 120),
          description: goal,
          acceptanceCriteria: [goal],
          dependsOn: [],
          assignedAgentId: worker,
          verifierAgentId: verifier,
          sameModelIsolatedReview,
          writable: writableEnabled.value,
        },
      ],
    })
    if (created) {
      activeRun.value = created
      goalDraft.value = ''
    }
  } finally {
    starting.value = false
  }
}

async function handleInspectDiff(worktreeId) {
  selectedWorktreeId.value = worktreeId
  activeTab.value = 'review'
  await loadDiff(worktreeId)
}

async function handleControlTask(payload) {
  await controlTask(payload)
}

async function handleMerge(payload) {
  const res = await merge(payload)
  if (res?.ok && props.conversationId) {
    await loadConversationRuns(props.conversationId)
  }
}

async function handleDiscard(payload) {
  const res = await discard(payload.worktreeId)
  if (res?.ok && props.conversationId) {
    await loadConversationRuns(props.conversationId)
  }
}
</script>

<template>
  <div class="swarm-shell">
    <div v-if="isGroup" class="swarm-shell-bar">
      <SwarmWorkbenchTabs
        v-model="activeTab"
        :review-count="reviewCount"
        :locale="locale"
      />
    </div>

    <div v-show="activeTab === 'stream'" class="swarm-shell-stream">
      <slot />
    </div>

    <div v-if="isGroup && activeTab === 'board'" class="swarm-shell-board">
      <p v-if="swarmError" class="swarm-shell-error" role="alert">{{ swarmError }}</p>
      <template v-if="activeRun">
        <div class="swarm-board-grid">
          <SwarmTaskBoard
            :run="activeRun"
            :locale="locale"
            @control-task="handleControlTask"
            @inspect-diff="handleInspectDiff"
          />
          <SwarmStatusRail :run="activeRun" :locale="locale" />
        </div>
      </template>
      <section v-else class="swarm-launcher">
        <h3 class="swarm-launcher-title">{{ dict['swarm.launcher.title'] }}</h3>
        <p class="swarm-shell-empty">{{ dict['swarm.shell.emptyBoard'] }}</p>
        <textarea
          v-model="goalDraft"
          class="swarm-launcher-input"
          rows="3"
          data-test="swarm-goal-input"
          :placeholder="dict['swarm.launcher.goalPlaceholder']"
        />
        <div class="swarm-launcher-controls">
          <label class="swarm-field">
            <span>{{ dict['swarm.launcher.workerLabel'] }}</span>
            <select v-model="selectedWorker" data-test="swarm-worker-select">
              <option v-for="kind in agentKinds" :key="kind" :value="kind">{{ kind }}</option>
            </select>
          </label>
          <label class="swarm-field">
            <span>{{ dict['swarm.launcher.verifierLabel'] }}</span>
            <select v-model="selectedVerifier" data-test="swarm-verifier-select">
              <option v-for="kind in agentKinds" :key="kind" :value="kind">{{ kind }}</option>
            </select>
          </label>
          <label class="swarm-checkbox">
            <input v-model="writableEnabled" type="checkbox" data-test="swarm-writable-toggle" />
            <span>{{ dict['swarm.launcher.writableLabel'] }}</span>
          </label>
          <button
            type="button"
            class="swarm-launch-btn"
            data-test="swarm-start-btn"
            :disabled="starting || !goalDraft.trim() || !selectedWorker"
            @click="handleStartSwarm"
          >
            {{ starting ? dict['swarm.launcher.starting'] : dict['swarm.launcher.startButton'] }}
          </button>
        </div>
      </section>
    </div>

    <div v-if="isGroup && activeTab === 'review'" class="swarm-shell-review">
      <SwarmDiffReviewView
        :diff="diff"
        :verification-report="selectedReport"
        :merge-error="mergeError"
        :locale="locale"
        @merge="handleMerge"
        @discard="handleDiscard"
      />
    </div>
  </div>
</template>

<style scoped>
.swarm-shell {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}
.swarm-shell-bar {
  display: flex;
  align-items: center;
  padding: 6px 20px 4px;
  border-bottom: 1px solid var(--border, #d2dde2);
}
.swarm-shell-stream {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}
.swarm-shell-board,
.swarm-shell-review {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 16px 20px;
}
.swarm-board-grid {
  display: grid;
  grid-template-columns: 1fr 260px;
  gap: 16px;
  align-items: start;
}
.swarm-launcher {
  max-width: 680px;
  margin: 16px auto;
  padding: 18px;
  border: 1px solid var(--border, #d2dde2);
  border-radius: 12px;
  background: var(--surface, #f9fbfc);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.swarm-launcher-title {
  margin: 0;
  font-size: 15px;
  color: var(--text-primary, #26343c);
}
.swarm-shell-empty {
  margin: 0;
  color: var(--text-muted, #6b7d87);
  font-size: 13px;
}
.swarm-shell-error {
  margin: 0 0 10px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--accent-fill, #f7e3df);
  color: var(--accent, #d45f52);
  font-size: 13px;
}
.swarm-launcher-input {
  width: 100%;
  padding: 10px;
  border: 1px solid var(--border, #d2dde2);
  border-radius: 8px;
  font-family: inherit;
  font-size: 13px;
  resize: vertical;
}
.swarm-launcher-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}
.swarm-field {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary, #4d606c);
}
.swarm-checkbox {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary, #4d606c);
}
.swarm-launch-btn {
  margin-left: auto;
  padding: 7px 14px;
  border: none;
  border-radius: 8px;
  background: #186b77;
  color: #ffffff;
  font-size: 13px;
  cursor: pointer;
}
.swarm-launch-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
