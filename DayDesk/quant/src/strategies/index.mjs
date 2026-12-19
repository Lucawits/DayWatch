// Candidate-signal generators. Strategies are pure functions of causal market state: they cannot
// see orders, the broker or the portfolio, and they only PROPOSE trades. The confidence gate and the
// independent risk manager decide what (if anything) is executed.
//
// Every parameter below is an unvalidated prior chosen from common practitioner descriptions, NOT
// fitted. Research results report sensitivity around these values.
import { clamp } from '../util.mjs'

const minuteOf = (st) => st.bars.length // bars completed since the open
const sq = (x) => clamp(x, 0, 1)

function stopTarget(st, side, close, { stopAtr = 1.5, rr = 2, minStopBps = 15, maxStopBps = 150 } = {}) {
  const atr = st.atr(14)
  if (!atr) return null
  const dist = clamp(stopAtr * atr, close * minStopBps / 1e4, close * maxStopBps / 1e4)
  return { stop: close - side * dist, target: close + side * rr * dist, risk: dist }
}

function oncePerDay(state, key) { if (state.has(key)) return false; state.add(key); return true }

export const STRATEGIES = {
  orb: {
    name: 'Opening-range breakout',
    hypothesis: 'A close through the opening range on rising volume continues in the breakout direction.',
    params: { orMinutes: 30, rvolMin: 1.5, lastEntryMinute: 150, stopAtr: 1.5, rr: 2, holdMin: 60 },
    evaluate(st, ctx, p, seen) {
      const m = minuteOf(st); if (m <= p.orMinutes || m > p.lastEntryMinute) return null
      const or = st.rangeOf(p.orMinutes), b = st.bars.at(-1), prev = st.bars.at(-2), vwap = st.vwap, rv = st.barRvol(10)
      if (!or || !vwap || rv === null || rv < p.rvolMin) return null
      let side = 0
      if (prev.close <= or.high && b.close > or.high && b.close > vwap) side = 1
      else if (prev.close >= or.low && b.close < or.low && b.close < vwap) side = -1
      if (!side || !oncePerDay(seen, `${st.symbol}:${side}`)) return null
      const st2 = stopTarget(st, side, b.close, p); if (!st2) return null
      const width = (or.high - or.low) / b.close
      return { side, ...st2, holdMin: p.holdMin,
        score: sq(0.4 * Math.min(rv / (2 * p.rvolMin), 1) + 0.3 * sq(side * (b.close - vwap) / (st.atr(14) * 3)) + 0.3 * sq(1 - width * 50)),
        why: `${side > 0 ? 'Up' : 'Down'} close through ${p.orMinutes}-min range ${side > 0 ? or.high.toFixed(2) : or.low.toFixed(2)}, bar volume ${rv.toFixed(1)}× recent, ${side > 0 ? 'above' : 'below'} VWAP` }
    }
  },

  momentum: {
    name: 'Intraday momentum',
    hypothesis: 'A large volatility-scaled move over 15 minutes, aligned with the day and VWAP, persists briefly.',
    params: { lookback: 15, zMin: 2.0, startMinute: 30, lastEntryMinute: 330, stopAtr: 1.5, rr: 2, holdMin: 30 },
    evaluate(st, ctx, p, seen) {
      const m = minuteOf(st); if (m < p.startMinute || m > p.lastEntryMinute) return null
      const r = st.ret(p.lookback), rv = st.realizedVol(60), day = st.retSinceOpen(), b = st.bars.at(-1)
      if (r === null || !rv || day === null || !st.vwap) return null
      const z = r / (rv * Math.sqrt(p.lookback))
      const side = z >= p.zMin ? 1 : z <= -p.zMin ? -1 : 0
      if (!side || Math.sign(day) !== side || side * (b.close - st.vwap) <= 0) return null
      if (!oncePerDay(seen, `${st.symbol}:${side}:${Math.floor(m / 30)}`)) return null
      const st2 = stopTarget(st, side, b.close, p); if (!st2) return null
      return { side, ...st2, holdMin: p.holdMin, score: sq((Math.abs(z) - p.zMin) / 2 + 0.3),
        why: `${p.lookback}-min move ${(r * 1e4).toFixed(0)} bps = ${z.toFixed(1)}σ, aligned with day (${(day * 1e4).toFixed(0)} bps) and VWAP` }
    }
  },

  vwapPullback: {
    name: 'VWAP pullback in trend',
    hypothesis: 'In a persistent intraday trend, a pullback to VWAP followed by a reversal bar resumes the trend.',
    params: { trendBars: 30, aboveFrac: 0.8, touchAtr: 0.3, startMinute: 45, lastEntryMinute: 300, stopAtr: 1.2, rr: 2, holdMin: 45 },
    evaluate(st, ctx, p, seen) {
      const m = minuteOf(st); if (m < p.startMinute || m > p.lastEntryMinute || !st.vwap) return null
      const bars = st.bars, b = bars.at(-1), prev = bars.at(-2), atr = st.atr(14), vwap = st.vwap
      if (!atr) return null
      let above = 0
      for (let i = bars.length - p.trendBars; i < bars.length - 1; i++) if (bars[i].close > vwap) above++
      const frac = above / (p.trendBars - 1)
      let side = 0
      if (frac >= p.aboveFrac && b.low - vwap <= p.touchAtr * atr && b.close > vwap && b.close > prev.high) side = 1
      else if (1 - frac >= p.aboveFrac && vwap - b.high <= p.touchAtr * atr && b.close < vwap && b.close < prev.low) side = -1
      if (!side || !oncePerDay(seen, `${st.symbol}:${side}:${Math.floor(m / 60)}`)) return null
      const st2 = stopTarget(st, side, b.close, p); if (!st2) return null
      return { side, ...st2, holdMin: p.holdMin, score: sq((side > 0 ? frac : 1 - frac) - 0.5),
        why: `${Math.round((side > 0 ? frac : 1 - frac) * 100)}% of last ${p.trendBars} closes on trend side of VWAP; touched VWAP and reversed through prior bar` }
    }
  },

  vwapReversion: {
    name: 'VWAP reversion',
    hypothesis: 'In range-bound markets, extreme deviations from VWAP mean-revert.',
    params: { devAtr: 3, startMinute: 30, lastEntryMinute: 330, stopAtr: 1.5, holdMin: 30, regimes: ['range'] },
    evaluate(st, ctx, p, seen) {
      const m = minuteOf(st); if (m < p.startMinute || m > p.lastEntryMinute || !st.vwap) return null
      if (p.regimes && !p.regimes.includes(ctx.regime.regime)) return null
      const b = st.bars.at(-1), atr = st.atr(14); if (!atr) return null
      const dev = (b.close - st.vwap) / atr
      const side = dev >= p.devAtr ? -1 : dev <= -p.devAtr ? 1 : 0
      if (!side || !oncePerDay(seen, `${st.symbol}:${side}:${Math.floor(m / 60)}`)) return null
      const stop = b.close - side * p.stopAtr * atr, target = st.vwap
      return { side, stop, target, risk: p.stopAtr * atr, holdMin: p.holdMin, score: sq((Math.abs(dev) - p.devAtr) / 3 + 0.3),
        why: `Price ${Math.abs(dev).toFixed(1)} ATR ${dev > 0 ? 'above' : 'below'} VWAP in a ${ctx.regime.regime} market; target VWAP` }
    }
  },

  rvolAnomaly: {
    name: 'Relative-volume anomaly',
    hypothesis: 'Unusual volume for the time of day accompanying a new session extreme signals informed flow.',
    params: { rvolTod: 2.5, barRvol: 4, startMinute: 15, lastEntryMinute: 300, stopAtr: 1.5, rr: 2, holdMin: 20 },
    evaluate(st, ctx, p, seen) {
      const m = minuteOf(st); if (m < p.startMinute || m > p.lastEntryMinute) return null
      const tod = st.rvolTimeOfDay(), br = st.barRvol(20), b = st.bars.at(-1)
      if (tod === null || br === null || tod < p.rvolTod || br < p.barRvol) return null
      const side = b.high >= st.sessionHigh && b.close > b.open ? 1 : b.low <= st.sessionLow && b.close < b.open ? -1 : 0
      if (!side || !oncePerDay(seen, `${st.symbol}:${side}`)) return null
      const st2 = stopTarget(st, side, b.close, p); if (!st2) return null
      return { side, ...st2, holdMin: p.holdMin, score: sq(0.5 * Math.min(tod / (2 * p.rvolTod), 1) + 0.5 * Math.min(br / (2 * p.barRvol), 1)),
        why: `Volume ${tod.toFixed(1)}× normal for this time of day; bar ${br.toFixed(1)}× recent; new session ${side > 0 ? 'high' : 'low'}` }
    }
  },

  meanReversion: {
    name: 'Short-horizon mean reversion',
    hypothesis: 'Sharp 5-minute moves without unusual volume (no news proxy) partially reverse.',
    params: { lookback: 5, zMin: 3, maxBarRvol: 2.5, startMinute: 30, lastEntryMinute: 340, stopAtr: 1.5, holdMin: 15, regimes: ['range', 'trend-up', 'trend-down'] },
    evaluate(st, ctx, p, seen) {
      const m = minuteOf(st); if (m < p.startMinute || m > p.lastEntryMinute) return null
      if (p.regimes && !p.regimes.includes(ctx.regime.regime)) return null
      const r = st.ret(p.lookback), rv = st.realizedVol(60), br = st.barRvol(20), b = st.bars.at(-1), atr = st.atr(14)
      if (r === null || !rv || br === null || !atr || br > p.maxBarRvol) return null
      const z = r / (rv * Math.sqrt(p.lookback))
      const side = z <= -p.zMin ? 1 : z >= p.zMin ? -1 : 0
      if (!side || !oncePerDay(seen, `${st.symbol}:${Math.floor(m / 30)}`)) return null
      const moved = Math.abs(b.close - b.close * Math.exp(-r))
      return { side, stop: b.close - side * p.stopAtr * atr, target: b.close + side * moved / 2, risk: p.stopAtr * atr, holdMin: p.holdMin,
        score: sq((Math.abs(z) - p.zMin) / 2 + 0.3), why: `${p.lookback}-min move ${z.toFixed(1)}σ on ordinary volume (${br.toFixed(1)}×); fade half the move` }
    }
  },

  orderFlow: {
    name: 'Order-flow imbalance',
    hypothesis: 'Persistent quote OFI and aggressor-signed volume predict short-horizon drift (requires quotes and trades).',
    requiresQuotes: true,
    params: { ofiMin: 1.5, flowMin: 0.3, maxSpreadBps: 8, startMinute: 15, lastEntryMinute: 350, stopAtr: 1, rr: 1.5, holdMin: 10 },
    evaluate(st, ctx, p, seen) {
      const m = minuteOf(st); if (m < p.startMinute || m > p.lastEntryMinute || !st.quote) return null
      const ofi = st.ofiNorm(5), flow = st.signedFlow(5), spread = st.spreadBps(), b = st.bars.at(-1)
      if (spread === null || spread > p.maxSpreadBps) return null
      const side = ofi >= p.ofiMin && flow >= p.flowMin ? 1 : ofi <= -p.ofiMin && flow <= -p.flowMin ? -1 : 0
      if (!side || !oncePerDay(seen, `${st.symbol}:${Math.floor(m / 20)}`)) return null
      const st2 = stopTarget(st, side, b.close, p); if (!st2) return null
      return { side, ...st2, holdMin: p.holdMin, score: sq(0.5 * Math.min(Math.abs(ofi) / (2 * p.ofiMin), 1) + 0.5 * Math.min(Math.abs(flow), 1)),
        why: `5-min OFI ${ofi.toFixed(2)}× depth, signed volume ${(flow * 100).toFixed(0)}%, spread ${spread.toFixed(1)} bps` }
    }
  },

  relativeStrength: {
    name: 'Relative strength vs market/sector',
    hypothesis: 'Stocks leading their benchmark in a trending market keep leading for the next hour.',
    params: { startMinute: 60, lastEntryMinute: 270, zMin: 2, stopAtr: 1.5, rr: 2, holdMin: 60, regimes: ['trend-up', 'trend-down'] },
    evaluate(st, ctx, p, seen) {
      const m = minuteOf(st); if (m < p.startMinute || m > p.lastEntryMinute || !ctx.bench) return null
      if (p.regimes && !p.regimes.includes(ctx.regime.regime)) return null
      const ref = ctx.sector && ctx.sector !== st ? ctx.sector : ctx.bench
      const r = st.retSinceOpen(), rb = ref.retSinceOpen(), base = st.ctx.baseVol, b = st.bars.at(-1)
      if (r === null || rb === null || !base || !st.vwap) return null
      const beta = st.ctx.beta ?? 1
      const z = (r - beta * rb) / (base * Math.sqrt(m))
      const want = ctx.regime.regime === 'trend-up' ? 1 : -1
      if (want * z < p.zMin || want * (b.close - st.vwap) <= 0) return null
      const hi30 = Math.max(...st.bars.slice(-30).map(x => x.high)), lo30 = Math.min(...st.bars.slice(-30).map(x => x.low))
      if (want > 0 ? b.high < hi30 : b.low > lo30) return null
      if (!oncePerDay(seen, `${st.symbol}`)) return null
      const st2 = stopTarget(st, want, b.close, p); if (!st2) return null
      return { side: want, ...st2, holdMin: p.holdMin, score: sq((Math.abs(z) - p.zMin) / 3 + 0.3),
        why: `Excess return vs ${ref === ctx.bench ? 'market' : 'sector'} ${(z).toFixed(1)}σ in ${ctx.regime.regime}; 30-min ${want > 0 ? 'high' : 'low'}` }
    }
  }
}

