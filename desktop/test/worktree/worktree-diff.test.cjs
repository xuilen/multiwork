const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const { WorktreeManager } = require('../../src/worktree/worktree-manager.cjs')
const { extractWorktreeDiff } = require('../../src/worktree/worktree-diff.cjs')

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function initGitRepo(dir) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['config', 'user.email', 'test@multiwork.local'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['config', 'user.name', 'Multiwork Test'], { cwd: dir, stdio: 'pipe' })
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'const x = 1\nmodule.exports = { x }\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'obsolete.txt'), 'old content\n', 'utf8')
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'pipe' })
  execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: dir, stdio: 'pipe' })
}

test('extractWorktreeDiff reports added, modified, deleted, binary files with forward-slash relative paths', async () => {
  const repoDir = makeTempDir('mw-diff-repo-')
  const managedRoot = makeTempDir('mw-diff-managed-')
  initGitRepo(repoDir)

  const manager = new WorktreeManager({ managedRoot })
  try {
    const lease = await manager.createLease({ repoRoot: repoDir, runId: 'run-diff', taskId: 'task-1' })
    const wtPath = manager.resolveWorktreePath(lease.worktreeId)

    // Modify existing file
    fs.writeFileSync(path.join(wtPath, 'src', 'app.js'), 'const x = 2\nconst y = 3\nmodule.exports = { x, y }\n', 'utf8')
    // Delete existing file
    fs.unlinkSync(path.join(wtPath, 'obsolete.txt'))
    // Add new untracked nested file
    fs.mkdirSync(path.join(wtPath, 'src', 'nested'), { recursive: true })
    fs.writeFileSync(path.join(wtPath, 'src', 'nested', 'feature.js'), 'exports.ok = true\n', 'utf8')
    // Add binary file
    fs.writeFileSync(path.join(wtPath, 'asset.bin'), Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe]))

    const snapshot = await extractWorktreeDiff({
      worktreeId: lease.worktreeId,
      worktreePath: wtPath,
      branchName: lease.branchName,
      baseCommit: lease.baseCommit,
    })

    assert.equal(snapshot.worktreeId, lease.worktreeId)
    assert.equal(snapshot.branchName, lease.branchName)
    assert.equal(snapshot.hasUncommittedChanges, true)
    assert.ok(snapshot.totalAdditions >= 3)
    assert.ok(snapshot.totalDeletions >= 2)

    const byPath = new Map(snapshot.files.map((f) => [f.relativePath, f]))
    assert.ok(byPath.has('src/app.js'))
    assert.equal(byPath.get('src/app.js').status, 'modified')
    assert.ok(byPath.get('src/app.js').patch.includes('+const y = 3'))

    assert.ok(byPath.has('obsolete.txt'))
    assert.equal(byPath.get('obsolete.txt').status, 'deleted')

    assert.ok(byPath.has('src/nested/feature.js'))
    assert.equal(byPath.get('src/nested/feature.js').status, 'added')
    assert.ok(byPath.get('src/nested/feature.js').patch.includes('exports.ok = true'))

    assert.ok(byPath.has('asset.bin'))
    assert.equal(byPath.get('asset.bin').binary, true)
    assert.equal(byPath.get('asset.bin').patch, '')

    // Ensure no Windows backslashes leak into relativePath
    for (const file of snapshot.files) {
      assert.equal(file.relativePath.includes('\\'), false)
    }
  } finally {
    await manager.cleanupAll()
    fs.rmSync(managedRoot, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})

