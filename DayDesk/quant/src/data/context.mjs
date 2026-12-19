// Point-in-time prior-session context (ADV, volume profile, baseline volatility, beta, prior close).
// Updated only AFTER a session completes, from that session's own bars, so day D never sees day D.
// Stock splits are applied to stored history before day D's context is produced.
import { median, mean } from '../util.mjs'

const LOOKBACK = 20, BETA_LOOKBACK = 60, SLOTS = 390

export class ContextBuilder {
  constructor(benchmark = 'SPY') { this.benchmark = benchmark; this.hist = new Map() }

  applyCorporateActions(actions = []) {
    for (const a of actions) {
      const h = this.hist.get(a.symbol); if (!h) continue
      if (a.type === 'split') {
        if (!(a.ratio > 0)) throw new Error('Invalid split ratio')
        for (const d of h) { d.close /= a.ratio; d.volume *= a.ratio; d.profile = d.profile && d.profile.map(v => v * a.ratio) }
      } else if (a.type === 'dividend') {
        // Cash dividend: adjust prior closes multiplicatively (CRSP-style factor) so gaps are not mistaken for moves.
        const f = 1 - a.amount / h.at(-1).close
        for (const d of h) d.close *= f
      }
    }
  }

  contextFor(symbols) {
    const out = {}
    const bench = this.hist.get(this.benchmark) || []
    for (const s of symbols) {
      const h = this.hist.get(s) || []
      if (!h.length) { out[s] = {}; continue }
      const last = h.slice(-LOOKBACK)
      const full = last.filter(d => d.full)
      let volProfile = null
      if (full.length >= 5) {
        volProfile = new Array(SLOTS).fill(0)
        for (const d of full) { let c = 0; for (let i = 0; i < SLOTS; i++) { c += d.profile[i] || 0; volProfile[i] += c / d.volume / full.length } }
      }
      let beta = null
      const m = Math.min(h.length, bench.length, BETA_LOOKBACK)
      if (s !== this.benchmark && m >= 21) {
        const rs = [], rb = []
        for (let i = 1; i < m; i++) {
          const a = h.at(-i), a0 = h.at(-i - 1), b = bench.at(-i), b0 = bench.at(-i - 1)
          if (!a0 || !b0 || a.date !== b.date) continue
          rs.push(Math.log(a.close / a0.close)); rb.push(Math.log(b.close / b0.close))
        }
        const mb = mean(rb), ms = mean(rs); let c = 0, v = 0
        for (let i = 0; i < rs.length; i++) { c += (rs[i] - ms) * (rb[i] - mb); v += (rb[i] - mb) ** 2 }
        if (v > 0 && rs.length >= 20) beta = Math.max(-1, Math.min(4, c / v))
      }
      out[s] = { prevClose: h.at(-1).close, adv: mean(last.map(d => d.volume)), volProfile, baseVol: median(last.map(d => d.minuteVol).filter(Number.isFinite)),
        atrDailyFrac: mean(last.slice(-14).map(d => d.rangeFrac)), beta: beta ?? undefined, days: h.length }
    }
    return out
  }

  // Summarise a completed session from its bars: Map symbol -> bars[]
  addSession(date, barsBySymbol, full = true) {
    for (const [s, bars] of barsBySymbol) {
      if (!bars.length) continue
      const rets = []
      for (let i = 1; i < bars.length; i++) rets.push(Math.log(bars[i].close / bars[i - 1].close))
      const sd = rets.length > 5 ? Math.sqrt(rets.reduce((a, x) => a + x * x, 0) / rets.length) : NaN
      const hi = Math.max(...bars.map(b => b.high)), lo = Math.min(...bars.map(b => b.low)), close = bars.at(-1).close
      const profile = new Array(SLOTS).fill(0)
      const open = bars[0].ts - (bars[0].minuteIndex ?? 0)
      for (const b of bars) { const i = b.minuteIndex ?? Math.round((b.ts - open) / 60_000); if (i >= 0 && i < SLOTS) profile[i] += b.volume }
      const h = this.hist.get(s) || []
      h.push({ date, close, volume: bars.reduce((a, b) => a + b.volume, 0), minuteVol: sd, rangeFrac: (hi - lo) / close, profile, full })
      if (h.length > BETA_LOOKBACK + 5) h.shift()
      this.hist.set(s, h)
    }
  }
}
