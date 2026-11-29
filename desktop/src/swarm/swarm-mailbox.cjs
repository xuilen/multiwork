const crypto = require('node:crypto')
const { MAILBOX_TYPES } = require('./swarm-schemas.cjs')

const MAX_MAILBOX_SUMMARY_CHARS = 4000

function mailboxError(message) {
  return Object.assign(new Error(message), { code: 'SWARM_MAILBOX_INVALID' })
}

function createMailboxMessage({
  runId,
  fromTaskId = null,
  toTaskId = null,
  fromAgentId,
  type,
  summary,
  artifactRefs = [],
}) {
  if (!MAILBOX_TYPES.includes(type)) {
    throw mailboxError(`Unsupported mailbox message type: ${type}`)
  }
  if (typeof runId !== 'string' || !runId.trim()) {
    throw mailboxError('runId is required')
  }
  if (typeof fromAgentId !== 'string' || !fromAgentId.trim()) {
    throw mailboxError('fromAgentId is required')
  }
  const text = String(summary || '')
  const boundedSummary = text.length > MAX_MAILBOX_SUMMARY_CHARS
    ? text.slice(0, MAX_MAILBOX_SUMMARY_CHARS)
    : text

  return {
    messageId: `mb-${crypto.randomBytes(6).toString('hex')}`,
    runId,
    fromTaskId: fromTaskId || null,
    toTaskId: toTaskId || null,
    fromAgentId,
    type,
    summary: boundedSummary,
    artifactRefs: Array.isArray(artifactRefs)
      ? artifactRefs.filter((ref) => typeof ref === 'string' && ref.trim()).slice(0, 32)
      : [],
    createdAt: Date.now(),
  }
}

function filterMailboxForTask(mailbox, taskId) {
  if (!Array.isArray(mailbox)) return []
  return mailbox.filter((msg) => msg.toTaskId === null || msg.toTaskId === taskId)
}

module.exports = {
  MAX_MAILBOX_SUMMARY_CHARS,
  createMailboxMessage,
  filterMailboxForTask,
}
