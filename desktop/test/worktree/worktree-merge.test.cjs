const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const { WorktreeManager } = require('../../src/worktree/worktree-manager.cjs')
const { mergeWorktreeLease } = require('../../src/worktree/worktree-merge.cjs')

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function initGitRepo(dir) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['config', 'user.email', 'test@multiwork.local'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['config', 'user.name', 'Multiwork Test'], { cwd: dir, stdio: 'pipe' })
  fs.writeFileSync(path.join(dir, 'shared.txt'), 'line 1\nline 2\n', 'utf8')
  execFileSync('git', ['add', 'shared.txt'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: dir, stdio: 'pipe' })
}

test('mergeWorktreeLease performs clean squash merge and cleans up worktree', async () => {
  const repoDir = makeTempDir('mw-merge-ok-')
  const managedRoot = makeTempDir('mw-merge-managed-ok-')
  initGitRepo(repoDir)

  const manager = new WorktreeManager({ managedRoot })
  try {
    const lease = await manager.createLease({ repoRoot: repoDir, runId: 'run-m1', taskId: 'feat-a' })
    const wtPath = manager.resolveWorktreePath(lease.worktreeId)
    fs.writeFileSync(path.join(wtPath, 'feature.txt'), 'hello from swarm\n', 'utf8')

    const result = await mergeWorktreeLease({
      manager,
      worktreeId: lease.worktreeId,
      strategy: 'squash',
      commitMessage: 'feat: add feature from swarm',
    })

    assert.equal(result.ok, true)
    assert.ok(result.mergedCommit && result.mergedCommit.length >= 7)
    assert.equal(fs.readFileSync(path.join(repoDir, 'feature.txt'), 'utf8').replace(/\r\n/g, '\n'), 'hello from swarm\n')
    assert.equal(fs.existsSync(wtPath), false)
    assert.equal(manager.getLease(lease.worktreeId).status, 'merged')
  } finally {
    await manager.cleanupAll()
    fs.rmSync(managedRoot, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})

test('mergeWorktreeLease refuses merge when main workspace has dirty uncommitted edits without losing user work', async () => {
  const repoDir = makeTempDir('mw-merge-dirty-')
  const managedRoot = makeTempDir('mw-merge-managed-dirty-')
  initGitRepo(repoDir)

  const manager = new WorktreeManager({ managedRoot })
  try {
    const lease = await manager.createLease({ repoRoot: repoDir, runId: 'run-m2', taskId: 'feat-b' })
    const wtPath = manager.resolveWorktreePath(lease.worktreeId)
    fs.writeFileSync(path.join(wtPath, 'shared.txt'), 'agent edit\n', 'utf8')

    // User has uncommitted changes in main repo
    fs.writeFileSync(path.join(repoDir, 'shared.txt'), 'user unsaved work\n', 'utf8')

    const result = await mergeWorktreeLease({
      manager,
      worktreeId: lease.worktreeId,
      strategy: 'squash',
    })

    assert.equal(result.ok, false)
    assert.equal(result.errorCode, 'WORKTREE_MERGE_DIRTY_WORKSPACE')
    // User's uncommitted work must remain completely intact
    assert.equal(fs.readFileSync(path.join(repoDir, 'shared.txt'), 'utf8'), 'user unsaved work\n')
    assert.equal(manager.getLease(lease.worktreeId).status, 'active')
  } finally {
    await manager.cleanupAll()
    fs.rmSync(managedRoot, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})

test('mergeWorktreeLease fails closed and aborts cleanly on git merge conflict', async () => {
  const repoDir = makeTempDir('mw-merge-conflict-')
  const managedRoot = makeTempDir('mw-merge-managed-conflict-')
  initGitRepo(repoDir)

  const manager = new WorktreeManager({ managedRoot })
  try {
    const lease = await manager.createLease({ repoRoot: repoDir, runId: 'run-m3', taskId: 'feat-c' })
    const wtPath = manager.resolveWorktreePath(lease.worktreeId)

    // Diverging commit on main branch
    fs.writeFileSync(path.join(repoDir, 'shared.txt'), 'main branch version\n', 'utf8')
    execFileSync('git', ['add', 'shared.txt'], { cwd: repoDir, stdio: 'pipe' })
    execFileSync('git', ['commit', '-m', 'main diverged'], { cwd: repoDir, stdio: 'pipe' })

    // Conflicting edit in worktree
    fs.writeFileSync(path.join(wtPath, 'shared.txt'), 'swarm conflicting version\n', 'utf8')

    const result = await mergeWorktreeLease({
      manager,
      worktreeId: lease.worktreeId,
      strategy: 'merge',
    })

    assert.equal(result.ok, false)
    assert.equal(result.errorCode, 'WORKTREE_MERGE_CONFLICT')
    assert.ok(Array.isArray(result.conflictFiles) && result.conflictFiles.includes('shared.txt'))

    // Main workspace must remain clean and uncorrupted (no leftover conflict markers)
    const mainContent = fs.readFileSync(path.join(repoDir, 'shared.txt'), 'utf8').replace(/\r\n/g, '\n')
    assert.equal(mainContent, 'main branch version\n')
    const statusOut = execFileSync('git', ['status', '--porcelain'], { cwd: repoDir, encoding: 'utf8' })
    assert.equal(statusOut.trim(), '')
  } finally {
    await manager.cleanupAll()
    fs.rmSync(managedRoot, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})

test('mergeWorktreeLease cleans SQUASH_MSG on squash conflict and rejects branch drift', async () => {
  const repoDir = makeTempDir('mw-merge-squash-adv-')
  const managedRoot = makeTempDir('mw-merge-managed-squash-adv-')
  initGitRepo(repoDir)

  const manager = new WorktreeManager({ managedRoot })
  try {
    const lease = await manager.createLease({ repoRoot: repoDir, runId: 'run-m4', taskId: 'feat-d' })
    const wtPath = manager.resolveWorktreePath(lease.worktreeId)

    // Diverge on main
    fs.writeFileSync(path.join(repoDir, 'shared.txt'), 'main v2\n', 'utf8')
    execFileSync('git', ['add', 'shared.txt'], { cwd: repoDir, stdio: 'pipe' })
    execFileSync('git', ['commit', '-m', 'main v2'], { cwd: repoDir, stdio: 'pipe' })

    // Conflict in worktree
    fs.writeFileSync(path.join(wtPath, 'shared.txt'), 'wt v2\n', 'utf8')

    const squashConflict = await mergeWorktreeLease({
      manager,
      worktreeId: lease.worktreeId,
      strategy: 'squash',
    })
    assert.equal(squashConflict.ok, false)
    assert.equal(squashConflict.errorCode, 'WORKTREE_MERGE_CONFLICT')
    assert.equal(fs.existsSync(path.join(repoDir, '.git', 'SQUASH_MSG')), false)
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: repoDir, encoding: 'utf8' }).trim(), '')

    // Switch main repo to a different branch -> must refuse merge with WORKTREE_MERGE_BRANCH_MISMATCH
    execFileSync('git', ['checkout', '-b', 'other-branch'], { cwd: repoDir, stdio: 'pipe' })
    const driftRes = await mergeWorktreeLease({
      manager,
      worktreeId: lease.worktreeId,
      strategy: 'squash',
    })
    assert.equal(driftRes.ok, false)
    assert.equal(driftRes.errorCode, 'WORKTREE_MERGE_BRANCH_MISMATCH')
  } finally {
    await manager.cleanupAll()
    fs.rmSync(managedRoot, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})
