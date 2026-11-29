const { execFile } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const SAFE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
const GIT_SHA_PATTERN = /^[0-9a-fA-F]{7,40}$/
const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_MAX_BUFFER = 8 * 1024 * 1024

function worktreeError(code, message, extra = {}) {
  return Object.assign(new Error(message || code), { code, ...extra })
}

function isValidSafeId(value) {
  if (typeof value !== 'string') return false
  if (!SAFE_ID_PATTERN.test(value)) return false
  if (value.includes('..') || value.startsWith('-')) return false
  if (value.endsWith('.') || value.endsWith('.lock')) return false
  return true
}

function assertSafeId(value, label = 'id') {
  if (!isValidSafeId(value)) {
    throw worktreeError('WORKTREE_INVALID_ID', `Invalid ${label}: must match ${SAFE_ID_PATTERN}`)
  }
  return value
}

function assertGitSha(value, label = 'commit') {
  if (typeof value !== 'string' || !GIT_SHA_PATTERN.test(value)) {
    throw worktreeError('WORKTREE_INVALID_ID', `Invalid ${label}: must be a 7-40 hex SHA`)
  }
  return value
}

function toShortSegment(value, maxLen = 16) {
  const clipped = String(value || '')
    .slice(0, maxLen)
    .replace(/[.-]+$/g, '')
  return clipped || 'id'
}

function normalizePosixPath(filePath) {
  return String(filePath || '').replace(/\\/g, '/').replace(/^\/+/, '')
}

function execGit(args, { cwd, timeoutMs = DEFAULT_TIMEOUT_MS, maxBuffer = DEFAULT_MAX_BUFFER, allowFailure = false } = {}) {
  if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) {
    return Promise.reject(worktreeError('WORKTREE_GIT_ARGS_INVALID', 'Git arguments must be an array of strings'))
  }
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        shell: false,
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          LC_ALL: 'C',
        },
      },
      (error, stdout, stderr) => {
        const result = {
          exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          ok: !error,
        }
        if (error && !allowFailure) {
          reject(worktreeError('WORKTREE_GIT_FAILED', (stderr || error.message || 'git command failed').trim(), {
            exitCode: result.exitCode,
            stdout: result.stdout,
            stderr: result.stderr,
          }))
          return
        }
        resolve(result)
      },
    )
  })
}

async function inspectGitRepo(repoRoot) {
  if (typeof repoRoot !== 'string' || !repoRoot.trim() || !fs.existsSync(repoRoot)) {
    return { isGitRepo: false, repoTopLevel: '', baseBranch: '', baseCommit: '' }
  }
  const topRes = await execGit(['rev-parse', '--show-toplevel'], { cwd: repoRoot, allowFailure: true })
  if (!topRes.ok || !topRes.stdout.trim()) {
    return { isGitRepo: false, repoTopLevel: '', baseBranch: '', baseCommit: '' }
  }
  const repoTopLevel = path.resolve(topRes.stdout.trim())
  const commitRes = await execGit(['rev-parse', 'HEAD'], { cwd: repoTopLevel, allowFailure: true })
  if (!commitRes.ok || !commitRes.stdout.trim()) {
    return { isGitRepo: false, repoTopLevel, baseBranch: '', baseCommit: '' }
  }
  const branchRes = await execGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoTopLevel, allowFailure: true })
  const baseBranch = branchRes.ok ? branchRes.stdout.trim() : 'HEAD'
  return {
    isGitRepo: true,
    repoTopLevel,
    baseBranch,
    baseCommit: commitRes.stdout.trim(),
  }
}

async function removeDirWithRetry(targetPath, { retries = 4, delayMs = 80 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      if (fs.existsSync(targetPath)) {
        fs.rmSync(targetPath, { recursive: true, force: true })
      }
      return
    } catch (err) {
      if (attempt === retries) throw err
      await new Promise((r) => setTimeout(r, delayMs * (attempt + 1)))
    }
  }
}

module.exports = {
  GIT_SHA_PATTERN,
  SAFE_ID_PATTERN,
  assertGitSha,
  assertSafeId,
  execGit,
  inspectGitRepo,
  isValidSafeId,
  normalizePosixPath,
  removeDirWithRetry,
  toShortSegment,
  worktreeError,
}
