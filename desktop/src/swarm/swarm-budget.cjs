function addAgentBucket(byAgent, agentId, usage) {
  if (!usage) return { input: 0, output: 0, estimated: false }
  const input = Number.isFinite(usage.inputTokens) ? Math.max(0, Math.floor(usage.inputTokens)) : 0
  const output = Number.isFinite(usage.outputTokens) ? Math.max(0, Math.floor(usage.outputTokens)) : 0
  const estimated = Boolean(usage.estimated)
  if (input === 0 && output === 0 && !estimated) {
    return { input: 0, output: 0, estimated: false }
  }
  const key = agentId || 'unknown'
  if (!byAgent[key]) {
    byAgent[key] = { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimated: false }
  }
  byAgent[key].inputTokens += input
  byAgent[key].outputTokens += output
  byAgent[key].totalTokens += input + output
  if (estimated) byAgent[key].estimated = true
  return { input, output, estimated }
}

function aggregateRunUsage(tasks) {
  let usedInputTokens = 0
  let usedOutputTokens = 0
  let hasEstimated = false
  const byAgent = {}

  for (const task of Array.isArray(tasks) ? tasks : []) {
    const workerDelta = addAgentBucket(byAgent, task.assignedAgentId, task.usage)
    usedInputTokens += workerDelta.input
    usedOutputTokens += workerDelta.output
    if (workerDelta.estimated) hasEstimated = true

    if (task.verifierAgentId && task.verifierUsage) {
      const verifierDelta = addAgentBucket(byAgent, task.verifierAgentId, task.verifierUsage)
      usedInputTokens += verifierDelta.input
      usedOutputTokens += verifierDelta.output
      if (verifierDelta.estimated) hasEstimated = true
    }
  }

  return {
    usedInputTokens,
    usedOutputTokens,
    totalTokens: usedInputTokens + usedOutputTokens,
    hasEstimated,
    byAgent,
  }
}

function evaluateBudgetStatus({ usedInputTokens = 0, usedOutputTokens = 0, maxTotalTokens }) {
  const totalTokens = Math.max(0, usedInputTokens) + Math.max(0, usedOutputTokens)
  if (!Number.isFinite(maxTotalTokens) || maxTotalTokens <= 0) {
    return {
      totalTokens,
      maxTotalTokens: null,
      ratio: 0,
      exceeded: false,
      requiresGate: false,
    }
  }
  const exceeded = totalTokens >= maxTotalTokens
  return {
    totalTokens,
    maxTotalTokens,
    ratio: totalTokens / maxTotalTokens,
    exceeded,
    requiresGate: exceeded,
  }
}

module.exports = {
  aggregateRunUsage,
  evaluateBudgetStatus,
}
