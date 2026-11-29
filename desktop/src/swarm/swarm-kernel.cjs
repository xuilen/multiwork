const crypto = require('node:crypto')
const { SwarmStartInputSchema, toPublicSwarmRun } = require('./swarm-schemas.cjs')
const { validateTaskGraph, computeReadyTaskIds, propagateDependencyBlocks } = require('./swarm-dag.cjs')
const { createMailboxMessage, filterMailboxForTask } = require('./swarm-mailbox.cjs')
const { assertIndependentVerifier, buildVerifierPrompt, parseVerificationReport } = require('./swarm-verifier.cjs')
const { aggregateRunUsage, evaluateBudgetStatus } = require('./swarm-budget.cjs')
const { inspectGitRepo } = require('../worktree/git-exec.cjs')
const { extractWorktreeDiff } = require('../worktree/worktree-diff.cjs')

const CONTROL_ACTIONS = new Set(['cancel', 'retry', 'reassign'])
const MAX_VERIFIER_DIFF_SNIPPET = 12000

function sanitizeErrorMessage(rawMessage, hiddenPaths = []) {
  let msg = String(rawMessage || 'Task execution failed')
  for (const p of hiddenPaths) {
    if (!p) continue
    const normalized = String(p).replace(/\\/g, '/')
    msg = msg.split(p).join('<workspace>')
    msg = msg.split(normalized).join('<workspace>')
  }
  return msg.slice(0, 1000)
}

class SwarmKernel {
  constructor({ store, worktreeManager, executor, maxConcurrency = 3 }) {
    this.store = store
    this.worktreeManager = worktreeManager
    this.executor = executor
    this.maxConcurrency = Math.max(1, maxConcurrency)
    this._listeners = new Set()
    this._runWorkspaceRoots = new Map()
    this._activeRuns = new Map()
    this._activeControllers = new Map()
  }

  onEvent(listener) {
    this._listeners.add(listener)
    return () => this._listeners.delete(listener)
  }

  _emit(type, runId, payload) {
    const event = { type, runId, payload, timestamp: Date.now() }
    for (const listener of this._listeners) {
      try {
        listener(event)
      } catch {
        // Isolate listener failures
      }
    }
  }

  _hashPath(p) {
    return crypto.createHash('sha256').update(String(p || '')).digest('hex').slice(0, 16)
  }

  async startRun(rawInput) {
    const input = SwarmStartInputSchema.parse(rawInput)
    validateTaskGraph(input.tasks)

    for (const t of input.tasks) {
      assertIndependentVerifier({
        assignedAgentId: t.assignedAgentId,
        verifierAgentId: t.verifierAgentId,
        sameModelIsolatedReview: t.sameModelIsolatedReview,
      })
    }

    const repoInfo = input.workspaceRoot ? await inspectGitRepo(input.workspaceRoot) : {
      isGitRepo: false,
      baseBranch: '',
      baseCommit: '',
    }

    // Fail-closed if Git repo writable tasks lack a worktreeManager (Invariant #2)
    const hasWritable = input.tasks.some((t) => t.writable)
    if (hasWritable && repoInfo.isGitRepo && !this.worktreeManager) {
      throw Object.assign(
        new Error('WorktreeManager is required for writable tasks in a Git repository'),
        { code: 'SWARM_WORKTREE_REQUIRED' },
      )
    }

    const now = Date.now()
    const runId = `swarm-${crypto.randomBytes(4).toString('hex')}`
    const run = {
      runId,
      conversationId: input.conversationId,
      mode: input.mode,
      goal: input.goal,
      workspaceRootHash: this._hashPath(input.workspaceRoot || ''),
      baseBranch: repoInfo.baseBranch || '',
      baseCommit: repoInfo.baseCommit || '',
      status: 'running',
      roster: input.roster,
      budget: {
        maxTotalTokens: input.budget?.maxTotalTokens,
        maxRevisionRounds: input.budget?.maxRevisionRounds ?? 2,
        usedInputTokens: 0,
        usedOutputTokens: 0,
      },
      tasks: input.tasks.map((t) => ({
        ...t,
        worktreeId: null,
        status: t.dependsOn.length === 0 ? 'ready' : 'pending',
        revisionCount: 0,
        summary: '',
        verificationReport: null,
        usage: { inputTokens: 0, outputTokens: 0, estimated: false },
        verifierUsage: { inputTokens: 0, outputTokens: 0, estimated: false },
        startedAt: null,
        finishedAt: null,
      })),
      mailbox: [],
      activeGateId: null,
      createdAt: now,
      updatedAt: now,
    }

    if (input.workspaceRoot) {
      this._runWorkspaceRoots.set(runId, input.workspaceRoot)
    }

    this._activeRuns.set(runId, { run, isGitRepo: repoInfo.isGitRepo })
    this.store.saveRun(run)
    this._emit('run:started', runId, { run: toPublicSwarmRun(run) })

    try {
      await this._driveLoop(run, repoInfo.isGitRepo)
    } finally {
      this._activeRuns.delete(runId)
    }

    return toPublicSwarmRun(run)
  }

