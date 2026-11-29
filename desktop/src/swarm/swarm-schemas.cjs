const { z } = require('zod')
const { isValidSafeId } = require('../worktree/git-exec.cjs')

const COLLABORATION_MODES = ['direct', 'parallel', 'swarm']
const SWARM_RUN_STATUSES = [
  'planning',
  'awaiting_gate',
  'running',
  'verifying',
  'ready_to_merge',
  'completed',
  'interrupted',
  'cancelled',
  'failed',
]
const SWARM_TASK_STATUSES = [
  'pending',
  'ready',
  'running',
  'in_review',
  'changes_requested',
  'blocked',
  'done',
  'failed',
  'cancelled',
]
const MAILBOX_TYPES = ['handoff', 'blocker', 'review_finding', 'decision']

const SafeIdSchema = z.string().refine((val) => isValidSafeId(val), {
  message: 'Invalid identifier: must be 1-64 safe chars without "..", trailing ".", or ".lock"',
})

const AgentIdSchema = z.string().trim().min(1).max(64)

const UsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().default(0),
  outputTokens: z.number().int().nonnegative().default(0),
  estimated: z.boolean().default(false),
})

const VerificationFindingSchema = z.object({
  id: z.string().min(1).max(64),
  severity: z.enum(['critical', 'major', 'minor']),
  criterionRef: z.string().max(256).optional(),
  filePath: z.string().max(512).optional(),
  summary: z.string().min(1).max(1000),
  evidence: z.string().max(2000).default(''),
})

const VerificationReportSchema = z.object({
  verifierAgentId: AgentIdSchema,
  verdict: z.enum(['approved', 'changes_requested', 'blocked']),
  summary: z.string().max(2000),
  checkedCriteria: z.array(z.object({
    criterion: z.string().max(512),
    passed: z.boolean(),
    note: z.string().max(1000).optional(),
  })).default([]),
  findings: z.array(VerificationFindingSchema).default([]),
  createdAt: z.number().int().nonnegative(),
})

const SwarmTaskInputSchema = z.object({
  taskId: SafeIdSchema,
  title: z.string().trim().min(1).max(200),
  description: z.string().max(8000).default(''),
  acceptanceCriteria: z.array(z.string().max(500)).max(30).default([]),
  dependsOn: z.array(SafeIdSchema).max(30).default([]),
  assignedAgentId: AgentIdSchema,
  verifierAgentId: AgentIdSchema.nullable().default(null),
  sameModelIsolatedReview: z.boolean().optional(),
  writable: z.boolean().default(false),
})

const SwarmStartInputSchema = z.object({
  conversationId: z.string().trim().min(1).max(128),
  mode: z.enum(COLLABORATION_MODES).default('swarm'),
  goal: z.string().trim().min(1).max(8000),
  workspaceRoot: z.string().max(4096).optional(),
  roster: z.object({
    leadAgentId: AgentIdSchema,
    workerAgentIds: z.array(AgentIdSchema).min(1).max(16),
    verifierAgentId: AgentIdSchema,
  }),
  budget: z.object({
    maxTotalTokens: z.number().int().positive().optional(),
    maxRevisionRounds: z.number().int().min(0).max(5).default(2),
  }).optional(),
  tasks: z.array(SwarmTaskInputSchema).min(1).max(64),
})

// Renderer-facing IPC schema strictly omits workspaceRoot (resolved exclusively in Main)
const SwarmStartIpcInputSchema = SwarmStartInputSchema.omit({ workspaceRoot: true })

function toPublicSwarmRun(run) {
  if (!run) return null
  return {
    runId: run.runId,
    conversationId: run.conversationId,
    mode: run.mode,
    goal: run.goal,
    workspaceRootHash: run.workspaceRootHash,
    baseBranch: run.baseBranch,
    baseCommit: run.baseCommit,
    status: run.status,
    roster: {
      leadAgentId: run.roster.leadAgentId,
      workerAgentIds: [...run.roster.workerAgentIds],
      verifierAgentId: run.roster.verifierAgentId,
    },
    budget: { ...run.budget },
    tasks: run.tasks.map((t) => ({
      taskId: t.taskId,
      title: t.title,
      description: t.description,
      acceptanceCriteria: [...t.acceptanceCriteria],
      dependsOn: [...t.dependsOn],
      assignedAgentId: t.assignedAgentId,
      verifierAgentId: t.verifierAgentId,
      sameModelIsolatedReview: Boolean(t.sameModelIsolatedReview),
      writable: Boolean(t.writable),
      worktreeId: t.worktreeId || null,
      status: t.status,
      revisionCount: t.revisionCount || 0,
      summary: t.summary || '',
      verificationReport: t.verificationReport ? structuredClone(t.verificationReport) : null,
      usage: { ...(t.usage || { inputTokens: 0, outputTokens: 0, estimated: false }) },
      verifierUsage: { ...(t.verifierUsage || { inputTokens: 0, outputTokens: 0, estimated: false }) },
      startedAt: t.startedAt ?? null,
      finishedAt: t.finishedAt ?? null,
    })),
    mailbox: (run.mailbox || []).map((m) => ({
      messageId: m.messageId,
      runId: m.runId,
      fromTaskId: m.fromTaskId ?? null,
      toTaskId: m.toTaskId ?? null,
      fromAgentId: m.fromAgentId,
      type: m.type,
      summary: m.summary,
      artifactRefs: [...(m.artifactRefs || [])],
      createdAt: m.createdAt,
    })),
    activeGateId: run.activeGateId || null,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  }
}

module.exports = {
  AgentIdSchema,
  COLLABORATION_MODES,
  MAILBOX_TYPES,
  SWARM_RUN_STATUSES,
  SWARM_TASK_STATUSES,
  SafeIdSchema,
  SwarmStartInputSchema,
  SwarmStartIpcInputSchema,
  SwarmTaskInputSchema,
  UsageSchema,
  VerificationFindingSchema,
  VerificationReportSchema,
  toPublicSwarmRun,
}
