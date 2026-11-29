function dagError(message) {
  return Object.assign(new Error(message), { code: 'SWARM_GRAPH_INVALID' })
}

function validateTaskGraph(tasks) {
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw dagError('Swarm task graph must contain at least one task')
  }

  const byId = new Map()
  for (const task of tasks) {
    if (!task || typeof task.taskId !== 'string' || !task.taskId.trim()) {
      throw dagError('Every task must have a non-empty taskId')
    }
    if (byId.has(task.taskId)) {
      throw dagError(`Duplicate taskId in graph: ${task.taskId}`)
    }
    byId.set(task.taskId, task)
  }

  const inDegree = new Map()
  const dependents = new Map()
  for (const taskId of byId.keys()) {
    inDegree.set(taskId, 0)
    dependents.set(taskId, [])
  }

  for (const task of tasks) {
    const deps = Array.isArray(task.dependsOn) ? task.dependsOn : []
    const seenDeps = new Set()
    for (const depId of deps) {
      if (!byId.has(depId)) {
        throw dagError(`Task "${task.taskId}" depends on unknown task "${depId}"`)
      }
      if (depId === task.taskId) {
        throw dagError(`Task "${task.taskId}" cannot depend on itself`)
      }
      if (seenDeps.has(depId)) continue
      seenDeps.add(depId)
      dependents.get(depId).push(task.taskId)
      inDegree.set(task.taskId, inDegree.get(task.taskId) + 1)
    }
  }

  // Kahn's topological sort
  const queue = []
  for (const [taskId, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(taskId)
  }

  const order = []
  while (queue.length > 0) {
    const current = queue.shift()
    order.push(current)
    for (const nextId of dependents.get(current)) {
      const nextDeg = inDegree.get(nextId) - 1
      inDegree.set(nextId, nextDeg)
      if (nextDeg === 0) queue.push(nextId)
    }
  }

  if (order.length !== tasks.length) {
    throw dagError('Swarm task graph contains a dependency cycle')
  }

  return order
}

function computeReadyTaskIds(tasks) {
  const statusById = new Map(tasks.map((t) => [t.taskId, t.status]))
  const ready = []
  for (const task of tasks) {
    if (task.status !== 'pending') continue
    const deps = Array.isArray(task.dependsOn) ? task.dependsOn : []
    if (deps.every((depId) => statusById.get(depId) === 'done')) {
      ready.push(task.taskId)
    }
  }
  return ready
}

function propagateDependencyBlocks(tasks) {
  const byId = new Map(tasks.map((t) => [t.taskId, t]))
  const blockedIds = []
  let changed = true

  while (changed) {
    changed = false
    for (const task of tasks) {
      if (task.status !== 'pending' && task.status !== 'ready') continue
      const deps = Array.isArray(task.dependsOn) ? task.dependsOn : []
      const hasFailedUpstream = deps.some((depId) => {
        const dep = byId.get(depId)
        return dep && (dep.status === 'failed' || dep.status === 'cancelled' || dep.status === 'blocked')
      })
      if (hasFailedUpstream) {
        task.status = 'blocked'
        blockedIds.push(task.taskId)
        changed = true
      }
    }
  }

  return blockedIds
}

module.exports = {
  computeReadyTaskIds,
  propagateDependencyBlocks,
  validateTaskGraph,
}