  _selectNextBatch(run, isGitRepo) {
    const ready = run.tasks.filter((t) => t.status === 'ready')
    if (ready.length === 0) return []
    if (isGitRepo) {
      return ready.slice(0, this.maxConcurrency)
    }
    // Non-Git fallback: serialize writable tasks so two writers never share a folder (Invariant #2)
    const batch = []
    let hasWritableInBatch = false
    for (const task of ready) {
      if (batch.length >= this.maxConcurrency) break
      if (task.writable) {
        if (hasWritableInBatch) continue
        hasWritableInBatch = true
      }
      batch.push(task)
    }
    return batch
  }

  async _driveLoop(run, isGitRepo) {
    while (run.status === 'running') {
      for (const taskId of computeReadyTaskIds(run.tasks)) {
        const t = run.tasks.find((item) => item.taskId === taskId)
        if (t && t.status === 'pending') t.status = 'ready'
      }

      propagateDependencyBlocks(run.tasks)

      const batch = this._selectNextBatch(run, isGitRepo)
      if (batch.length === 0) break

      // Only trigger budget gate when runnable work actually remains
      const budgetState = evaluateBudgetStatus({
        usedInputTokens: run.budget.usedInputTokens,
        usedOutputTokens: run.budget.usedOutputTokens,
        maxTotalTokens: run.budget.maxTotalTokens,
      })
      if (budgetState.requiresGate) {
        run.status = 'awaiting_gate'
        run.activeGateId = `gate-budget-${run.runId}`
        this.store.saveRun(run)
        this._emit('run:gate', run.runId, { gateId: run.activeGateId, reason: 'budget_exceeded' })
        return
      }

      await Promise.all(batch.map((task) => this._executeTask(run, task, isGitRepo)))
      this._syncUsage(run)
      this.store.saveRun(run)
    }

    this._finalizeRunStatus(run)
    this.store.saveRun(run)
    this._emit('run:finished', run.runId, { status: run.status })
  }

