const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const { registerSwarmIpc } = require('../../src/shell/swarm-ipc.cjs')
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
  fs.writeFileSync(path.join(dir, 'README.md'), '# Security Test\n', 'utf8')
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'pipe' })
}

test('registerSwarmIpc validates inputs strictly and never leaks host paths in snapshots or diffs', async () => {
  const repoDir = makeTempDir('mw-sec-repo-')
  const dataDir = makeTempDir('mw-sec-data-')
  initGitRepo(repoDir)

  const worktreeManager = new WorktreeManager({ managedRoot: dataDir })
  const store = new SwarmStore({ filePath: path.join(dataDir, 'swarm-runs.json') })
  const kernel = new SwarmKernel({
    store,
    worktreeManager,
    executor: async ({ role, cwd }) => {
      if (role === 'worker') {
        fs.writeFileSync(path.join(cwd, 'safe.js'), 'module.exports = 42\n', 'utf8')
        return { summary: 'Created safe.js', usage: { inputTokens: 100, outputTokens: 50 } }
      }
      return {
        rawText: JSON.stringify({ verdict: 'approved', summary: 'Clean', checkedCriteria: [], findings: [] }),
        usage: { inputTokens: 80, outputTokens: 40 },
      }
    },
  })

  const handlers = new Map()
  registerSwarmIpc({
    registerTrustedHandle: (channel, fn) => handlers.set(channel, fn),
    getSwarmKernel: () => kernel,
    getWorktreeManager: () => worktreeManager,
    resolveWorkspaceRoot: () => repoDir,
  })

  try {
    // Reject invalid worktreeId (path traversal)
    await assert.rejects(
      () => handlers.get('worktree:get-diff')({ worktreeId: '../secret' }),
      (err) => err && err.code === 'SWARM_IPC_INVALID',
    )

    // Reject invalid merge strategy
    await assert.rejects(
      () => handlers.get('worktree:merge')({ worktreeId: 'wt-1', strategy: 'force-push' }),
      (err) => err && err.code === 'SWARM_IPC_INVALID',
    )

    // Start run (even if renderer attempts to inject workspaceRoot, Main ignores it and uses resolveWorkspaceRoot)
    const run = await handlers.get('swarm:start')({
      conversationId: 'conv-sec',
      goal: 'Create safe.js',
      workspaceRoot: 'C:\\Windows\\System32',
      roster: { leadAgentId: 'claude', workerAgentIds: ['codex'], verifierAgentId: 'claude' },
      tasks: [
        {
          taskId: 't1',
          title: 'Write safe.js',
          assignedAgentId: 'codex',
          verifierAgentId: 'claude',
          writable: true,
        },
      ],
    })

    const serializedRun = JSON.stringify(run)
    assert.equal(serializedRun.includes(repoDir), false)
    assert.equal(serializedRun.includes(dataDir), false)

    const worktreeId = run.tasks[0].worktreeId
    assert.ok(worktreeId)

    const diff = await handlers.get('worktree:get-diff')({ worktreeId })
    const serializedDiff = JSON.stringify(diff)
    assert.equal(serializedDiff.includes(repoDir), false)
    assert.equal(serializedDiff.includes(dataDir), false)
    assert.ok(diff.files.some((f) => f.relativePath === 'safe.js'))

    const mergeRes = await handlers.get('worktree:merge')({
      worktreeId,
      strategy: 'squash',
      commitMessage: 'feat: merge safe.js',
    })
    assert.equal(mergeRes.ok, true)
    assert.equal(fs.existsSync(path.join(repoDir, 'safe.js')), true)
  } finally {
    await worktreeManager.cleanupAll()
    fs.rmSync(dataDir, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})
