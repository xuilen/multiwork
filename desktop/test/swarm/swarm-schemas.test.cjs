const test = require('node:test')
const assert = require('node:assert/strict')

const {
  SafeIdSchema,
  SwarmStartInputSchema,
  SwarmStartIpcInputSchema,
} = require('../../src/swarm/swarm-schemas.cjs')
const { assertIndependentVerifier } = require('../../src/swarm/swarm-verifier.cjs')

test('SafeIdSchema rejects traversal, trailing dot, and .lock identifiers', () => {
  assert.equal(SafeIdSchema.safeParse('task-1').success, true)
  assert.equal(SafeIdSchema.safeParse('task..1').success, false)
  assert.equal(SafeIdSchema.safeParse('task.').success, false)
  assert.equal(SafeIdSchema.safeParse('task.lock').success, false)
  assert.equal(SafeIdSchema.safeParse('-flag').success, false)
})

test('SwarmStartIpcInputSchema strips/rejects workspaceRoot and trims agent IDs', () => {
  const parsed = SwarmStartIpcInputSchema.parse({
    conversationId: 'conv-1',
    goal: 'Ship Swarm',
    workspaceRoot: 'C:\\secret\\host\\path',
    roster: { leadAgentId: ' claude ', workerAgentIds: [' codex '], verifierAgentId: ' claude ' },
    tasks: [
      {
        taskId: 't1',
        title: 'Task 1',
        assignedAgentId: ' codex ',
        verifierAgentId: ' claude ',
      },
    ],
  })

  assert.equal('workspaceRoot' in parsed, false)
  assert.equal(parsed.roster.leadAgentId, 'claude')
  assert.equal(parsed.tasks[0].assignedAgentId, 'codex')
  assert.equal(parsed.tasks[0].verifierAgentId, 'claude')
})

test('assertIndependentVerifier blocks whitespace-padded same-agent bypass', () => {
  assert.throws(
    () => assertIndependentVerifier({
      assignedAgentId: 'codex',
      verifierAgentId: ' codex ',
      sameModelIsolatedReview: false,
    }),
    (err) => err && err.code === 'SWARM_VERIFIER_NOT_INDEPENDENT',
  )
})
