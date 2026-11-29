const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const { createSwarmRuntime } = require('../../src/swarm/swarm-bootstrap.cjs')

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function initGitRepo(dir) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['config', 'user.email', 'test@multiwork.local'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['config', 'user.name', 'Multiwork Test'], { cwd: dir, stdio: 'pipe' })
  fs.writeFileSync(path.join(dir, 'README.md'), '# Bootstrap Test\n', 'utf8')
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'pipe' })
}

test('createSwarmRuntime wires WorktreeManager, SwarmStore, and runAgentFn end-to-end', async () => {
  const repoDir = makeTempDir('mw-boot-repo-')
  const privateRoot = makeTempDir('mw-boot-priv-')
  initGitRepo(repoDir)

  const calls = []
  const runtime = createSwarmRuntime({
    privateRoot,
    getWorkspace: () => ({
      getGroup: (id) => (id === 'conv-boot' ? { id, workdir: repoDir } : null),
    }),
    getDetectedAgents: () => [
      { kind: 'codex', executable: '/fake/codex' },
      { kind: 'claude', executable: '/fake/claude' },
    ],
    runAgentFn: async (agent, prompt, workdir, options) => {
      calls.push({ kind: agent.kind, allowWrite: options.allowWrite, workdir })
      if (agent.kind === 'codex') {
        fs.writeFileSync(path.join(workdir, 'boot.txt'), 'ok\n', 'utf8')
        return { content: 'Created boot.txt', usage: { inputTokens: 120, outputTokens: 60 } }
      }
      return {
        content: JSON.stringify({ verdict: 'approved', summary: 'Looks good', checkedCriteria: [], findings: [] }),
        usage: { inputTokens: 90, outputTokens: 40 },
      }
    },
  })

  try {
    assert.equal(runtime.resolveWorkspaceRoot('conv-boot'), repoDir)

    const run = await runtime.swarmKernel.startRun({
      conversationId: 'conv-boot',
      goal: 'Bootstrap test',
      workspaceRoot: runtime.resolveWorkspaceRoot('conv-boot'),
      roster: { leadAgentId: 'claude', workerAgentIds: ['codex'], verifierAgentId: 'claude' },
      tasks: [
        {
          taskId: 't1',
          title: 'Write boot.txt',
          assignedAgentId: 'codex',
          verifierAgentId: 'claude',
          writable: true,
        },
      ],
    })

    assert.equal(run.status, 'ready_to_merge')
    assert.equal(calls.length, 2)
    assert.equal(calls[0].kind, 'codex')
    assert.equal(calls[0].allowWrite, true)
    assert.notEqual(path.resolve(calls[0].workdir), path.resolve(repoDir))
    assert.equal(calls[1].kind, 'claude')
    assert.equal(calls[1].allowWrite, false)
  } finally {
    await runtime.shutdown()
    await runtime.worktreeManager.cleanupAll()
    fs.rmSync(privateRoot, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})
