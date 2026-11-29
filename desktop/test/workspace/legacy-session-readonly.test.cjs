const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const { loadWorkspaceState, saveWorkspaceState } = require('../../src/workspace/local-workspace-state.cjs')

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

test('loadWorkspaceState preserves persisted legacy groups and messages without data loss', () => {
  const dir = makeTempDir('mw-legacy-ro-')
  const storagePath = path.join(dir, 'meldwork-workspace.json')

  const legacyState = {
    version: 3,
    groups: [
      {
        id: 'grp-legacy-v4',
        name: 'Legacy V4 Discussion',
        conversationType: 'group',
        agentKinds: ['codex', 'claude'],
        allowWrite: false,
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:05:00.000Z',
      },
    ],
    messages: [
      {
        id: 'msg-1',
        groupId: 'grp-legacy-v4',
        senderType: 'user',
        senderName: 'You',
        content: 'Compare architecture options',
        createdAt: '2026-10-01T00:01:00.000Z',
      },
      {
        id: 'msg-2',
        groupId: 'grp-legacy-v4',
        senderType: 'agent',
        agentKind: 'codex',
        senderName: 'Codex',
        content: 'Option A is safer.',
        createdAt: '2026-10-01T00:02:00.000Z',
      },
    ],
    sessions: {},
  }

  try {
    saveWorkspaceState(storagePath, legacyState)
    const loaded = loadWorkspaceState(storagePath)
    assert.equal(loaded.trusted, true)
    const group = loaded.state.groups.find((g) => g.id === 'grp-legacy-v4')
    assert.ok(group, 'Legacy group must be preserved')
    assert.equal(group.name, 'Legacy V4 Discussion')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
