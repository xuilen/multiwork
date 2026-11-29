const { z } = require('zod')
const { SwarmStartIpcInputSchema, SafeIdSchema, AgentIdSchema } = require('../swarm/swarm-schemas.cjs')
const { extractWorktreeDiff } = require('../worktree/worktree-diff.cjs')
const { mergeWorktreeLease } = require('../worktree/worktree-merge.cjs')

const SAFE_ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,63}$/

function ipcError(code) {
  const safeCode = SAFE_ERROR_CODE_PATTERN.test(String(code || '')) ? String(code) : 'SWARM_IPC_FAILED'
  return Object.assign(new Error(safeCode), { code: safeCode })
}

function toSafeIpcError(err, fallbackCode = 'SWARM_IPC_FAILED') {
  const code = err?.code && SAFE_ERROR_CODE_PATTERN.test(String(err.code))
    ? String(err.code)
    : fallbackCode
  return ipcError(code)
}

function parseOrThrow(schema, input) {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    throw ipcError('SWARM_IPC_INVALID')
  }
  return parsed.data
}

const RunIdInputSchema = z.object({ runId: SafeIdSchema })
const ConvIdInputSchema = z.object({ conversationId: z.string().trim().min(1).max(128) })
const ControlTaskInputSchema = z.object({
  runId: SafeIdSchema,
  taskId: SafeIdSchema,
  action: z.enum(['cancel', 'retry', 'reassign']),
  replacementAgentId: AgentIdSchema.optional(),
}).superRefine((val, ctx) => {
  if (val.action === 'reassign' && !val.replacementAgentId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'replacementAgentId required for reassign' })
  }
  if (val.action !== 'reassign' && val.replacementAgentId !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'replacementAgentId only allowed for reassign' })
  }
})
const WorktreeIdInputSchema = z.object({ worktreeId: SafeIdSchema })
const WorktreeMergeInputSchema = z.object({
  worktreeId: SafeIdSchema,
  strategy: z.enum(['squash', 'merge']).default('squash'),
  commitMessage: z.string().max(500).optional(),
})

function registerSwarmIpc({
  registerTrustedHandle,
  getSwarmKernel,
  getWorktreeManager,
  resolveWorkspaceRoot,
  getMainWindow,
  isTrustedLocalWebContents,
}) {
  const requireKernel = () => {
    const kernel = getSwarmKernel()
    if (!kernel) throw ipcError('SWARM_KERNEL_UNAVAILABLE')
    return kernel
  }
  const requireWorktreeManager = () => {
    const manager = getWorktreeManager()
    if (!manager) throw ipcError('WORKTREE_MANAGER_UNAVAILABLE')
    return manager
  }

  // Wire sanitized push channel for swarm:event if a live kernel & window emitter are available
  let unsubscribeEvents = null
  const kernelInstance = typeof getSwarmKernel === 'function' ? getSwarmKernel() : null
  if (kernelInstance && typeof kernelInstance.onEvent === 'function' && typeof getMainWindow === 'function') {
    unsubscribeEvents = kernelInstance.onEvent((event) => {
      const win = getMainWindow()
      const wc = win && !win.isDestroyed?.() ? win.webContents : null
      if (!wc || wc.isDestroyed?.()) return
      if (typeof isTrustedLocalWebContents === 'function' && !isTrustedLocalWebContents(wc)) return
      wc.send('swarm:event', {
        type: String(event.type || ''),
        runId: String(event.runId || ''),
        timestamp: Number(event.timestamp) || Date.now(),
      })
    })
  }

  registerTrustedHandle('swarm:start', async (rawInput) => {
    const input = parseOrThrow(SwarmStartIpcInputSchema, rawInput)
    try {
      const workspaceRoot = typeof resolveWorkspaceRoot === 'function'
        ? resolveWorkspaceRoot(input.conversationId)
        : undefined
      return await requireKernel().startRun({ ...input, workspaceRoot })
    } catch (err) {
      throw toSafeIpcError(err, 'SWARM_START_FAILED')
    }
  })

  registerTrustedHandle('swarm:get', (rawInput) => {
    const { runId } = parseOrThrow(RunIdInputSchema, rawInput)
    try {
      return requireKernel().store.getRun(runId)
    } catch (err) {
      throw toSafeIpcError(err, 'SWARM_GET_FAILED')
    }
  })

  registerTrustedHandle('swarm:list-by-conversation', (rawInput) => {
    const { conversationId } = parseOrThrow(ConvIdInputSchema, rawInput)
    try {
      return requireKernel().store.listByConversation(conversationId)
    } catch (err) {
      throw toSafeIpcError(err, 'SWARM_LIST_FAILED')
    }
  })

  registerTrustedHandle('swarm:control-task', (rawInput) => {
    const input = parseOrThrow(ControlTaskInputSchema, rawInput)
    try {
      return requireKernel().controlTask(input)
    } catch (err) {
      throw toSafeIpcError(err, 'SWARM_CONTROL_FAILED')
    }
  })

  registerTrustedHandle('swarm:cancel-run', (rawInput) => {
    const { runId } = parseOrThrow(RunIdInputSchema, rawInput)
    try {
      return requireKernel().cancelRun(runId)
    } catch (err) {
      throw toSafeIpcError(err, 'SWARM_CANCEL_FAILED')
    }
  })

  registerTrustedHandle('worktree:get-diff', async (rawInput) => {
    const { worktreeId } = parseOrThrow(WorktreeIdInputSchema, rawInput)
    try {
      const manager = requireWorktreeManager()
      const lease = manager.getLease(worktreeId)
      const worktreePath = manager.resolveWorktreePath(worktreeId)
      if (!lease || !worktreePath) {
        throw ipcError('WORKTREE_NOT_FOUND')
      }
      return await extractWorktreeDiff({
        worktreeId: lease.worktreeId,
        worktreePath,
        branchName: lease.branchName,
        baseCommit: lease.baseCommit,
      })
    } catch (err) {
      throw toSafeIpcError(err, 'WORKTREE_DIFF_FAILED')
    }
  })

  registerTrustedHandle('worktree:merge', async (rawInput) => {
    const input = parseOrThrow(WorktreeMergeInputSchema, rawInput)
    try {
      return await mergeWorktreeLease({
        manager: requireWorktreeManager(),
        worktreeId: input.worktreeId,
        strategy: input.strategy,
        commitMessage: input.commitMessage || '',
      })
    } catch (err) {
      return { ok: false, errorCode: toSafeIpcError(err, 'WORKTREE_MERGE_FAILED').code }
    }
  })

  registerTrustedHandle('worktree:discard', async (rawInput) => {
    const { worktreeId } = parseOrThrow(WorktreeIdInputSchema, rawInput)
    try {
      await requireWorktreeManager().discardLease(worktreeId)
      return { ok: true }
    } catch (err) {
      throw toSafeIpcError(err, 'WORKTREE_DISCARD_FAILED')
    }
  })

  return {
    dispose() {
      if (typeof unsubscribeEvents === 'function') {
        unsubscribeEvents()
        unsubscribeEvents = null
      }
    },
  }
}

module.exports = { registerSwarmIpc }
