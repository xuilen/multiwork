const test = require('node:test')
const assert = require('node:assert/strict')

const {
  assertIndependentVerifier,
  buildVerifierPrompt,
  parseVerificationReport,
} = require('../../src/swarm/swarm-verifier.cjs')

test('assertIndependentVerifier rejects same agent unless sameModelIsolatedReview is explicitly true', () => {
  assert.throws(
    () => assertIndependentVerifier({
      assignedAgentId: 'codex',
      verifierAgentId: 'codex',
      sameModelIsolatedReview: false,
    }),
    (err) => err && err.code === 'SWARM_VERIFIER_NOT_INDEPENDENT',
  )

  assert.doesNotThrow(() => assertIndependentVerifier({
    assignedAgentId: 'codex',
    verifierAgentId: 'claude',
  }))

  assert.doesNotThrow(() => assertIndependentVerifier({
    assignedAgentId: 'codex',
    verifierAgentId: 'codex',
    sameModelIsolatedReview: true,
  }))
})

test('buildVerifierPrompt includes acceptance criteria and diff summary without granting write authority', () => {
  const prompt = buildVerifierPrompt({
    task: {
      taskId: 't1',
      title: 'Add safe merge',
      acceptanceCriteria: ['Refuses dirty workspace', 'Aborts merge on conflict'],
    },
    diffSummary: 'src/merge.cjs (+40/-2)',
    workerSummary: 'Implemented safe merge with tests.',
  })

  assert.ok(prompt.includes('READ-ONLY'))
  assert.ok(prompt.includes('Refuses dirty workspace'))
  assert.ok(prompt.includes('src/merge.cjs'))
})

test('parseVerificationReport parses valid JSON verdict and fails closed on malformed output', () => {
  const raw = '```json\n' + JSON.stringify({
    verdict: 'changes_requested',
    summary: 'Missing conflict abort test',
    checkedCriteria: [{ criterion: 'Aborts merge on conflict', passed: false, note: 'not tested' }],
    findings: [{ id: 'F1', severity: 'major', filePath: 'src/merge.cjs', summary: 'No abort', evidence: 'line 42' }],
  }) + '\n```'

  const report = parseVerificationReport(raw, 'claude')
  assert.equal(report.verifierAgentId, 'claude')
  assert.equal(report.verdict, 'changes_requested')
  assert.equal(report.findings.length, 1)

  const badReport = parseVerificationReport('looks good to me!', 'claude')
  assert.equal(badReport.verdict, 'blocked')
})
