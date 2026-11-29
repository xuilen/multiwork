const fs = require('node:fs')
const path = require('node:path')
const { assertGitSha, execGit, normalizePosixPath } = require('./git-exec.cjs')

const DEFAULT_MAX_FILE_PATCH_BYTES = 200 * 1024
const DEFAULT_MAX_TOTAL_DIFF_BYTES = 2 * 1024 * 1024
const BINARY_SAMPLE_BYTES = 8192

function truncateUtf8(text, maxBytes) {
  const buf = Buffer.from(text, 'utf8')
  if (buf.byteLength <= maxBytes) {
    return { text, truncated: false, bytes: buf.byteLength }
  }
  let end = Math.max(0, maxBytes)
  // Step back over UTF-8 continuation bytes (10xxxxxx)
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1
  }
  // If we landed on a multi-byte lead byte whose sequence doesn't fit in maxBytes, exclude it too
  if (end > 0 && end === maxBytes) {
    // Check if the previous byte sequence is incomplete
    let lead = end - 1
    while (lead > 0 && (buf[lead] & 0xc0) === 0x80) lead -= 1
    const first = buf[lead]
    const expectedLen = (first & 0x80) === 0 ? 1
      : (first & 0xe0) === 0xc0 ? 2
      : (first & 0xf0) === 0xe0 ? 3
      : (first & 0xf8) === 0xf0 ? 4 : 1
    if (lead + expectedLen > maxBytes) {
      end = lead
    }
  }
  const sliced = buf.subarray(0, end).toString('utf8')
  return { text: sliced, truncated: true, bytes: Buffer.byteLength(sliced, 'utf8') }
}

function isBufferBinary(buffer) {
  const len = Math.min(buffer.length, BINARY_SAMPLE_BYTES)
  for (let i = 0; i < len; i += 1) {
    if (buffer[i] === 0) return true
  }
  return false
}

function readBoundedFile(fullPath, maxBytes) {
  const stat = fs.lstatSync(fullPath)
  if (!stat.isFile() || stat.isSymbolicLink()) return null
  const toRead = Math.min(stat.size, maxBytes)
  const buf = Buffer.allocUnsafe(toRead)
  const fd = fs.openSync(fullPath, 'r')
  try {
    let offset = 0
    while (offset < toRead) {
      const read = fs.readSync(fd, buf, offset, toRead - offset, offset)
      if (read <= 0) break
      offset += read
    }
    return { buffer: buf.subarray(0, offset), exceededReadCap: stat.size > maxBytes }
  } finally {
    fs.closeSync(fd)
  }
}

function mapGitStatusCode(code) {
  const ch = String(code || '').charAt(0).toUpperCase()
  if (ch === 'A') return 'added'
  if (ch === 'D') return 'deleted'
  if (ch === 'R') return 'renamed'
  return 'modified'
}

function parseNameStatusZ(stdout) {
  const tokens = stdout.split('\0')
  const entries = []
  let i = 0
  while (i < tokens.length) {
    const statusToken = tokens[i]
    if (!statusToken) {
      i += 1
      continue
    }
    const code = statusToken.charAt(0).toUpperCase()
    if (code === 'R' || code === 'C') {
      const oldPath = tokens[i + 1]
      const newPath = tokens[i + 2]
      if (oldPath && newPath) {
        entries.push({
          status: mapGitStatusCode(code),
          oldPath: normalizePosixPath(oldPath),
          relativePath: normalizePosixPath(newPath),
        })
      }
      i += 3
    } else {
      const filePath = tokens[i + 1]
      if (filePath) {
        entries.push({
          status: mapGitStatusCode(code),
          oldPath: null,
          relativePath: normalizePosixPath(filePath),
        })
      }
      i += 2
    }
  }
  return entries
}

function parseNumstatZ(stdout) {
  const tokens = stdout.split('\0')
  const map = new Map()
  let i = 0
  while (i < tokens.length) {
    const token = tokens[i]
    if (!token) {
      i += 1
      continue
    }
    const parts = token.split('\t')
    if (parts.length < 3) {
      i += 1
      continue
    }
    const binary = parts[0] === '-' && parts[1] === '-'
    const additions = binary ? 0 : Number.parseInt(parts[0], 10) || 0
    const deletions = binary ? 0 : Number.parseInt(parts[1], 10) || 0
    if (parts[2] === '') {
      // Rename/copy format in --numstat -z: "add\tdel\t\0oldPath\0newPath\0"
      const newPath = tokens[i + 2]
      if (newPath) {
        map.set(normalizePosixPath(newPath), { binary, additions, deletions })
      }
      i += 3
    } else {
      map.set(normalizePosixPath(parts[2]), { binary, additions, deletions })
      i += 1
    }
  }
  return map
}

