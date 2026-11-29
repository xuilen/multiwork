import { getCurrentScope, onUnmounted, ref } from 'vue'

export function useSwarmRun(desktopApi = globalThis.window?.meldworkDesktop) {
  const activeRun = ref(null)
  const loading = ref(false)
  const error = ref(null)
  let disposed = false
  let fetchSeq = 0

  let unsubscribe = null
  if (desktopApi?.swarm?.onEvent) {
    unsubscribe = desktopApi.swarm.onEvent((event) => {
      if (disposed || !event?.runId) return
      if (activeRun.value && activeRun.value.runId === event.runId && desktopApi.swarm?.get) {
        const seq = ++fetchSeq
        desktopApi.swarm.get(event.runId).then((latest) => {
          if (!disposed && seq === fetchSeq && latest) {
            activeRun.value = latest
          }
        }).catch(() => {})
      }
    })
  }

  function dispose() {
    disposed = true
    if (typeof unsubscribe === 'function') {
      unsubscribe()
      unsubscribe = null
    }
  }

  if (getCurrentScope()) {
    onUnmounted(dispose)
  }

  async function loadConversationRuns(conversationId) {
    if (!desktopApi?.swarm?.listByConversation) return []
    loading.value = true
    error.value = null
    try {
      const runs = await desktopApi.swarm.listByConversation(conversationId)
      if (!disposed) activeRun.value = runs[0] || null
      return runs
    } catch (err) {
      if (!disposed) error.value = err?.code || 'SWARM_LOAD_FAILED'
      return []
    } finally {
      if (!disposed) loading.value = false
    }
  }

  async function controlTask({ taskId, action, replacementAgentId }) {
    if (!activeRun.value || !desktopApi?.swarm?.controlTask) return null
    error.value = null
    try {
      const updated = await desktopApi.swarm.controlTask({
        runId: activeRun.value.runId,
        taskId,
        action,
        ...(replacementAgentId ? { replacementAgentId } : {}),
      })
      if (!disposed && updated) activeRun.value = updated
      return updated
    } catch (err) {
      if (!disposed) error.value = err?.code || 'SWARM_CONTROL_FAILED'
      return null
    }
  }

  async function cancelRun() {
    if (!activeRun.value || !desktopApi?.swarm?.cancelRun) return null
    error.value = null
    try {
      const updated = await desktopApi.swarm.cancelRun(activeRun.value.runId)
      if (!disposed && updated) activeRun.value = updated
      return updated
    } catch (err) {
      if (!disposed) error.value = err?.code || 'SWARM_CANCEL_FAILED'
      return null
    }
  }

  return {
    activeRun,
    loading,
    error,
    loadConversationRuns,
    controlTask,
    cancelRun,
    dispose,
  }
}
