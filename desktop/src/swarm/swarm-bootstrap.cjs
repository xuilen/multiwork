const path = require('node:path')
const { SwarmKernel } = require('./swarm-kernel.cjs')
const { SwarmStore } = require('./swarm-store.cjs')
const { WorktreeManager } = require('../worktree/worktree-manager.cjs')
const { runAgent } = require('../agents/cli/cli-adapters.cjs')

function buildWorkerPrompt({ task, mailbox = [] }) {
  const criteria = Array.isArray(task.acceptanceCriteria) && task.acceptanceCriteria.length > 0
    ? task.acceptanceCriteria.map((c, idx) => `${idx + 1}. ${c}`).join('\n')
    : 'Complete the assigned task cleanly and report concise verification evidence.'
  const inbox = Array.isArray(mailbox) && mailbox.length > 0
    ? mailbox.map((m) => `- [${m.type}] ${m.fromAgentId}: ${m.summary}`).join('\n')
    : '(none)'

  return [
    `Swarm Task: ${task.title} (${task.taskId})`,
    `Description: ${task.description || task.title}`,
    'Acceptance Criteria:',
    criteria,
    '',
    'Relevant Mailbox Messages:',
    inbox,
    '',
    'Return a concise summary of changes made and verification results.',
  ].join('\n')
}

function createSwarmRuntime({
  privateRoot,
  getWorkspace,
  getDetectedAgents,
  runAgentFn = runAgent,
} = {}) {
  const managedRoot = path.resolve(privateRoot)
  const worktreeManager = new WorktreeManager({ managedRoot })
  const swarmStore = new SwarmStore({ filePath: path.join(managedRoot, 'swarm-runs.json') })

  // Reconcile non-terminal runs from prior crash/restart (Invariant #4)
  swarmStore.reconcileInterruptedOnStartup()

  const resolveWorkspaceRoot = (conversationId) => {
    const ws = typeof getWorkspace === 'function' ? getWorkspace() : null
    if (!ws || typeof ws.getGroup !== 'function') return undefined
    const group = ws.getGroup(conversationId)
    return group?.workdir || undefined
  }

  const executor = async ({ role, task, agentId, cwd, writable, prompt, mailbox, signal }) => {
    const agents = typeof getDetectedAgents === 'function' ? getDetectedAgents() : []
    const agent = (Array.isArray(agents) ? agents : []).find((a) => a && a.kind === agentId)
    if (!agent || !agent.executable) {
      throw Object.assign(new Error(`Agent "${agentId}" is not available locally`), {
        code: 'SWARM_AGENT_UNAVAILABLE',
      })
    }

    const effectivePrompt = role === 'verifier'
      ? String(prompt || '')
      : buildWorkerPrompt({ task, mailbox })

    const res = await runAgentFn(agent, effectivePrompt, cwd || process.cwd(), {
      allowWrite: role === 'verifier' ? false : Boolean(writable),
      signal,
    })

    const text = String(res?.content || res?.text || res?.stdout || '')
    const usage = res?.usage
      ? {
          inputTokens: Number(res.usage.inputTokens) || 0,
          outputTokens: Number(res.usage.outputTokens) || 0,
          estimated: Boolean(res.usage.estimated),
        }
      : { inputTokens: 0, outputTokens: 0, estimated: false }

    if (role === 'verifier') {
      return { rawText: text, usage }
    }
    return { summary: text, usage }
  }

  const swarmKernel = new SwarmKernel({
    store: swarmStore,
    worktreeManager,
    executor,
  })

  // Best-effort orphan worktree cleanup at startup
  worktreeManager.cleanupOrphans({ activeWorktreeIds: [] }).catch(() => {})

  return {
    swarmStore,
    worktreeManager,
    swarmKernel,
    resolveWorkspaceRoot,
    async shutdown() {
      for (const runId of Array.from(swarmKernel._activeRuns.keys())) {
        swarmKernel.cancelRun(runId)
      }
    },
  }
}

module.exports = { createSwarmRuntime }
