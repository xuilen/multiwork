<script setup>
import { computed, ref, watch } from 'vue'
import zh from '../../locales/zh.js'
import en from '../../locales/en.js'

const props = defineProps({
  diff: { type: Object, default: null },
  verificationReport: { type: Object, default: null },
  mergeError: { type: Object, default: null },
  locale: { type: String, default: 'zh' },
})

const emit = defineEmits(['merge', 'discard'])

const dict = computed(() => (props.locale === 'en' ? en : zh))
const selectedPath = ref('')

watch(
  () => props.diff?.files,
  (files) => {
    if (Array.isArray(files) && files.length > 0) {
      if (!files.some((f) => f.relativePath === selectedPath.value)) {
        selectedPath.value = files[0].relativePath
      }
    } else {
      selectedPath.value = ''
    }
  },
  { immediate: true },
)

const activeFile = computed(() => {
  const files = props.diff?.files || []
  return files.find((f) => f.relativePath === selectedPath.value) || files[0] || null
})
</script>

<template>
  <section class="diff-review">
    <div v-if="mergeError" class="diff-alert" role="alert">
      <template v-if="mergeError.errorCode === 'WORKTREE_MERGE_DIRTY_WORKSPACE'">
        {{ dict['worktree.dirtyWorkspace'] }}
      </template>
      <template v-else-if="mergeError.errorCode === 'WORKTREE_MERGE_CONFLICT'">
        {{ dict['worktree.conflictTitle'] }}
        {{ (mergeError.conflictFiles || []).join(', ') }}
      </template>
      <template v-else-if="mergeError.errorCode === 'WORKTREE_MERGE_BRANCH_MISMATCH'">
        {{ dict['worktree.branchMismatch'] }}
      </template>
      <template v-else-if="mergeError.errorCode === 'WORKTREE_COMMIT_FAILED' || mergeError.errorCode === 'WORKTREE_MERGE_COMMIT_FAILED'">
        {{ dict['worktree.commitFailed'] }}
      </template>
      <template v-else>
        {{ mergeError.errorCode }}
      </template>
    </div>

    <div v-if="!diff || diff.files.length === 0" class="diff-empty">
      {{ dict['worktree.emptyDiff'] }}
    </div>

    <template v-else>
      <header class="diff-toolbar">
        <div class="diff-branch">
          <code>{{ diff.branchName }}</code>
          <span class="diff-stats">+{{ diff.totalAdditions }} / -{{ diff.totalDeletions }}</span>
        </div>
        <div class="diff-actions">
          <button
            type="button"
            class="diff-btn primary"
            data-test="worktree-merge-btn"
            @click="emit('merge', { worktreeId: diff.worktreeId, strategy: 'squash' })"
          >
            {{ dict['worktree.mergeAction'] }}
          </button>
          <button
            type="button"
            class="diff-btn danger"
            data-test="worktree-discard-btn"
            @click="emit('discard', { worktreeId: diff.worktreeId })"
          >
            {{ dict['worktree.discardAction'] }}
          </button>
        </div>
      </header>

      <div v-if="verificationReport" class="diff-verifier-banner">
        <strong>{{ verificationReport.verifierAgentId }} ({{ verificationReport.verdict }})</strong>
        <span>{{ verificationReport.summary }}</span>
      </div>

      <div class="diff-body">
        <aside class="diff-file-list">
          <button
            v-for="file in diff.files"
            :key="file.relativePath"
            type="button"
            :aria-current="activeFile?.relativePath === file.relativePath ? 'true' : undefined"
            :class="['diff-file-item', { active: activeFile?.relativePath === file.relativePath }]"
            @click="selectedPath = file.relativePath"
          >
            <span class="diff-file-path">{{ file.relativePath }}</span>
            <span class="diff-file-delta">+{{ file.additions }}/-{{ file.deletions }}</span>
          </button>
        </aside>

        <div v-if="activeFile" class="diff-patch-pane">
          <p v-if="activeFile.binary" class="diff-notice">{{ dict['worktree.binaryFile'] }}</p>
          <template v-else>
            <p v-if="activeFile.truncated" class="diff-notice">{{ dict['worktree.truncatedNotice'] }}</p>
            <pre class="diff-code">{{ activeFile.patch }}</pre>
          </template>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.diff-review {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.diff-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 12px;
  border: 1px solid var(--border, #d2dde2);
  border-radius: 10px;
  background: var(--surface, #f9fbfc);
}
.diff-actions {
  display: flex;
  gap: 8px;
}
.diff-btn {
  padding: 6px 12px;
  border-radius: 7px;
  border: 1px solid var(--border, #d2dde2);
  background: var(--surface, #ffffff);
  font-size: 12px;
  cursor: pointer;
}
.diff-btn.primary {
  background: #186b77;
  border-color: #186b77;
  color: #ffffff;
}
.diff-btn.danger {
  color: var(--accent, #d45f52);
  border-color: var(--accent, #d45f52);
}
.diff-alert {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--accent-fill, #f7e3df);
  color: var(--accent, #d45f52);
  font-size: 13px;
}
.diff-body {
  display: grid;
  grid-template-columns: 240px 1fr;
  gap: 10px;
}
.diff-file-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.diff-file-item {
  display: flex;
  justify-content: space-between;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  font-size: 12px;
  cursor: pointer;
}
.diff-file-item.active {
  border-color: var(--border, #d2dde2);
  background: var(--surface, #ffffff);
}
.diff-code {
  margin: 0;
  padding: 12px;
  border-radius: 8px;
  background: var(--surface-muted, #edf2f5);
  font-size: 12px;
  overflow-x: auto;
}
</style>
