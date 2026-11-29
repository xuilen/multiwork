const test = require('node:test')
const assert = require('node:assert/strict')

const {
  aggregateRunUsage,
  evaluateBudgetStatus,
} = require('../../src/swarm/swarm-budget.cjs')

test('aggregateRunUsage sums token usage across tasks and tracks estimated flag', () => {
  const summary = aggregateRunUsage([
    { taskId: 't1', assignedAgentId: 'codex', usage: { inputTokens: 1000, outputTokens: 500, estimated: false } },
    { taskId: 't2', assignedAgentId: 'claude', usage: { inputTokens: 2000, outputTokens: 800, estimated: true } },
    { taskId: 't3', assignedAgentId: 'codex', usage: { inputTokens: 500, outputTokens: 200, estimated: false } },
  ])

  assert.equal(summary.usedInputTokens, 3500)
  assert.equal(summary.usedOutputTokens, 1500)
  assert.equal(summary.totalTokens, 5000)
  assert.equal(summary.hasEstimated, true)
  assert.equal(summary.byAgent.codex.totalTokens, 2200)
  assert.equal(summary.byAgent.claude.totalTokens, 2800)
})

test('evaluateBudgetStatus triggers gate when total tokens reach or exceed maxTotalTokens', () => {
  const ok = evaluateBudgetStatus({ usedInputTokens: 1000, usedOutputTokens: 500, maxTotalTokens: 5000 })
  assert.equal(ok.exceeded, false)
  assert.equal(ok.requiresGate, false)

  const exceeded = evaluateBudgetStatus({ usedInputTokens: 3500, usedOutputTokens: 1600, maxTotalTokens: 5000 })
  assert.equal(exceeded.exceeded, true)
  assert.equal(exceeded.requiresGate, true)
})
