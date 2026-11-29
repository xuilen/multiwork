const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const { SwarmKernel } = require('../../src/swarm/swarm-kernel.cjs')
const { SwarmStore } = require('../../src/swarm/swarm-store.cjs')
const { WorktreeManager } = require('../../src/worktree/worktree-manager.cjs')

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function initGitRepo(dir) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['config', 'user.email', 'test@multiwork.local'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['config', 'user.name', 'Multiwork Test'], { cwd: dir, stdio: 'pipe' })
  fs.writeFileSync(path.join(dir, 'README.md'), '# Swarm Repo\n', 'utf8')
  execFileSync('git', ['add', 'README.md'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['commit', '-m', 'Initial'], { cwd: dir, stdio: 'pipe' })
}

test('SwarmKernel executes DAG with isolated worktrees, independent read-only verifier, and revision loop', async () => {
  const repoDir = makeTempDir('mw-swarm-repo-')
  const dataDir = makeTempDir('mw-swarm-data-')
  initGitRepo(repoDir)

  const worktreeManager = new WorktreeManager({ managedRoot: dataDir })
  const store = new SwarmStore({ filePath: path.join(dataDir, 'swarm-runs.json') })

  let task1Attempts = 0
  const verifierCalls = []

  const executor = async ({ role, agentId, task, cwd, writable, sessionFresh }) => {
    if (role === 'worker') {
      assert.equal(writable, task.writable)
      if (task.taskId === 't1') {
        task1Attempts += 1
        fs.writeFileSync(path.join(cwd, 'a.txt'), `attempt-${task1Attempts}\n`, 'utf8')
      } else {
        fs.writeFileSync(path.join(cwd, 'b.txt'), 'done-b\n', 'utf8')
      }
      return {
        summary: `Completed ${task.taskId} attempt ${task1Attempts || 1}`,
        usage: { inputTokens: 200, outputTokens: 100, estimated: false },
      }
    }

    // Verifier MUST always be read-only and run in a fresh session
    assert.equal(role, 'verifier')
    assert.equal(writable, false)
    assert.equal(sessionFresh, true)
    assert.notEqual(agentId, task.assignedAgentId)
    verifierCalls.push({ taskId: task.taskId, agentId })

    if (task.taskId === 't1' && task1Attempts === 1) {
      return {
        rawText: JSON.stringify({
          verdict: 'changes_requested',
          summary: 'Need second attempt',
          checkedCriteria: [{ criterion: 'a.txt exists', passed: false }],
          findings: [{ id: 'F1', severity: 'major', summary: 'Fix attempt' }],
        }),
        usage: { inputTokens: 150, outputTokens: 80, estimated: false },
      }
    }

    return {
      rawText: JSON.stringify({
        verdict: 'approved',
        summary: 'Verified cleanly',
        checkedCriteria: [{ criterion: 'passes', passed: true }],
        findings: [],
      }),
      usage: { inputTokens: 120, outputTokens: 60, estimated: false },
    }
  }

  const kernel = new SwarmKernel({ store, worktreeManager, executor })
  try {
    const run = await kernel.startRun({
      conversationId: 'conv-1',
      goal: 'Build feature A and B',
      workspaceRoot: repoDir,
      roster: {
        leadAgentId: 'claude',
        workerAgentIds: ['codex', 'gemini'],
        verifierAgentId: 'claude',
      },
      tasks: [
        {
          taskId: 't1',
          title: 'Write A',
          description: 'Create a.txt',
          acceptanceCriteria: ['a.txt exists'],
          dependsOn: [],
          assignedAgentId: 'codex',
          verifierAgentId: 'claude',
          writable: true,
        },
        {
          taskId: 't2',
          title: 'Write B',
          description: 'Create b.txt',
          acceptanceCriteria: ['b.txt exists'],
          dependsOn: ['t1'],
          assignedAgentId: 'gemini',
          verifierAgentId: 'claude',
          writable: true,
        },
      ],
    })

    assert.equal(run.status, 'ready_to_merge')
    assert.equal(task1Attempts, 2)
    assert.equal(verifierCalls.length, 3)
    assert.equal(run.tasks.find((t) => t.taskId === 't1').status, 'done')
    assert.equal(run.tasks.find((t) => t.taskId === 't2').status, 'done')
    assert.ok(run.tasks.find((t) => t.taskId === 't1').worktreeId)
    assert.ok(run.tasks.find((t) => t.taskId === 't2').worktreeId)
    assert.ok(run.budget.usedInputTokens > 0)
  } finally {
    await worktreeManager.cleanupAll()
    fs.rmSync(dataDir, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})

test('SwarmStore recovery marks nonterminal runs interrupted on restart and never auto-resumes writable tasks', () => {
  const dataDir = makeTempDir('mw-swarm-recover-')
  const filePath = path.join(dataDir, 'swarm-runs.json')
  try {
    const store1 = new SwarmStore({ filePath })
    store1.saveRun({
      runId: 'run-crash',
      conversationId: 'conv-crash',
      mode: 'swarm',
      goal: 'Crash test',
      workspaceRootHash: 'hash-1',
      baseBranch: 'main',
      baseCommit: 'abc1234',
      status: 'running',
      roster: { leadAgentId: 'claude', workerAgentIds: ['codex'], verifierAgentId: 'claude' },
      budget: { maxRevisionRounds: 2, usedInputTokens: 0, usedOutputTokens: 0 },
      tasks: [
        {
          taskId: 't1',
          title: 'Writable task',
          description: 'Edit code',
          acceptanceCriteria: [],
          dependsOn: [],
          assignedAgentId: 'codex',
          verifierAgentId: 'claude',
          writable: true,
          worktreeId: 'wt-1',
          status: 'running',
          revisionCount: 0,
          summary: '',
          verificationReport: null,
          usage: { inputTokens: 0, outputTokens: 0, estimated: false },
          startedAt: Date.now(),
          finishedAt: null,
        },
      ],
      mailbox: [],
      activeGateId: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })

    // Simulate restart by loading a fresh store instance
    const store2 = new SwarmStore({ filePath })
    const recovered = store2.reconcileInterruptedOnStartup()
    assert.equal(recovered.length, 1)
    const run = store2.getRun('run-crash')
    assert.equal(run.status, 'interrupted')
    assert.equal(run.tasks[0].status, 'blocked')
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})
