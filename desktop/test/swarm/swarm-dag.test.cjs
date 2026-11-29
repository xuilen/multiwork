const test = require('node:test')
const assert = require('node:assert/strict')

const {
  validateTaskGraph,
  computeReadyTaskIds,
  propagateDependencyBlocks,
} = require('../../src/swarm/swarm-dag.cjs')

test('validateTaskGraph accepts a valid DAG and returns topological order', () => {
  const tasks = [
    { taskId: 'design', dependsOn: [] },
    { taskId: 'backend', dependsOn: ['design'] },
    { taskId: 'frontend', dependsOn: ['design'] },
    { taskId: 'integrate', dependsOn: ['backend', 'frontend'] },
  ]
  const order = validateTaskGraph(tasks)
  assert.equal(order.length, 4)
  assert.equal(order[0], 'design')
  assert.equal(order[3], 'integrate')
})

test('validateTaskGraph rejects cycles and missing dependency references with SWARM_GRAPH_INVALID', () => {
  assert.throws(
    () => validateTaskGraph([
      { taskId: 'a', dependsOn: ['b'] },
      { taskId: 'b', dependsOn: ['a'] },
    ]),
    (err) => err && err.code === 'SWARM_GRAPH_INVALID',
  )

  assert.throws(
    () => validateTaskGraph([
      { taskId: 'a', dependsOn: ['nonexistent'] },
    ]),
    (err) => err && err.code === 'SWARM_GRAPH_INVALID',
  )

  assert.throws(
    () => validateTaskGraph([
      { taskId: 'dup', dependsOn: [] },
      { taskId: 'dup', dependsOn: [] },
    ]),
    (err) => err && err.code === 'SWARM_GRAPH_INVALID',
  )
})

test('computeReadyTaskIds returns only pending tasks whose dependencies are all done', () => {
  const tasks = [
    { taskId: 't1', dependsOn: [], status: 'done' },
    { taskId: 't2', dependsOn: ['t1'], status: 'pending' },
    { taskId: 't3', dependsOn: ['t1', 't2'], status: 'pending' },
    { taskId: 't4', dependsOn: [], status: 'running' },
  ]
  assert.deepEqual(computeReadyTaskIds(tasks), ['t2'])
})

test('propagateDependencyBlocks blocks only downstream tasks of failed/cancelled tasks without touching unrelated branches', () => {
  const tasks = [
    { taskId: 'branchA-1', dependsOn: [], status: 'failed' },
    { taskId: 'branchA-2', dependsOn: ['branchA-1'], status: 'pending' },
    { taskId: 'branchA-3', dependsOn: ['branchA-2'], status: 'pending' },
    { taskId: 'branchB-1', dependsOn: [], status: 'running' },
    { taskId: 'branchB-2', dependsOn: ['branchB-1'], status: 'pending' },
  ]
  const blockedIds = propagateDependencyBlocks(tasks)
  assert.deepEqual(blockedIds.sort(), ['branchA-2', 'branchA-3'])
  assert.equal(tasks.find((t) => t.taskId === 'branchB-2').status, 'pending')
})
