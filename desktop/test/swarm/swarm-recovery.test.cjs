const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const { SwarmStore } = require('../../src/swarm/swarm-store.cjs')

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

test('SwarmStore backs up corrupted JSON file before recovering cleanly', () => {
  const dir = makeTempDir('mw-store-corrupt-')
  const filePath = path.join(dir, 'swarm-runs.json')
  try {
    fs.writeFileSync(filePath, '{ broken-json', 'utf8')
    const store = new SwarmStore({ filePath })
    assert.deepEqual(store.listByConversation('any'), [])

    const backups = fs.readdirSync(dir).filter((f) => f.startsWith('swarm-runs.json.corrupt.'))
    assert.equal(backups.length, 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('SwarmStore startup reconciliation marks planning, running, and verifying runs as interrupted', () => {
  const dir = makeTempDir('mw-store-reconcile-')
  const filePath = path.join(dir, 'swarm-runs.json')
  try {
    const store1 = new SwarmStore({ filePath })
    for (const status of ['planning', 'running', 'verifying', 'completed']) {
      store1.saveRun({
        runId: `run-${status}`,
        conversationId: 'conv-1',
        mode: 'swarm',
        goal: status,
        workspaceRootHash: 'h1',
        baseBranch: 'main',
        baseCommit: '1234567',
        status,
        roster: { leadAgentId: 'claude', workerAgentIds: ['codex'], verifierAgentId: 'claude' },
        budget: { maxRevisionRounds: 2, usedInputTokens: 0, usedOutputTokens: 0 },
        tasks: [],
        mailbox: [],
        activeGateId: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
    }

    const store2 = new SwarmStore({ filePath })
    const recovered = store2.reconcileInterruptedOnStartup()
    assert.equal(recovered.length, 3)
    assert.equal(store2.getRun('run-planning').status, 'interrupted')
    assert.equal(store2.getRun('run-running').status, 'interrupted')
    assert.equal(store2.getRun('run-verifying').status, 'interrupted')
    assert.equal(store2.getRun('run-completed').status, 'completed')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
