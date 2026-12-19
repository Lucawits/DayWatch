// Local decision-latency benchmark. Measures ONLY in-process computation from event receipt to
// decision (market-state update, strategy evaluation, gating, risk checks, simulated order handling).
// It does not and cannot measure network, broker or exchange latency, which in a retail setup are
// typically 1–3 orders of magnitude larger (tens of ms) and are modelled separately in execution.mjs.
import { performance } from 'node:perf_hooks'
import { SyntheticMarket, DEFAULT_UNIVERSE } from './data/synthetic.mjs'
import { Runtime } from './runtime.mjs'
import { ContextBuilder } from './data/context.mjs'
import { tradingDays } from './calendar.mjs'
import { percentiles } from './util.mjs'

export function benchmark({ symbols = 16, days = 3, seed = 99 } = {}) {
  const universe = []
  for (let i = 0; i < symbols; i++) { const b = DEFAULT_UNIVERSE[i % DEFAULT_UNIVERSE.length]; universe.push([`S${String(i).padStart(3, '0')}`, ...b.slice(1)]) }
  const m = new SyntheticMarket({ seed, universe })
  const sessions = tradingDays('2024-03-01', '2024-04-30')
  const ctx = new ContextBuilder('SPY')
  const rt = new Runtime({ symbols: m.symbols, sectors: m.sectorMap, gate: { mode: 'all' }, trackCandidates: false })
  const byType = { quote: [], trade: [], bar: [], status: [] }
  let events = 0, wall = 0
  for (const [i, s] of sessions.entries()) {
    const d = m.day(s)
    if (i >= 6) {
      rt.startDay(s, ctx.contextFor(rt.symbols))
      const t0 = performance.now()
      for (const [e, at] of d.events) {
        const a = performance.now(); rt.process(e, at); byType[e.type].push(performance.now() - a); events++
      }
      wall += performance.now() - t0
      rt.endDay()
      if (i >= 6 + days - 1) break
    }
    const bars = new Map()
    for (const [e] of d.events) if (e.type === 'bar') { if (!bars.has(e.symbol)) bars.set(e.symbol, []); bars.get(e.symbol).push({ ...e, minuteIndex: (e.ts - s.open) / 60_000 }) }
    ctx.addSession(s.date, bars, true)
  }
  const us = a => { const p = percentiles(a, [0.5, 0.95, 0.99, 0.999]); return Object.fromEntries(Object.entries(p).map(([k, v]) => [k === 'p100' ? 'p999' : k, v === null ? null : +(v * 1000).toFixed(2)])) }
  return { unit: 'microseconds', symbols: m.symbols.length + 8, events, throughputPerSec: Math.round(events / (wall / 1000)), node: process.version,
    all: us(Object.values(byType).flat()), byType: Object.fromEntries(Object.entries(byType).filter(([, a]) => a.length).map(([k, a]) => [k, { n: a.length, ...us(a) }])),
    note: 'Computation latency only (includes ~0.05 µs timer overhead). Excludes network, broker and exchange latency.' }
}