  async _executeTask(run, task, isGitRepo) {
    const controller = new AbortController()
    const key = `${run.runId}:${task.taskId}`
    this._activeControllers.set(key, controller)

    task.status = 'running'
    task.startedAt = task.startedAt || Date.now()
    this.store.saveRun(run)
    this._emit('task:started', run.runId, { taskId: task.taskId, agentId: task.assignedAgentId })

    const repoRoot = this._runWorkspaceRoots.get(run.runId) || ''
    let cwd = repoRoot
    try {
      if (task.writable && isGitRepo) {
        if (!this.worktreeManager) {
          throw Object.assign(new Error('WorktreeManager is required'), { code: 'SWARM_WORKTREE_REQUIRED' })
        }
        if (!task.worktreeId) {
          const lease = await this.worktreeManager.createLease({
            repoRoot,
            runId: run.runId,
            taskId: task.taskId,
          })
          task.worktreeId = lease.worktreeId
        }
        cwd = this.worktreeManager.resolveWorktreePath(task.worktreeId)
        if (!cwd) {
          throw Object.assign(new Error('Unable to resolve isolated worktree path'), { code: 'SWARM_WORKTREE_REQUIRED' })
        }
      }

      const workerRes = await this.executor({
        role: 'worker',
        runId: run.runId,
        task: structuredClone(task),
        agentId: task.assignedAgentId,
        cwd,
        writable: task.writable,
        sessionFresh: false,
        mailbox: filterMailboxForTask(run.mailbox, task.taskId),
        signal: controller.signal,
      })

      if (controller.signal.aborted || task.status === 'cancelled' || run.status === 'cancelled') {
        task.status = 'cancelled'
        task.finishedAt = Date.now()
        return
      }

      task.summary = String(workerRes?.summary || '')
      this._addUsage(run, task, workerRes?.usage, 'worker')
      run.mailbox.push(createMailboxMessage({
        runId: run.runId,
        fromTaskId: task.taskId,
        toTaskId: null,
        fromAgentId: task.assignedAgentId,
        type: 'handoff',
        summary: task.summary,
        artifactRefs: task.worktreeId ? [`worktree:${task.worktreeId}`] : [],
      }))

      if (task.verifierAgentId) {
        await this._verifyTask(run, task, cwd, controller.signal)
      } else {
        task.status = 'done'
        task.finishedAt = Date.now()
      }
    } catch (err) {
      task.status = (controller.signal.aborted || run.status === 'cancelled') ? 'cancelled' : 'failed'
      task.summary = sanitizeErrorMessage(err?.message, [repoRoot, cwd])
      task.finishedAt = Date.now()
    } finally {
      this._activeControllers.delete(key)
    }
  }

  async _verifyTask(run, task, workerCwd, signal) {
    if (signal?.aborted || task.status === 'cancelled' || run.status === 'cancelled') {
      task.status = 'cancelled'
      task.finishedAt = Date.now()
      return
    }

    task.status = 'in_review'
    this.store.saveRun(run)
    this._emit('task:verifying', run.runId, { taskId: task.taskId, verifierAgentId: task.verifierAgentId })

    let diffSummary = ''
    if (task.worktreeId && this.worktreeManager) {
      const lease = this.worktreeManager.getLease(task.worktreeId)
      const wtPath = this.worktreeManager.resolveWorktreePath(task.worktreeId)
      if (lease && wtPath) {
        const diff = await extractWorktreeDiff({
          worktreeId: task.worktreeId,
          worktreePath: wtPath,
          branchName: lease.branchName,
          baseCommit: lease.baseCommit,
        })
        diffSummary = diff.files
          .map((f) => `### ${f.relativePath} (${f.status} +${f.additions}/-${f.deletions})\n${f.patch || ''}`)
          .join('\n')
          .slice(0, MAX_VERIFIER_DIFF_SNIPPET)
      }
    }

    if (signal?.aborted || task.status === 'cancelled' || run.status === 'cancelled') {
      task.status = 'cancelled'
      task.finishedAt = Date.now()
      return
    }

    const prompt = buildVerifierPrompt({ task: structuredClone(task), diffSummary, workerSummary: task.summary })
    const verifyRes = await this.executor({
      role: 'verifier',
      runId: run.runId,
      task: structuredClone(task),
      agentId: task.verifierAgentId,
      cwd: workerCwd,
      writable: false,
      sessionFresh: true,
      prompt,
      signal,
    })

    if (signal?.aborted || task.status === 'cancelled' || run.status === 'cancelled') {
      task.status = 'cancelled'
      task.finishedAt = Date.now()
      return
    }

    this._addUsage(run, task, verifyRes?.usage, 'verifier')
    const report = parseVerificationReport(verifyRes?.rawText || verifyRes?.summary || '', task.verifierAgentId)
    task.verificationReport = report

    if (report.verdict === 'approved') {
      task.status = 'done'
      task.finishedAt = Date.now()
      return
    }

    if (report.verdict === 'changes_requested' && task.revisionCount < run.budget.maxRevisionRounds) {
      task.revisionCount += 1
      task.status = 'changes_requested'
      run.mailbox.push(createMailboxMessage({
        runId: run.runId,
        fromTaskId: task.taskId,
        toTaskId: task.taskId,
        fromAgentId: task.verifierAgentId,
        type: 'review_finding',
        summary: report.summary,
      }))
      this.store.saveRun(run)
      this._emit('task:changes_requested', run.runId, { taskId: task.taskId, revisionCount: task.revisionCount })
      task.status = 'ready'
      return
    }

    task.status = 'blocked'
    task.finishedAt = Date.now()
  }

