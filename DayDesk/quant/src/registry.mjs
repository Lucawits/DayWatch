// Strategy registry: champion/challenger lifecycle with explicit human approval.
//   experimental -> (research verdict CANDIDATE + lockbox confirmed) -> shadow
//   shadow -> (≥ minShadowSessions forward paper sessions with positive net expectancy) -> eligible
//   eligible -> approved ONLY via `daywatch approve <id> --by <name> --note <text>`
// No code path promotes automatically. The paper "champion" book trades approved strategies only;
// everything else runs in shadow books that cannot affect the champion's ledger.
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { writeJsonAtomic } from './journal.mjs'
import { STRATEGIES } from './strategies/index.mjs'

export const MIN_SHADOW_SESSIONS = 20

export async function loadRegistry(path) {
  try { return JSON.parse(await readFile(path, 'utf8')) } catch (e) { if (e.code === 'ENOENT') return { schema: 1, strategies: {}, history: [] }; throw e }
}
export const configHash = (id) => createHash('sha256').update(JSON.stringify({ id, params: STRATEGIES[id].params })).digest('hex')

export function statusOf(reg, id) { return reg.strategies[id]?.status ?? 'experimental' }

// Research evidence may move a strategy to 'shadow' (paper-only observation), never further.
export function recordResearch(reg, report) {
  for (const [id, s] of Object.entries(report.strategies)) {
    if (s.benchmark) continue
    const entry = reg.strategies[id] ??= { status: 'experimental' }
    entry.lastResearch = { at: report.generatedAt, verdict: s.verdict.status, oosTrades: s.oos.trades, meanNetBps: s.oos.meanNetBps, data: report.dataset.source }
    const confirmed = report.holdout?.perStrategy?.[id]?.confirmed === true
    if (s.verdict.status === 'CANDIDATE' && confirmed && entry.status === 'experimental' && report.dataset.source !== 'synthetic') {
      entry.status = 'shadow'; entry.configHash = configHash(id)
      reg.history.push({ at: report.generatedAt, id, change: 'experimental->shadow', reason: 'research CANDIDATE + lockbox confirmed' })
    }
    if (entry.status === 'approved' && s.verdict.status === 'NO EDGE') {
      entry.status = 'shadow'
      reg.history.push({ at: report.generatedAt, id, change: 'approved->shadow', reason: 'demoted automatically: new research shows no edge' })
    }
  }
  return reg
}

export function recordShadowSession(reg, id, { date, trades, pnl }) {
  const e = reg.strategies[id] ??= { status: 'experimental' }
  e.shadowSessions = (e.shadowSessions || []).filter(x => x.date !== date).concat({ date, trades, pnl }).slice(-250)
}

export function approve(reg, id, { by, note, now = new Date().toISOString() }) {
  if (!STRATEGIES[id] || STRATEGIES[id].benchmark) throw new Error(`Unknown strategy ${id}`)
  if (!by || !note) throw new Error('Approval requires --by and --note')
  const e = reg.strategies[id]
  if (!e || e.status !== 'shadow') throw new Error(`${id} is ${e?.status ?? 'experimental'}; only shadow strategies with validated research can be approved`)
  const sessions = e.shadowSessions || [], trades = sessions.reduce((a, s) => a + s.trades, 0), pnl = sessions.reduce((a, s) => a + s.pnl, 0)
  if (sessions.length < MIN_SHADOW_SESSIONS) throw new Error(`${id} has ${sessions.length} forward shadow sessions (< ${MIN_SHADOW_SESSIONS})`)
  if (!(pnl > 0) || trades < 20) throw new Error(`${id} forward shadow results do not support approval (trades ${trades}, net ${pnl.toFixed(2)})`)
  if (e.configHash !== configHash(id)) throw new Error(`${id} parameters changed since validation; re-run research`)
  e.status = 'approved'; e.approval = { by, note, at: now, configHash: e.configHash }
  reg.history.push({ at: now, id, change: 'shadow->approved', by, note })
  return reg
}
export const saveRegistry = (path, reg) => writeJsonAtomic(path, reg)
