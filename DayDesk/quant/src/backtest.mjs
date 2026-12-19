// Chronological, event-by-event backtest driver over a dataset. Contexts for day D are built from
// days < D only. Days outside `tradeDates` are still replayed into the context builder (so ADV,
// volume profiles etc. are warm) but no runtime sees them.
import { Runtime } from './runtime.mjs'
import { ContextBuilder } from './data/context.mjs'

export async function runBacktest({ dataset, runtime: rtOpts = {}, tradeDates = null, warmupDays = 10, onDay = null, onCandidates = null }) {
  const ctx = new ContextBuilder(dataset.benchmark)
  const allow = tradeDates ? new Set(tradeDates) : null
  const fidelity = dataset.meta.fidelity === 'bars' ? 'bars' : 'quotes'
  const rt = new Runtime({ symbols: dataset.symbols, benchmark: dataset.benchmark, sectors: dataset.sectors, mode: fidelity, ...rtOpts })
  let index = 0
  for await (const day of dataset.days()) {
    index++
    ctx.applyCorporateActions(day.corporateActions)
    const trade = index > warmupDays && (!allow || allow.has(day.session.date))
    if (trade) {
      rt.startDay(day.session, ctx.contextFor(rt.symbols))
      for (const [e, at] of day.events) { if (e.type === 'clock') rt.clock(at); else rt.process(e, at) }
      const summary = rt.endDay()
      onDay?.(summary, rt)
    }
    ctx.addSession(day.session.date, barsOf(day.events, day.session), day.session.close - day.session.open >= 390 * 60_000)
    if (allow && !trade && index > warmupDays && [...allow].every(d => d < day.session.date)) break
  }
  onCandidates?.(rt.candidates)
  return rt
}

function barsOf(events, session) {
  const m = new Map()
  for (const [e] of events) if (e.type === 'bar') {
    if (!m.has(e.symbol)) m.set(e.symbol, [])
    m.get(e.symbol).push({ ...e, minuteIndex: Math.round((e.ts - session.open) / 60_000) })
  }
  for (const bars of m.values()) bars.sort((a, b) => a.ts - b.ts)
  return m
}
