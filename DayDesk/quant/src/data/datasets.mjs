// Dataset adapters. A dataset yields complete sessions in chronological order:
//   { session:{date,open,close}, events: Iterable<[event, receivedAt]>, corporateActions, universe }
// plus metadata describing fidelity and known biases, which research reports surface verbatim.
import { readdir, open } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { SyntheticMarket } from './synthetic.mjs'
import { tradingDays } from '../calendar.mjs'

export function syntheticDataset({ from = '2024-01-02', to = '2024-12-31', seed = 7, edge = null, ...opts } = {}) {
  const sessions = tradingDays(from, to)
  const probe = new SyntheticMarket({ seed, edge, ...opts })
  return {
    meta: { source: 'synthetic', seed, edge, fidelity: 'quotes+trades+bars', survivorshipControlled: true, corporateActionsAdjusted: true,
      warning: 'SYNTHETIC DATA: validates the research machinery only; says nothing about real-market profitability.' },
    symbols: probe.symbols, sectors: probe.sectorMap, benchmark: probe.benchmark, sessions,
    async *days() {
      const m = new SyntheticMarket({ seed, edge, ...opts })
      for (const session of sessions) { const d = m.day(session); yield { session, events: d.events, corporateActions: d.corporateActions, regimeTruth: d.regime, planted: d.planted } }
    }
  }
}

// Directory of NDJSON session recordings (cli.mjs / daywatch.mjs record format, version 1 or 2).
export async function recordingDataset(dir, { benchmark = 'SPY', corporateActions = [] } = {}) {
  const files = (await readdir(dir)).filter(f => f.endsWith('.ndjson')).sort()
  const headers = []
  for (const f of files) {
    const h = await firstLine(join(dir, f))
    if (h?.kind !== 'session' || ![1, 2].includes(h.version)) throw new Error(`${f}: not a DayWatch session recording`)
    headers.push({ file: join(dir, f), date: h.date ?? new Date(h.session.open - 5 * 3600_000).toISOString().slice(0, 10), header: h })
  }
  headers.sort((a, b) => a.date.localeCompare(b.date))
  const symbols = [...new Set(headers.flatMap(h => h.header.symbols))].filter(s => s !== benchmark)
  const fidelity = headers.every(h => h.header.fidelity === 'bars') ? 'bars' : 'quotes+trades+bars'
  return {
    meta: { source: 'recordings', files: headers.length, fidelity, feed: [...new Set(headers.map(h => h.header.feed))],
      survivorshipControlled: false, corporateActionsAdjusted: corporateActions.length > 0,
      warning: 'Recorded universe was chosen at recording time; survivorship and selection bias are NOT controlled.' },
    symbols, sectors: headers.at(-1)?.header.sectors ?? {}, benchmark,
    sessions: headers.map(h => ({ date: h.date, ...h.header.session })),
    async *days() {
      for (const h of headers) {
        const events = []
        const lines = createInterface({ input: (await open(h.file)).createReadStream({ encoding: 'utf8' }), crlfDelay: Infinity })
        let first = true
        for await (const line of lines) {
          if (!line.trim()) continue
          const row = JSON.parse(line)
          if (first) { first = false; continue }
          if (row.kind === 'event') events.push([row.event, row.receivedAt])
          else if (row.kind === 'clock') events.push([{ type: 'clock' }, row.receivedAt])
        }
        yield { session: { date: h.date, ...h.header.session }, events, corporateActions: corporateActions.filter(c => c.date === h.date), universe: h.header.symbols }
      }
    }
  }
}

async function firstLine(path) {
  const handle = await open(path)
  try {
    const lines = createInterface({ input: handle.createReadStream({ encoding: 'utf8' }), crlfDelay: Infinity })
    for await (const line of lines) { if (line.trim()) { lines.close(); return JSON.parse(line) } }
  } finally { await handle.close().catch(() => {}) }
  return null
}
