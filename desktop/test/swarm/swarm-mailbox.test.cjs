const test = require('node:test')
const assert = require('node:assert/strict')

const {
  MAX_MAILBOX_SUMMARY_CHARS,
  createMailboxMessage,
  filterMailboxForTask,
} = require('../../src/swarm/swarm-mailbox.cjs')

test('createMailboxMessage validates type, truncates oversized summary, and preserves artifactRefs', () => {
  const longText = 'x'.repeat(MAX_MAILBOX_SUMMARY_CHARS + 500)
  const msg = createMailboxMessage({
    runId: 'run-1',
    fromTaskId: 'task-1',
    toTaskId: 'task-2',
    fromAgentId: 'codex',
    type: 'handoff',
    summary: longText,
    artifactRefs: ['diff:wt-1'],
  })

  assert.ok(msg.messageId)
  assert.equal(msg.type, 'handoff')
  assert.equal(msg.summary.length, MAX_MAILBOX_SUMMARY_CHARS)
  assert.deepEqual(msg.artifactRefs, ['diff:wt-1'])
})

test('createMailboxMessage rejects invalid message type', () => {
  assert.throws(
    () => createMailboxMessage({
      runId: 'run-1',
      fromTaskId: 't1',
      toTaskId: null,
      fromAgentId: 'codex',
      type: 'chat_dump',
      summary: 'bad',
    }),
    (err) => err && err.code === 'SWARM_MAILBOX_INVALID',
  )
})

test('filterMailboxForTask returns targeted messages and global broadcasts only', () => {
  const mailbox = [
    createMailboxMessage({ runId: 'r1', fromTaskId: 't1', toTaskId: 't2', fromAgentId: 'a1', type: 'handoff', summary: 'for t2' }),
    createMailboxMessage({ runId: 'r1', fromTaskId: 't1', toTaskId: 't3', fromAgentId: 'a1', type: 'handoff', summary: 'for t3' }),
    createMailboxMessage({ runId: 'r1', fromTaskId: null, toTaskId: null, fromAgentId: 'lead', type: 'decision', summary: 'global' }),
  ]

  const forT2 = filterMailboxForTask(mailbox, 't2')
  assert.equal(forT2.length, 2)
  assert.deepEqual(forT2.map((m) => m.summary), ['for t2', 'global'])
})