// Benchmark, not a strategy: random direction at random (deterministic, hash-seeded) times with the
// same stop/target/hold structure. Anything worth trading must beat this after costs.
function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) } return (h >>> 0) / 4294967296 }
STRATEGIES.randomEntry = {
  name: 'Random-entry benchmark',
  hypothesis: 'None. Null benchmark: random timing and direction with identical risk structure.',
  benchmark: true,
  params: { rate: 0.003, startMinute: 30, lastEntryMinute: 330, stopAtr: 1.5, rr: 2, holdMin: 30 },
  evaluate(st, ctx, p) {
    const m = minuteOf(st); if (m < p.startMinute || m > p.lastEntryMinute) return null
    const b = st.bars.at(-1), u = hash(st.symbol + ':' + b.ts)
    if (u >= p.rate) return null
    const side = hash(b.ts + ':' + st.symbol) < 0.5 ? 1 : -1
    const st2 = stopTarget(st, side, b.close, p); if (!st2) return null
    return { side, ...st2, holdMin: p.holdMin, score: 0.5, why: 'Random benchmark entry' }
  }
}

// Main parameters perturbed in sensitivity analysis (never optimised on the test set).
export const SENSITIVE = {
  orb: ['rvolMin', 'stopAtr'], momentum: ['zMin', 'holdMin'], vwapPullback: ['touchAtr', 'stopAtr'], vwapReversion: ['devAtr', 'stopAtr'],
  rvolAnomaly: ['rvolTod', 'barRvol'], meanReversion: ['zMin', 'holdMin'], orderFlow: ['ofiMin', 'flowMin'], relativeStrength: ['zMin', 'holdMin'], randomEntry: ['stopAtr', 'holdMin']
}

export function makeStrategies(selection = Object.keys(STRATEGIES), overrides = {}) {
  return selection.map(id => {
    const def = STRATEGIES[id]
    if (!def) throw new Error(`Unknown strategy: ${id}`)
    const params = Object.freeze({ ...def.params, ...(overrides[id] || {}) })
    for (const k of Object.keys(overrides[id] || {})) if (!(k in def.params)) throw new Error(`Unknown parameter ${id}.${k}`)
    const seen = new Set()
    return { id, name: def.name, hypothesis: def.hypothesis, requiresQuotes: !!def.requiresQuotes, benchmark: !!def.benchmark, params,
      reset() { seen.clear() }, evaluate: (st, ctx) => def.evaluate(st, ctx, params, seen) }
  })
}
