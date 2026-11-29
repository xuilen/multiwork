const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const {
  assertSafeId,
  execGit,
  inspectGitRepo,
  removeDirWithRetry,
  toShortSegment,
  worktreeError,
} = require('./git-exec.cjs')

function resolveParentRepoFromWorktreeDir(worktreeDir) {
  try {
    const gitPointerPath = path.join(worktreeDir, '.git')
    if (!fs.existsSync(gitPointerPath) || !fs.statSync(gitPointerPath).isFile()) return null
    const content = fs.readFileSync(gitPointerPath, 'utf8')
    const match = content.match(/^gitdir:\s*(.+)$/m)
    if (!match) return null
    const gitDir = path.resolve(worktreeDir, match[1].trim())
    const marker = `${path.sep}.git${path.sep}worktrees${path.sep}`
    const idx = gitDir.indexOf(marker)
    if (idx === -1) return null
    return gitDir.slice(0, idx)
  } catch {
    return null
  }
}

class WorktreeManager {
  constructor({ managedRoot }) {
    if (typeof managedRoot !== 'string' || !managedRoot.trim()) {
      throw worktreeError('WORKTREE_MANAGED_ROOT_REQUIRED', 'managedRoot directory is required')
    }
    this.managedRoot = path.resolve(managedRoot)
    this.worktreesDir = path.join(this.managedRoot, 'worktrees')
    this._leases = new Map()
    this._paths = new Map()
    this._repoRoots = new Map()
  }

  _ensureWorktreesDir() {
    fs.mkdirSync(this.worktreesDir, { recursive: true, mode: 0o700 })
  }

  async createLease({ repoRoot, runId, taskId }) {
    assertSafeId(runId, 'runId')
    assertSafeId(taskId, 'taskId')

    const repoInfo = await inspectGitRepo(repoRoot)
    if (!repoInfo.isGitRepo) {
      throw worktreeError('WORKTREE_NOT_GIT_REPO', 'Workspace directory is not an initialized Git repository')
    }

    this._ensureWorktreesDir()
    const suffix = crypto.randomBytes(4).toString('hex')
    const runShort = toShortSegment(runId, 16)
    const taskShort = toShortSegment(taskId, 16)
    const worktreeId = `wt-${runShort}-${taskShort}-${suffix}`
    assertSafeId(worktreeId, 'worktreeId')

    const branchName = `multiwork/swarm-${runShort}/${taskShort}-${suffix}`
    const targetPath = path.join(this.worktreesDir, worktreeId)

    const rel = path.relative(this.worktreesDir, targetPath)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw worktreeError('WORKTREE_PATH_ESCAPE', 'Resolved worktree path escapes managed root')
    }

    await execGit(
      ['worktree', 'add', '-b', branchName, targetPath, repoInfo.baseCommit],
      { cwd: repoInfo.repoTopLevel },
    )

    const lease = {
      worktreeId,
      runId,
      taskId,
      branchName,
      baseBranch: repoInfo.baseBranch,
      baseCommit: repoInfo.baseCommit,
      status: 'active',
      createdAt: Date.now(),
    }

    this._leases.set(worktreeId, lease)
    this._paths.set(worktreeId, targetPath)
    this._repoRoots.set(worktreeId, repoInfo.repoTopLevel)
    return this.toPublicLease(lease)
  }

  getLease(worktreeId) {
    const lease = this._leases.get(worktreeId)
    return lease ? this.toPublicLease(lease) : null
  }

  listLeases() {
    return Array.from(this._leases.values()).map((lease) => this.toPublicLease(lease))
  }

  resolveWorktreePath(worktreeId) {
    return this._paths.get(worktreeId) || null
  }

  resolveRepoRoot(worktreeId) {
    return this._repoRoots.get(worktreeId) || null
  }

  toPublicLease(lease) {
    if (!lease) return null
    return {
      worktreeId: lease.worktreeId,
      runId: lease.runId,
      taskId: lease.taskId,
      branchName: lease.branchName,
      baseBranch: lease.baseBranch,
      baseCommit: lease.baseCommit,
      status: lease.status,
      createdAt: lease.createdAt,
    }
  }

  async _teardownWorktree(worktreeId, nextStatus) {
    const lease = this._leases.get(worktreeId)
    if (!lease) {
      throw worktreeError('WORKTREE_NOT_FOUND', `Unknown worktreeId: ${worktreeId}`)
    }
    const targetPath = this._paths.get(worktreeId)
    const repoRoot = this._repoRoots.get(worktreeId)

    if (repoRoot && targetPath) {
      await execGit(['worktree', 'remove', '--force', targetPath], { cwd: repoRoot, allowFailure: true })
      await removeDirWithRetry(targetPath).catch(() => {})
      await execGit(['worktree', 'prune'], { cwd: repoRoot, allowFailure: true })
      await execGit(['branch', '-D', lease.branchName], { cwd: repoRoot, allowFailure: true })
    }

    lease.status = nextStatus
    return this.toPublicLease(lease)
  }

  async discardLease(worktreeId) {
    return this._teardownWorktree(worktreeId, 'discarded')
  }

  async markMerged(worktreeId) {
    return this._teardownWorktree(worktreeId, 'merged')
  }

  async cleanupOrphans({ activeWorktreeIds = [], repoRoots = [] } = {}) {
    const activeSet = new Set(activeWorktreeIds)
    const pruned = []
    const reposToPrune = new Set(repoRoots.filter((r) => typeof r === 'string' && r.trim()))

    for (const [worktreeId, lease] of this._leases.entries()) {
      if (lease.status === 'active' && !activeSet.has(worktreeId)) {
        await this._teardownWorktree(worktreeId, 'orphaned')
        pruned.push(worktreeId)
      }
    }

    if (fs.existsSync(this.worktreesDir)) {
      const entries = fs.readdirSync(this.worktreesDir, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        if (!activeSet.has(entry.name) && !this._leases.has(entry.name)) {
          const orphanDir = path.join(this.worktreesDir, entry.name)
          const parentRepo = resolveParentRepoFromWorktreeDir(orphanDir)
          if (parentRepo) reposToPrune.add(parentRepo)
          await removeDirWithRetry(orphanDir).catch(() => {})
          pruned.push(entry.name)
        }
      }
    }

    for (const repoRoot of reposToPrune) {
      await execGit(['worktree', 'prune'], { cwd: repoRoot, allowFailure: true })
    }

    return pruned
  }

  async cleanupAll() {
    for (const [worktreeId, lease] of this._leases.entries()) {
      if (lease.status === 'active') {
        await this._teardownWorktree(worktreeId, 'discarded').catch(() => {})
      }
    }
  }
}

module.exports = { WorktreeManager }
