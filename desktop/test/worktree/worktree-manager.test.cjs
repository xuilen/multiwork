const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const { WorktreeManager } = require('../../src/worktree/worktree-manager.cjs')

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function initGitRepo(dir) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['config', 'user.email', 'test@multiwork.local'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['config', 'user.name', 'Multiwork Test'], { cwd: dir, stdio: 'pipe' })
  fs.writeFileSync(path.join(dir, 'README.md'), '# Sample Repo\n', 'utf8')
  execFileSync('git', ['add', 'README.md'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: dir, stdio: 'pipe' })
}

test('creates isolated Git worktrees for concurrent writable tasks without cross-contamination', async () => {
  const repoDir = makeTempDir('mw-wt-repo-')
  const managedRoot = makeTempDir('mw-wt-managed-')
  initGitRepo(repoDir)

  const manager = new WorktreeManager({ managedRoot })
  try {
    const leaseA = await manager.createLease({ repoRoot: repoDir, runId: 'run-001', taskId: 'task-a' })
    const leaseB = await manager.createLease({ repoRoot: repoDir, runId: 'run-001', taskId: 'task-b' })

    assert.notEqual(leaseA.worktreeId, leaseB.worktreeId)
    assert.notEqual(leaseA.branchName, leaseB.branchName)

    const pathA = manager.resolveWorktreePath(leaseA.worktreeId)
    const pathB = manager.resolveWorktreePath(leaseB.worktreeId)
    assert.notEqual(path.resolve(pathA), path.resolve(pathB))
    assert.notEqual(path.resolve(pathA), path.resolve(repoDir))
    assert.equal(fs.existsSync(pathA), true)
    assert.equal(fs.existsSync(pathB), true)

    // Parallel writes to the exact same filename stay completely isolated
    fs.writeFileSync(path.join(pathA, 'shared.txt'), 'from-task-a\n', 'utf8')
    fs.writeFileSync(path.join(pathB, 'shared.txt'), 'from-task-b\n', 'utf8')

    assert.equal(fs.readFileSync(path.join(pathA, 'shared.txt'), 'utf8'), 'from-task-a\n')
    assert.equal(fs.readFileSync(path.join(pathB, 'shared.txt'), 'utf8'), 'from-task-b\n')
    assert.equal(fs.existsSync(path.join(repoDir, 'shared.txt')), false)

    // Public lease never exposes host absolute paths
    const pub = manager.toPublicLease(leaseA)
    assert.equal(pub.worktreeId, leaseA.worktreeId)
    assert.equal(pub.branchName, leaseA.branchName)
    assert.equal(pub.status, 'active')
    assert.equal('path' in pub, false)
    assert.equal('worktreePath' in pub, false)
    assert.equal('repoRoot' in pub, false)
  } finally {
    await manager.cleanupAll()
    fs.rmSync(managedRoot, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})

test('rejects invalid or shell-injection runId and taskId values fail-closed', async () => {
  const repoDir = makeTempDir('mw-wt-badid-')
  const managedRoot = makeTempDir('mw-wt-managed-badid-')
  initGitRepo(repoDir)

  const manager = new WorktreeManager({ managedRoot })
  try {
    const badInputs = [
      { runId: '../escape', taskId: 'task-1' },
      { runId: 'run-1', taskId: 'task; rm -rf /' },
      { runId: 'run 1', taskId: 'task-1' },
      { runId: '', taskId: 'task-1' },
      { runId: 'run-1', taskId: '..\\win' },
      { runId: 'foo.lock', taskId: 'task-1' },
      { runId: 'run-1', taskId: 'foo.' },
    ]
    for (const pair of badInputs) {
      await assert.rejects(
        () => manager.createLease({ repoRoot: repoDir, ...pair }),
        (err) => err && err.code === 'WORKTREE_INVALID_ID',
      )
    }
  } finally {
    fs.rmSync(managedRoot, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})

test('rejects non-Git directory with WORKTREE_NOT_GIT_REPO', async () => {
  const plainDir = makeTempDir('mw-wt-nogit-')
  const managedRoot = makeTempDir('mw-wt-managed-nogit-')
  const manager = new WorktreeManager({ managedRoot })
  try {
    await assert.rejects(
      () => manager.createLease({ repoRoot: plainDir, runId: 'run-1', taskId: 'task-1' }),
      (err) => err && err.code === 'WORKTREE_NOT_GIT_REPO',
    )
  } finally {
    fs.rmSync(managedRoot, { recursive: true, force: true })
    fs.rmSync(plainDir, { recursive: true, force: true })
  }
})

test('discard removes worktree directory and temporary branch, and cleanupOrphans prunes stale leases', async () => {
  const repoDir = makeTempDir('mw-wt-cleanup-')
  const managedRoot = makeTempDir('mw-wt-managed-cleanup-')
  initGitRepo(repoDir)

  const manager = new WorktreeManager({ managedRoot })
  try {
    const leaseKeep = await manager.createLease({ repoRoot: repoDir, runId: 'run-2', taskId: 'keep' })
    const leaseDiscard = await manager.createLease({ repoRoot: repoDir, runId: 'run-2', taskId: 'discard' })
    const leaseOrphan = await manager.createLease({ repoRoot: repoDir, runId: 'run-2', taskId: 'orphan' })

    const discardPath = manager.resolveWorktreePath(leaseDiscard.worktreeId)
    const orphanPath = manager.resolveWorktreePath(leaseOrphan.worktreeId)

    await manager.discardLease(leaseDiscard.worktreeId)
    assert.equal(fs.existsSync(discardPath), false)
    assert.equal(manager.getLease(leaseDiscard.worktreeId).status, 'discarded')

    const pruned = await manager.cleanupOrphans({ activeWorktreeIds: [leaseKeep.worktreeId] })
    assert.ok(pruned.includes(leaseOrphan.worktreeId))
    assert.equal(fs.existsSync(orphanPath), false)
    assert.equal(fs.existsSync(manager.resolveWorktreePath(leaseKeep.worktreeId)), true)
  } finally {
    await manager.cleanupAll()
    fs.rmSync(managedRoot, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})

test('handles long valid UUID runId and taskId within 64-char worktreeId bound', async () => {
  const repoDir = makeTempDir('mw-wt-uuid-')
  const managedRoot = makeTempDir('mw-wt-managed-uuid-')
  initGitRepo(repoDir)

  const manager = new WorktreeManager({ managedRoot })
  try {
    const runId = '550e8400-e29b-41d4-a716-446655440000'
    const taskId = 'task-feature-authentication-refactor-001'
    const lease = await manager.createLease({ repoRoot: repoDir, runId, taskId })
    assert.ok(lease.worktreeId.length <= 64)
    assert.equal(lease.runId, runId)
    assert.equal(lease.taskId, taskId)
  } finally {
    await manager.cleanupAll()
    fs.rmSync(managedRoot, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})