test('extractWorktreeDiff truncates oversized file patches cleanly', async () => {
  const repoDir = makeTempDir('mw-diff-trunc-')
  const managedRoot = makeTempDir('mw-diff-managed-trunc-')
  initGitRepo(repoDir)

  const manager = new WorktreeManager({ managedRoot })
  try {
    const lease = await manager.createLease({ repoRoot: repoDir, runId: 'run-trunc', taskId: 'task-big' })
    const wtPath = manager.resolveWorktreePath(lease.worktreeId)

    const bigContent = 'line-of-data-0123456789\n'.repeat(200)
    fs.writeFileSync(path.join(wtPath, 'big.txt'), bigContent, 'utf8')

    const snapshot = await extractWorktreeDiff({
      worktreeId: lease.worktreeId,
      worktreePath: wtPath,
      branchName: lease.branchName,
      baseCommit: lease.baseCommit,
      maxFilePatchBytes: 512,
    })

    const bigEntry = snapshot.files.find((f) => f.relativePath === 'big.txt')
    assert.ok(bigEntry)
    assert.equal(bigEntry.truncated, true)
    assert.ok(Buffer.byteLength(bigEntry.patch, 'utf8') <= 600)
  } finally {
    await manager.cleanupAll()
    fs.rmSync(managedRoot, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})

test('extractWorktreeDiff handles renamed files, Chinese filenames, multi-byte UTF-8 truncation, and rejects option-injection baseCommit', async () => {
  const repoDir = makeTempDir('mw-diff-adv-')
  const managedRoot = makeTempDir('mw-diff-managed-adv-')
  initGitRepo(repoDir)

  const manager = new WorktreeManager({ managedRoot })
  try {
    const lease = await manager.createLease({ repoRoot: repoDir, runId: 'run-adv', taskId: 'task-adv' })
    const wtPath = manager.resolveWorktreePath(lease.worktreeId)

    // Reject option-injection baseCommit
    await assert.rejects(
      () => extractWorktreeDiff({
        worktreeId: lease.worktreeId,
        worktreePath: wtPath,
        branchName: lease.branchName,
        baseCommit: '--output=pwned',
      }),
      (err) => err && err.code === 'WORKTREE_INVALID_ID',
    )

    // Rename tracked file with minor edit (>50% similarity so Git detects rename)
    fs.writeFileSync(
      path.join(wtPath, 'src', 'app.js'),
      'const a = 1\nconst b = 2\nconst c = 3\nconst d = 4\nconst e = 5\nmodule.exports = { a, b, c, d, e }\n',
      'utf8',
    )
    execFileSync('git', ['add', 'src/app.js'], { cwd: wtPath, stdio: 'pipe' })
    execFileSync('git', ['commit', '-m', 'seed multi-line app.js'], { cwd: wtPath, stdio: 'pipe' })
    const renameBaseCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: wtPath, encoding: 'utf8' }).trim()

    execFileSync('git', ['mv', 'src/app.js', 'src/app-renamed.js'], { cwd: wtPath, stdio: 'pipe' })
    fs.writeFileSync(
      path.join(wtPath, 'src', 'app-renamed.js'),
      'const a = 1\nconst b = 2\nconst c = 3\nconst d = 4\nconst e = 5\nconst renamed = true\nmodule.exports = { a, b, c, d, e }\n',
      'utf8',
    )
    execFileSync('git', ['add', 'src/app-renamed.js'], { cwd: wtPath, stdio: 'pipe' })
    execFileSync('git', ['commit', '-m', 'rename app.js'], { cwd: wtPath, stdio: 'pipe' })

    // Chinese filename + 3-byte UTF-8 truncation test
    fs.writeFileSync(path.join(wtPath, '中文说明.md'), '多智能体协作规范测试内容\n'.repeat(40), 'utf8')

    const snapshot = await extractWorktreeDiff({
      worktreeId: lease.worktreeId,
      worktreePath: wtPath,
      branchName: lease.branchName,
      baseCommit: renameBaseCommit,
      maxFilePatchBytes: 200,
    })

    const renamedEntry = snapshot.files.find((f) => f.relativePath === 'src/app-renamed.js')
    assert.ok(renamedEntry)
    assert.equal(renamedEntry.status, 'renamed')
    assert.ok(renamedEntry.additions >= 1)

    const zhEntry = snapshot.files.find((f) => f.relativePath === '中文说明.md')
    assert.ok(zhEntry)
    assert.equal(zhEntry.truncated, true)
    assert.equal(zhEntry.patch.includes('\uFFFD'), false)
    assert.ok(Buffer.byteLength(zhEntry.patch, 'utf8') <= 200)
  } finally {
    await manager.cleanupAll()
    fs.rmSync(managedRoot, { recursive: true, force: true })
    fs.rmSync(repoDir, { recursive: true, force: true })
  }
})
