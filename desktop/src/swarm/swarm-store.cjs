const fs = require('node:fs')
const path = require('node:path')
const { toPublicSwarmRun } = require('./swarm-schemas.cjs')

const NON_TERMINAL_RUN_STATUSES = new Set(['planning', 'running', 'verifying'])
const NON_TERMINAL_TASK_STATUSES = new Set(['running', 'in_review'])

class SwarmStore {
  constructor({ filePath }) {
    this.filePath = path.resolve(filePath)
    this._runs = new Map()
    this._load()
  }

  _load() {
    if (!fs.existsSync(this.filePath)) return
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(raw)
      if (!parsed || !Array.isArray(parsed.runs)) {
        throw new Error('Invalid swarm store structure')
      }
      for (const run of parsed.runs) {
        if (run && typeof run.runId === 'string') {
          this._runs.set(run.runId, run)
        }
      }
    } catch {
      // Preserve corrupt file as backup before resetting in-memory map
      try {
        const backupPath = `${this.filePath}.corrupt.${Date.now()}`
        fs.copyFileSync(this.filePath, backupPath)
      } catch {
        // Best-effort backup
      }
      this._runs.clear()
    }
  }

  _persist() {
    const dir = path.dirname(this.filePath)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const tmpPath = `${this.filePath}.tmp.${process.pid}.${Date.now()}`
    const payload = JSON.stringify({ version: 1, runs: Array.from(this._runs.values()) }, null, 2)
    try {
      fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 })
      try {
        fs.renameSync(tmpPath, this.filePath)
      } catch (err) {
        if (err && (err.code === 'EPERM' || err.code === 'EACCES')) {
          fs.copyFileSync(tmpPath, this.filePath)
          fs.unlinkSync(tmpPath)
        } else {
          throw err
        }
      }
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
      } catch {
        // Ignore cleanup failure
      }
      throw err
    }
  }

  saveRun(run) {
    const copy = toPublicSwarmRun(run)
    copy.updatedAt = Date.now()
    this._runs.set(copy.runId, copy)
    this._persist()
    return copy
  }

  getRun(runId) {
    const run = this._runs.get(runId)
    return run ? toPublicSwarmRun(run) : null
  }

  listByConversation(conversationId) {
    return Array.from(this._runs.values())
      .filter((r) => r.conversationId === conversationId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => toPublicSwarmRun(r))
  }

  deleteByConversation(conversationId) {
    let changed = false
    for (const [runId, run] of this._runs.entries()) {
      if (run.conversationId === conversationId) {
        this._runs.delete(runId)
        changed = true
      }
    }
    if (changed) this._persist()
  }

  reconcileInterruptedOnStartup() {
    const recoveredIds = []
    let changed = false
    for (const run of this._runs.values()) {
      if (NON_TERMINAL_RUN_STATUSES.has(run.status)) {
        run.status = 'interrupted'
        run.updatedAt = Date.now()
        for (const task of run.tasks || []) {
          if (NON_TERMINAL_TASK_STATUSES.has(task.status)) {
            task.status = 'blocked'
          }
        }
        recoveredIds.push(run.runId)
        changed = true
      }
    }
    if (changed) this._persist()
    return recoveredIds
  }
}

module.exports = { SwarmStore }
