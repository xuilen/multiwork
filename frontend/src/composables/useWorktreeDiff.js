import { ref } from 'vue'

export function useWorktreeDiff(desktopApi = globalThis.window?.meldworkDesktop) {
  const diff = ref(null)
  const loading = ref(false)
  const mergeError = ref(null)
  const lastMergeCommit = ref('')

  async function loadDiff(worktreeId) {
    if (!worktreeId || !desktopApi?.worktree?.getDiff) return null
    loading.value = true
    mergeError.value = null
    try {
      const snapshot = await desktopApi.worktree.getDiff(worktreeId)
      diff.value = snapshot
      return snapshot
    } catch (err) {
      mergeError.value = { errorCode: err?.code || 'WORKTREE_DIFF_FAILED' }
      return null
    } finally {
      loading.value = false
    }
  }

  async function merge({ worktreeId, strategy = 'squash', commitMessage = '' }) {
    if (!desktopApi?.worktree?.merge) return { ok: false, errorCode: 'WORKTREE_UNAVAILABLE' }
    loading.value = true
    mergeError.value = null
    try {
      const result = await desktopApi.worktree.merge({ worktreeId, strategy, commitMessage })
      if (!result?.ok) {
        mergeError.value = result || { errorCode: 'WORKTREE_MERGE_FAILED' }
      } else {
        lastMergeCommit.value = result.mergedCommit || ''
        diff.value = null
      }
      return result
    } catch (err) {
      const fallback = { ok: false, errorCode: err?.code || 'WORKTREE_MERGE_FAILED' }
      mergeError.value = fallback
      return fallback
    } finally {
      loading.value = false
    }
  }

  async function discard(worktreeId) {
    if (!desktopApi?.worktree?.discard) return { ok: false, errorCode: 'WORKTREE_UNAVAILABLE' }
    loading.value = true
    mergeError.value = null
    try {
      const result = await desktopApi.worktree.discard(worktreeId)
      if (result?.ok) diff.value = null
      return result
    } catch (err) {
      const fallback = { ok: false, errorCode: err?.code || 'WORKTREE_DISCARD_FAILED' }
      mergeError.value = fallback
      return fallback
    } finally {
      loading.value = false
    }
  }

  return {
    diff,
    loading,
    mergeError,
    lastMergeCommit,
    loadDiff,
    merge,
    discard,
  }
}
