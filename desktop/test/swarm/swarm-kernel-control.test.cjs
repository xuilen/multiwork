const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const { SwarmKernel } = require('../../src/swarm/swarm-kernel.cjs')
const { SwarmStore } = require('../../src/swarm/swarm-store.cjs')
const { WorktreeManager } = require('../../src/worktree/worktree-manager.cjs')
const { aggregateRunUsage } = require('../../src/swarm/swarm-budget.cjs')

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function initGitRepo(dir) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['config', 'user.email', 'test@multiwork.local'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['config', 'user.name', 'Multiwork Test'], { cwd: dir, stdio: 'pipe' })
  fs.writeFileSync(path.join(dir, 'README.md'), '# Repo\n', 'utf8')
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'pipe' })
}

test('cancelRun mid-run aborts active verifier and persists final cancelled status without overwrite', async () => {
  const dataDir = makeTempDir('mw-ctrl-cancel-')
  const store = new SwarmStore({ filePath: path.join(dataDir, 'swarm-runs.json') })
  let verifierSignalAborted = false
  let kernelRef = null
  let activeRunId = ''

  const kernel = new SwarmKernel({
    store,
    worktreeManager: null,
    executor: async ({ role, runId, signal }) => {
      activeRunId = runId
      if (role === 'worker') {
        return { summary: 'worker done', usage: { inputTokens: 100, outputTokens: 50 } }
      }
      // Pause inside verifier and trigger cancelRun
      return new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          verifierSignalAborted = true
          resolve({ rawText: JSON.stringify({ verdict: 'approved', summary: 'late' }) })
        })
        setTimeout(() => kernelRef.cancelRun(runId), 15)
      })
    },
  })
  kernelRef = kernel

  try {
    const run = await kernel.startRun({
      conversationId: 'conv-cancel',
      goal: 'Cancel during review',
      roster: { leadAgentId: 'claude', workerAgentIds: ['codex'], verifierAgentId: 'claude' },
      tasks: [
        { taskId: 't1', title: 'T1', assignedAgentId: 'codex', verifierAgentId: 'claude', writable: false },
        { taskId: 't2', title: 'T2', dependsOn: ['t1'], assignedAgentId: 'codex', verifierAgentId: null, writable: false },
      ],
    })

    assert.equal(verifierSignalAborted, true)
    assert.equal(run.status, 'cancelled')
    assert.equal(store.getRun(activeRunId).status, 'cancelled')
    assert.equal(run.tasks.find((t) => t.taskId === 't1').status, 'cancelled')
    assert.equal(run.tasks.find((t) => t.taskId === 't2').status, 'cancelled')
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

test('non-Git writable tasks run serially (max 1 concurrent writer) and Git repo without worktreeManager fails closed', async () => {
  const plainDir = makeTempDir('mw-ctrl-plain-')
  const repoDir = makeTempDir('mw-ctrl-git-')
  const dataDir = makeTempDir('mw-ctrl-data-')
  initGitRepo(repoDir)

  const store = new SwarmStore({ filePath: path.join(dataDir, 'swarm-runs.json') })
  let activeWriters = 0
  let peakWriters = 0

  const kernel = new SwarmKernel({
    store,
    worktreeManager: null,
    maxConcurrency: 3,
    executor: async () => {
      activeWriters += 1
      peakWriters = Math.max(peakWriters, activeWriters)
      await new Promise((r) => setTimeout(r, 30))
      activeWriters -= 1
      return { summary: 'ok', usage: { inputTokens: 10, outputTokens: 10 } }
    },
  })

  try {
    // 1. Git repo with writable task but no worktreeManager -> fail closed
    await assert.rejects(
      () => kernel.startRun({
        conversationId: 'conv-no-wt',
        goal: 'Should fail closed',
        workspaceRoot: repoDir,
        roster: { leadAgentId: 'claude', workerAgentIds: ['codex'], verifierAgentId: 'claude' },
        tasks: [{ taskId: 't1', title: 'W1', assignedAgentId: 'codex', writable: true }],
      }),
      (err) => err && err.code === 'SWARM_WORKTREE_REQUIRED',
    )

    // 2. Non-Git directory with 2 ready writable tasks -> serialized (peakWriters === 1)
    const run = await kernel.startRun({
      conversationId: 'conv-plain',
      goal: 'Serialize non-git writers',
      workspaceRoot: plainDir,
      roster: { leadAgentId: 'claude', workerAgentIds: ['codex', 'gemini'], verifierAgentId: 'claude' },
      tasks: [
        { taskId: 'w1', title: 'W1', assignedAgentId: 'codex', writable: true },
        { taskId: 'w2', title: 'W2', assignedAgentId: 'gemini', writable: true },
      ],
    })
    assert.equal(run.status, 'completed')
    assert.equal(peakWriters, 1)
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true })
    fs.rmSync(plainDir, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})

test('budget gate pauses before next task when exceeded, does not stall finished run, and attributes verifier tokens separately', async () => {
  const dataDir = makeTempDir('mw-ctrl-budget-')
  const store = new SwarmStore({ filePath: path.join(dataDir, 'swarm-runs.json') })
  const events = []

  const kernel = new SwarmKernel({
    store,
    worktreeManager: null,
    executor: async ({ role }) => {
      if (role === 'worker') {
        return { summary: 'done', usage: { inputTokens: 400, outputTokens: 200 } }
      }
      return {
        rawText: JSON.stringify({ verdict: 'approved', summary: 'ok', checkedCriteria: [], findings: [] }),
        usage: { inputTokens: 300, outputTokens: 100 },
      }
    },
  })
  kernel.onEvent((e) => events.push(e))

  try {
    // 1. Single task reaching maxTotalTokens (1000) finishes cleanly as completed
    const singleRun = await kernel.startRun({
      conversationId: 'conv-b1',
      goal: 'Exact budget finish',
      roster: { leadAgentId: 'claude', workerAgentIds: ['codex'], verifierAgentId: 'claude' },
      budget: { maxTotalTokens: 1000 },
      tasks: [{ taskId: 't1', title: 'T1', assignedAgentId: 'codex', verifierAgentId: 'claude', writable: false }],
    })
    assert.equal(singleRun.status, 'completed')
    const usage = aggregateRunUsage(singleRun.tasks)
    assert.equal(usage.byAgent.codex.totalTokens, 600)
    assert.equal(usage.byAgent.claude.totalTokens, 400)

    // 2. Two sequential tasks where t1 hits budget -> pauses in awaiting_gate before t2 runs
    const gatedRun = await kernel.startRun({
      conversationId: 'conv-b2',
      goal: 'Budget pause before t2',
      roster: { leadAgentId: 'claude', workerAgentIds: ['codex'], verifierAgentId: 'claude' },
      budget: { maxTotalTokens: 1000 },
      tasks: [
        { taskId: 't1', title: 'T1', assignedAgentId: 'codex', verifierAgentId: 'claude', writable: false },
        { taskId: 't2', title: 'T2', dependsOn: ['t1'], assignedAgentId: 'codex', verifierAgentId: null, writable: false },
      ],
    })
    assert.equal(gatedRun.status, 'awaiting_gate')
    assert.ok(gatedRun.activeGateId)
    assert.equal(gatedRun.tasks.find((t) => t.taskId === 't2').status, 'ready')
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})
