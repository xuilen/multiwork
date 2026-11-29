const fs = require('node:fs')
const path = require('node:path')
const { execGit, normalizePosixPath, worktreeError } = require('./git-exec.cjs')

async function commitWithFallbackIdentity(cwd, message) {
  const res = await execGit(['commit', '-m', message], { cwd, allowFailure: true })
  if (res.ok) return res
  const missingIdentity = /user\.name|user\.email|tell me who you are/i.test(`${res.stderr}\n${res.stdout}`)
  if (!missingIdentity) return res
  return execGit(
    ['-c', 'user.name=multiwork', '-c', 'user.email=multiwork@local', 'commit', '-m', message],
    { cwd, allowFailure: true },
  )
}

async function ensureWorktreeCommitted({ worktreePath, taskId }) {
  const statusRes = await execGit(['status', '--porcelain'], { cwd: worktreePath, allowFailure: true })
  if (!statusRes.ok) return { ok: false, errorCode: 'WORKTREE_COMMIT_FAILED' }
  if (!statusRes.stdout.trim()) return { ok: true, committed: false }

  const addRes = await execGit(['add', '-A'], { cwd: worktreePath, allowFailure: true })
  if (!addRes.ok) return { ok: false, errorCode: 'WORKTREE_COMMIT_FAILED' }

  const commitRes = await commitWithFallbackIdentity(worktreePath, `chore(swarm): snapshot ${taskId}`)
  if (!commitRes.ok) return { ok: false, errorCode: 'WORKTREE_COMMIT_FAILED' }
  return { ok: true, committed: true }
}

async function listConflictFiles(repoRoot) {
  const res = await execGit(
    ['-c', 'core.quotePath=false', 'diff', '--name-only', '--diff-filter=U', '-z'],
    { cwd: repoRoot, allowFailure: true },
  )
  return res.stdout
    .split('\0')
    .map((entry) => normalizePosixPath(entry.trim()))
    .filter(Boolean)
}

async function abortMergeCleanly(repoRoot) {
  const abortRes = await execGit(['merge', '--abort'], { cwd: repoRoot, allowFailure: true })
  if (!abortRes.ok) {
    await execGit(['reset', '--merge'], { cwd: repoRoot, allowFailure: true })
  }
  // Remove leftover SQUASH_MSG left by aborted `git merge --squash`
  const squashPathRes = await execGit(['rev-parse', '--git-path', 'SQUASH_MSG'], {
    cwd: repoRoot,
    allowFailure: true,
  })
  if (squashPathRes.ok && squashPathRes.stdout.trim()) {
    const fullSquashPath = path.resolve(repoRoot, squashPathRes.stdout.trim())
    try {
      if (fs.existsSync(fullSquashPath)) fs.unlinkSync(fullSquashPath)
    } catch {
      // Best-effort cleanup
    }
  }
}

async function mergeWorktreeLease({
  manager,
  worktreeId,
  strategy = 'squash',
  commitMessage = '',
}) {
  if (strategy !== 'squash' && strategy !== 'merge') {
    throw worktreeError('WORKTREE_MERGE_STRATEGY_INVALID', `Unsupported merge strategy: ${strategy}`)
  }

  const lease = manager.getLease(worktreeId)
  if (!lease || lease.status !== 'active') {
    return { ok: false, errorCode: 'WORKTREE_NOT_ACTIVE' }
  }

  const repoRoot = manager.resolveRepoRoot(worktreeId)
  const worktreePath = manager.resolveWorktreePath(worktreeId)
  if (!repoRoot || !worktreePath) {
    return { ok: false, errorCode: 'WORKTREE_NOT_FOUND' }
  }

  // Fail-closed if target branch has drifted or main repo is in detached HEAD
  const branchRes = await execGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoRoot, allowFailure: true })
  const currentBranch = branchRes.ok ? branchRes.stdout.trim() : ''
  if (!currentBranch || currentBranch !== lease.baseBranch || (currentBranch === 'HEAD' && lease.baseBranch !== 'HEAD')) {
    return {
      ok: false,
      errorCode: 'WORKTREE_MERGE_BRANCH_MISMATCH',
    }
  }

  // Fail-closed if main workspace has uncommitted changes
  const mainStatus = await execGit(['status', '--porcelain'], { cwd: repoRoot })
  if (mainStatus.stdout.trim().length > 0) {
    return {
      ok: false,
      errorCode: 'WORKTREE_MERGE_DIRTY_WORKSPACE',
    }
  }

  // Ensure worktree changes are committed on its isolated branch before merging
  const snapshotRes = await ensureWorktreeCommitted({ worktreePath, taskId: lease.taskId })
  if (!snapshotRes.ok) {
    return { ok: false, errorCode: snapshotRes.errorCode }
  }

  const message = String(commitMessage || '').trim() || `feat(swarm): merge ${lease.taskId}`
  let mergeRes

  if (strategy === 'squash') {
    mergeRes = await execGit(['merge', '--squash', lease.branchName], {
      cwd: repoRoot,
      allowFailure: true,
    })
  } else {
    mergeRes = await execGit(['merge', '--no-ff', '-m', message, lease.branchName], {
      cwd: repoRoot,
      allowFailure: true,
    })
  }

  if (!mergeRes.ok) {
    const conflictFiles = await listConflictFiles(repoRoot)
    await abortMergeCleanly(repoRoot)
    return {
      ok: false,
      errorCode: conflictFiles.length > 0 ? 'WORKTREE_MERGE_CONFLICT' : 'WORKTREE_MERGE_FAILED',
      conflictFiles,
    }
  }

  if (strategy === 'squash') {
    const stagedCheck = await execGit(['diff', '--cached', '--quiet'], {
      cwd: repoRoot,
      allowFailure: true,
    })
    if (stagedCheck.exitCode !== 0) {
      const commitRes = await commitWithFallbackIdentity(repoRoot, message)
      if (!commitRes.ok) {
        await abortMergeCleanly(repoRoot)
        return { ok: false, errorCode: 'WORKTREE_MERGE_COMMIT_FAILED' }
      }
    }
  }

  const headRes = await execGit(['rev-parse', 'HEAD'], { cwd: repoRoot })
  const mergedCommit = headRes.stdout.trim()

  await manager.markMerged(worktreeId)
  return {
    ok: true,
    mergedCommit,
  }
}

module.exports = { mergeWorktreeLease }