function buildUntrackedPatch(relativePath, content) {
  if (!content) return { additions: 0, patch: '' }
  const lines = content.split(/\r?\n/)
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  if (lines.length === 0) return { additions: 0, patch: '' }
  const body = lines.map((line) => `+${line}`).join('\n')
  return {
    additions: lines.length,
    patch: `--- /dev/null\n+++ b/${relativePath}\n@@ -0,0 +1,${lines.length} @@\n${body}\n`,
  }
}

async function extractWorktreeDiff({
  worktreeId,
  worktreePath,
  branchName,
  baseCommit,
  maxFilePatchBytes = DEFAULT_MAX_FILE_PATCH_BYTES,
  maxTotalDiffBytes = DEFAULT_MAX_TOTAL_DIFF_BYTES,
}) {
  assertGitSha(baseCommit, 'baseCommit')

  const headRes = await execGit(['rev-parse', 'HEAD'], { cwd: worktreePath, allowFailure: true })
  const headCommit = headRes.ok ? headRes.stdout.trim() : null

  const statusRes = await execGit(['status', '--porcelain'], { cwd: worktreePath, allowFailure: true })
  const hasUncommittedChanges = statusRes.ok && statusRes.stdout.trim().length > 0

  const nameStatusRes = await execGit(
    ['-c', 'core.quotePath=false', 'diff', '--name-status', '-M', '-z', baseCommit],
    { cwd: worktreePath },
  )
  const numstatRes = await execGit(
    ['-c', 'core.quotePath=false', 'diff', '--numstat', '-M', '-z', baseCommit],
    { cwd: worktreePath },
  )

  const parsedEntries = parseNameStatusZ(nameStatusRes.stdout)
  const numstatMap = parseNumstatZ(numstatRes.stdout)

  const files = []
  let totalAdditions = 0
  let totalDeletions = 0
  let remainingTotalBytes = maxTotalDiffBytes

  for (const entry of parsedEntries) {
    const { relativePath, oldPath, status } = entry
    const stats = numstatMap.get(relativePath) || { binary: false, additions: 0, deletions: 0 }

    let patch = ''
    let truncated = false
    if (!stats.binary && remainingTotalBytes > 0) {
      const pathArgs = oldPath ? [oldPath, relativePath] : [relativePath]
      const diffRes = await execGit(
        ['-c', 'core.quotePath=false', 'diff', '-M', baseCommit, '--', ...pathArgs],
        { cwd: worktreePath, allowFailure: true },
      )
      if (!diffRes.ok) {
        truncated = true
      } else {
        const cap = Math.min(maxFilePatchBytes, remainingTotalBytes)
        const bounded = truncateUtf8(diffRes.stdout, cap)
        patch = bounded.text
        truncated = bounded.truncated
        remainingTotalBytes = Math.max(0, remainingTotalBytes - bounded.bytes)
      }
    } else if (!stats.binary && remainingTotalBytes <= 0) {
      truncated = true
    }

    totalAdditions += stats.additions
    totalDeletions += stats.deletions
    files.push({
      relativePath,
      status,
      additions: stats.additions,
      deletions: stats.deletions,
      binary: stats.binary,
      truncated,
      patch,
    })
  }

  // Include untracked files (strictly rejecting symlinks & bounding memory)
  const untrackedRes = await execGit(
    ['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard', '-z'],
    { cwd: worktreePath, allowFailure: true },
  )
  const untrackedPaths = untrackedRes.stdout.split('\0').filter(Boolean)
  for (const rawRel of untrackedPaths) {
    const relativePath = normalizePosixPath(rawRel)
    const fullPath = path.join(worktreePath, rawRel)
    let readResult = null
    try {
      const readLimit = Math.max(BINARY_SAMPLE_BYTES, maxFilePatchBytes + 4096)
      readResult = readBoundedFile(fullPath, readLimit)
    } catch {
      continue
    }
    if (!readResult) continue

    const binary = isBufferBinary(readResult.buffer)
    let additions = 0
    let patch = ''
    let truncated = readResult.exceededReadCap

    if (!binary) {
      const synthesized = buildUntrackedPatch(relativePath, readResult.buffer.toString('utf8'))
      additions = synthesized.additions
      if (remainingTotalBytes > 0) {
        const cap = Math.min(maxFilePatchBytes, remainingTotalBytes)
        const bounded = truncateUtf8(synthesized.patch, cap)
        patch = bounded.text
        truncated = truncated || bounded.truncated
        remainingTotalBytes = Math.max(0, remainingTotalBytes - bounded.bytes)
      } else {
        truncated = true
      }
    }

    totalAdditions += additions
    files.push({
      relativePath,
      status: 'added',
      additions,
      deletions: 0,
      binary,
      truncated,
      patch,
    })
  }

  return {
    worktreeId,
    branchName,
    baseCommit,
    headCommit,
    hasUncommittedChanges,
    files,
    totalAdditions,
    totalDeletions,
  }
}

module.exports = {
  DEFAULT_MAX_FILE_PATCH_BYTES,
  DEFAULT_MAX_TOTAL_DIFF_BYTES,
  extractWorktreeDiff,
  truncateUtf8,
}