  _addUsage(run, task, usage, target = 'worker') {
    if (!usage) return
    const bucket = target === 'verifier' ? task.verifierUsage : task.usage
    bucket.inputTokens += Math.max(0, Math.floor(usage.inputTokens || 0))
    bucket.outputTokens += Math.max(0, Math.floor(usage.outputTokens || 0))
    if (usage.estimated) bucket.estimated = true
    this._syncUsage(run)
  }

  _syncUsage(run) {
    const agg = aggregateRunUsage(run.tasks)
    run.budget.usedInputTokens = agg.usedInputTokens
    run.budget.usedOutputTokens = agg.usedOutputTokens
  }

  _finalizeRunStatus(run) {
    if (run.status !== 'running') return
    if (run.tasks.every((t) => t.status === 'done')) {
      const hasWorktrees = run.tasks.some((t) => Boolean(t.worktreeId))
      run.status = hasWorktrees ? 'ready_to_merge' : 'completed'
      return
    }
    if (run.tasks.every((t) => t.status === 'cancelled')) {
      run.status = 'cancelled'
      return
    }
    if (run.tasks.some((t) => t.status === 'failed')) {
      run.status = 'failed'
      return
    }
    run.status = 'awaiting_gate'
    run.activeGateId = run.activeGateId || `gate-blocked-${run.runId}`
    this._emit('run:gate', run.runId, { gateId: run.activeGateId, reason: 'tasks_blocked' })
  }

  controlTask({ runId, taskId, action, replacementAgentId = '' }) {
    if (!CONTROL_ACTIONS.has(action)) {
      throw Object.assign(new Error(`Unsupported task control action: ${action}`), { code: 'SWARM_CONTROL_INVALID' })
    }
    const activeEntry = this._activeRuns.get(runId)
    const run = activeEntry ? activeEntry.run : this.store.getRun(runId)
    if (!run) return null
    const task = run.tasks.find((t) => t.taskId === taskId)
    if (!task) return null

    if (action === 'cancel') {
      const controller = this._activeControllers.get(`${runId}:${taskId}`)
      if (controller) controller.abort()
      task.status = 'cancelled'
      task.finishedAt = Date.now()
      propagateDependencyBlocks(run.tasks)
    } else if (action === 'retry') {
      if (task.status === 'done') {
        throw Object.assign(new Error('Cannot retry a completed task'), { code: 'SWARM_CONTROL_INVALID' })
      }
      const controller = this._activeControllers.get(`${runId}:${taskId}`)
      if (controller) controller.abort()
      task.status = 'ready'
      task.finishedAt = null
    } else if (action === 'reassign') {
      const nextAgent = String(replacementAgentId || '').trim()
      if (!nextAgent) {
        throw Object.assign(new Error('replacementAgentId is required for reassign'), { code: 'SWARM_CONTROL_INVALID' })
      }
      assertIndependentVerifier({
        assignedAgentId: nextAgent,
        verifierAgentId: task.verifierAgentId,
        sameModelIsolatedReview: task.sameModelIsolatedReview,
      })
      const controller = this._activeControllers.get(`${runId}:${taskId}`)
      if (controller) controller.abort()
      task.assignedAgentId = nextAgent
      task.status = 'ready'
      task.finishedAt = null
    }

    return this.store.saveRun(run)
  }

  cancelRun(runId) {
    const activeEntry = this._activeRuns.get(runId)
    const run = activeEntry ? activeEntry.run : this.store.getRun(runId)
    if (!run) return null
    for (const [key, controller] of this._activeControllers.entries()) {
      if (key.startsWith(`${runId}:`)) controller.abort()
    }
    run.status = 'cancelled'
    for (const task of run.tasks) {
      if (task.status === 'pending' || task.status === 'ready' || task.status === 'running' || task.status === 'in_review') {
        task.status = 'cancelled'
        task.finishedAt = Date.now()
      }
    }
    return this.store.saveRun(run)
  }
}

module.exports = { SwarmKernel }
