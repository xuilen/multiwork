const { VerificationReportSchema } = require('./swarm-schemas.cjs')

function assertIndependentVerifier({
  assignedAgentId,
  verifierAgentId,
  sameModelIsolatedReview = false,
}) {
  const verifier = typeof verifierAgentId === 'string' ? verifierAgentId.trim() : ''
  const worker = typeof assignedAgentId === 'string' ? assignedAgentId.trim() : ''
  if (!verifier) return
  if (verifier === worker && sameModelIsolatedReview !== true) {
    throw Object.assign(
      new Error(`Verifier "${verifier}" must differ from implementer "${worker}" unless sameModelIsolatedReview is explicitly enabled`),
      { code: 'SWARM_VERIFIER_NOT_INDEPENDENT' },
    )
  }
}

function buildVerifierPrompt({ task, diffSummary = '', workerSummary = '' }) {
  const criteria = Array.isArray(task.acceptanceCriteria) && task.acceptanceCriteria.length > 0
    ? task.acceptanceCriteria.map((c, idx) => `${idx + 1}. ${c}`).join('\n')
    : '1. Verify implementation matches the task description without regressions.'

  return [
    'You are an INDEPENDENT ADVERSARIAL VERIFIER running in strict READ-ONLY mode.',
    'Do NOT modify any files. Your sole responsibility is to inspect the diff and evidence against the acceptance criteria and try to find defects, missing edge cases, or spec violations.',
    '',
    `Task ID: ${task.taskId}`,
    `Title: ${task.title}`,
    'Acceptance Criteria:',
    criteria,
    '',
    'Worker Summary:',
    workerSummary || '(none)',
    '',
    'Diff Snapshot:',
    diffSummary || '(no file diff)',
    '',
    'Respond ONLY with a valid JSON object matching:',
    '{"verdict":"approved"|"changes_requested"|"blocked","summary":"...","checkedCriteria":[{"criterion":"...","passed":true|false,"note":"..."}],"findings":[{"id":"F1","severity":"critical"|"major"|"minor","filePath":"...","summary":"...","evidence":"..."}]}',
  ].join('\n')
}

function extractJsonBlock(rawText) {
  const text = String(rawText || '').trim()
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced && fenced[1]) return fenced[1].trim()
  const firstBrace = text.indexOf('{')
  const lastBrace = text.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return text.slice(firstBrace, lastBrace + 1)
  }
  return ''
}

function parseVerificationReport(rawText, verifierAgentId) {
  const now = Date.now()
  const normalizedVerifier = String(verifierAgentId || '').trim() || 'verifier'
  try {
    const jsonCandidate = extractJsonBlock(rawText)
    if (!jsonCandidate) {
      throw new Error('No JSON object found in verifier response')
    }
    const parsed = JSON.parse(jsonCandidate)
    return VerificationReportSchema.parse({
      verifierAgentId: normalizedVerifier,
      verdict: parsed.verdict,
      summary: typeof parsed.summary === 'string' ? parsed.summary : '',
      checkedCriteria: Array.isArray(parsed.checkedCriteria) ? parsed.checkedCriteria : [],
      findings: Array.isArray(parsed.findings) ? parsed.findings : [],
      createdAt: now,
    })
  } catch (err) {
    return {
      verifierAgentId: normalizedVerifier,
      verdict: 'blocked',
      summary: `Malformed verification report (fail-closed): ${err.message}`,
      checkedCriteria: [],
      findings: [
        {
          id: 'VERIFIER_PARSE_ERROR',
          severity: 'critical',
          summary: 'Verifier did not return a valid structured JSON verdict',
          evidence: String(rawText || '').slice(0, 400),
        },
      ],
      createdAt: now,
    }
  }
}

module.exports = {
  assertIndependentVerifier,
  buildVerifierPrompt,
  parseVerificationReport,
}
