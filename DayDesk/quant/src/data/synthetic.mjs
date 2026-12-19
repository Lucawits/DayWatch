// Synthetic US-equity market generator for VALIDATING THE RESEARCH PIPELINE — not for estimating
// real-world profitability. Two uses:
//   1. Null world (edge: null): mid prices are martingales, so every strategy's true expectancy is
//      minus its costs. A sound pipeline must report "no edge" here (false-positive control).
//   2. Planted world (edge: {type, bpsPerMin}): a known, modest effect is injected. A sound pipeline
//      should detect it out-of-sample while rejecting the strategies that do not exploit it.
// Stylised facts reproduced: factor structure (market/sector/idiosyncratic), U-shaped intraday
// volatility and volume, volume–volatility correlation, overnight gaps, discrete ticks and spreads,
// displayed sizes, day-level regimes, occasional trading halts with reopening gaps, stock splits.
import { rng, MINUTE } from '../util.mjs'

export const DEFAULT_UNIVERSE = [
  // symbol, sector ETF, price, daily vol, beta, ADV (shares), base spread (bps)
  ['AAA', 'XLK', 180, 0.020, 1.2, 9e6, 1.5], ['BBB', 'XLK', 95, 0.024, 1.3, 6e6, 2], ['CCC', 'XLK', 42, 0.030, 1.4, 5e6, 3],
  ['DDD', 'XLK', 310, 0.018, 1.1, 3e6, 1.5], ['EEE', 'XLF', 55, 0.016, 1.0, 8e6, 2], ['FFF', 'XLF', 120, 0.015, 1.0, 4e6, 2],
  ['GGG', 'XLF', 28, 0.022, 1.1, 7e6, 4], ['HHH', 'XLE', 75, 0.021, 0.9, 5e6, 2.5], ['III', 'XLE', 33, 0.028, 1.0, 6e6, 4],
  ['JJJ', 'XLV', 140, 0.014, 0.7, 3e6, 2], ['KKK', 'XLV', 62, 0.019, 0.8, 4e6, 3], ['LLL', 'XLY', 210, 0.022, 1.2, 4e6, 1.5],
  ['MMM', 'XLY', 18, 0.035, 1.3, 9e6, 6], ['NNN', 'XLP', 58, 0.011, 0.5, 5e6, 2], ['OOO', 'XLP', 85, 0.012, 0.6, 3e6, 2],
  ['PPP', 'XLI', 160, 0.017, 1.0, 2e6, 2.5]
]
const SECTOR_ETFS = { XLK: [210, 0.013], XLF: [45, 0.011], XLE: [90, 0.016], XLV: [140, 0.009], XLY: [190, 0.013], XLP: [78, 0.008], XLI: [130, 0.011] }

const TRADING_MIN = 390
// Intraday U-shape (variance multiplier normalised to mean 1) and volume profile (sums to 1).
function shapes(n) {
  const u = [], v = []
  for (let t = 0; t < n; t++) { u.push(1 + 2.0 * Math.exp(-t / 15) + 0.6 * Math.exp(-(n - 1 - t) / 20)); v.push(1 + 2.5 * Math.exp(-t / 20) + 1.5 * Math.exp(-(n - 1 - t) / 15)) }
  const mu = u.reduce((a, x) => a + x, 0) / n, sv = v.reduce((a, x) => a + x, 0)
  return { volMult: u.map(x => x / mu), volShare: v.map(x => x / sv) }
}
const cents = x => Math.round(x * 100) / 100

export class SyntheticMarket {
  constructor({ seed = 7, universe = DEFAULT_UNIVERSE, edge = null, quotesPerMinute = 4, tradesPerQuote = 1.5,
    haltProbability = 0.003, splits = [], benchmark = 'SPY' } = {}) {
    this.seed = seed; this.edge = edge; this.qpm = quotesPerMinute; this.tpq = tradesPerQuote; this.haltP = haltProbability
    this.benchmark = benchmark
    this.splits = splits // [{date, symbol, ratio}] ratio = new shares per old share
    const r = rng(seed)
    this.sec = Object.entries(SECTOR_ETFS).map(([s, [p, vol]]) => ({ symbol: s, sector: s, price: p, vol, beta: 1, adv: 1e7, spread: 1, isEtf: true }))
    this.stocks = universe.map(([symbol, sector, price, vol, beta, adv, spread]) => ({ symbol, sector, price, vol, beta, adv, spread }))
    this.spy = { symbol: benchmark, price: 590, vol: 0.010, beta: 1, adv: 6e7, spread: 0.3, isEtf: true }
    this.all = [this.spy, ...this.sec, ...this.stocks]
    this.r = r
    this.regimeState = 'calm'
    this.dayIndex = 0
  }

  get symbols() { return this.stocks.map(s => s.symbol) }
  get sectorMap() { return Object.fromEntries(this.stocks.map(s => [s.symbol, s.sector])) }

  #regime() {
    const T = { calm: { calm: 0.8, trend: 0.15, volatile: 0.05 }, trend: { calm: 0.5, trend: 0.4, volatile: 0.1 }, volatile: { calm: 0.4, trend: 0.2, volatile: 0.4 } }
    const u = this.r(); let acc = 0
    for (const [k, p] of Object.entries(T[this.regimeState])) { acc += p; if (u < acc) { this.regimeState = k; break } }
    return this.regimeState
  }

  // Generates one session. Returns {events: [[event, receivedAt], ...] sorted by receipt, regime, corporateActions}.
  day(session) {
    const r = rng(this.seed * 1_000_003 + (++this.dayIndex))
    const n = Math.round((session.close - session.open) / MINUTE)
    const { volMult, volShare } = shapes(TRADING_MIN)
    const regime = this.#regime()
    const volScale = regime === 'volatile' ? 1.8 : regime === 'calm' ? 0.85 : 1
    const drift = regime === 'trend' ? (r() < 0.5 ? -1 : 1) * 0.9 * this.spy.vol / TRADING_MIN : 0 // per-minute market drift on trend days
    const events = []
    const push = (e, at) => events.push([e, at])
    const corporateActions = [], planted = []
    for (const sp of this.splits) if (sp.date === session.date) {
      const s = this.all.find(x => x.symbol === sp.symbol); s.price /= sp.ratio; s.adv *= sp.ratio
      corporateActions.push({ ...sp, type: 'split' })
    }
    // per-minute factor returns
    const mkt = [], sect = {}
    for (let t = 0; t < n; t++) mkt.push(drift + this.spy.vol / Math.sqrt(TRADING_MIN) * volScale * Math.sqrt(volMult[t]) * r.normal())
    for (const e of this.sec) { sect[e.symbol] = []; for (let t = 0; t < n; t++) sect[e.symbol].push(e.vol * 0.6 / Math.sqrt(TRADING_MIN) * volScale * Math.sqrt(volMult[t]) * r.normal()) }
    for (const s of this.all) {
      const isSpy = s === this.spy, isEtf = !!s.isEtf
      const sigmaMin = s.vol / Math.sqrt(TRADING_MIN) * volScale
      const idioVar = Math.max(0, s.vol ** 2 - (s.beta * this.spy.vol) ** 2 - (isEtf ? 0 : (0.5 * 0.6 * (SECTOR_ETFS[s.sector]?.[1] ?? 0.01)) ** 2)) / TRADING_MIN * volScale ** 2
      // stock-specific 'event days' (earnings/news proxy): heavier volume and volatility, no direction
      const event = !isEtf && r() < 0.03
      const dayVolume = Math.exp(0.3 * r.normal()) * (event ? 3 : 1)
      const dayVol = event ? 2 : 1
      let mid = s.price * Math.exp((isSpy ? 0.3 : 0.5) * s.vol * (event ? 3 : 1) * r.normal()) // overnight gap
      const latency = 5 + r.int(40)
      const halt = !isEtf && r() < this.haltP ? 60 + r.int(n - 120) : -1
      let haltedUntil = -1
      let orState = 0, prevClose = Infinity, edgeUntil = -1, edgeDir = 0, orHigh = -Infinity, orLow = Infinity
      let lastTradePx = mid
      for (let t = 0; t < n; t++) {
        const barTs = session.open + t * MINUTE
        if (t === halt) { push({ type: 'status', symbol: s.symbol, ts: barTs, halted: true, reason: 'LUDP' }, barTs + latency); haltedUntil = t + 5 }
        if (haltedUntil > t) continue
        if (t === haltedUntil) { mid *= Math.exp(sigmaMin * 6 * r.normal()); push({ type: 'status', symbol: s.symbol, ts: barTs, halted: false, reason: 'resume' }, barTs + latency) }
        let ret
        if (isSpy) ret = mkt[t]
        else if (isEtf) ret = mkt[t] + sect[s.symbol][t]
        else ret = s.beta * mkt[t] + 0.5 * sect[s.sector][t] + dayVol * Math.sqrt(idioVar * volMult[t]) * r.normal()
        if (this.edge && !isEtf && edgeUntil > t) ret += edgeDir * this.edge.bpsPerMin / 1e4
        const K = this.qpm
        let open = null, high = -Infinity, low = Infinity, vol = 0, tradeVol = 0
        const minuteVolume = Math.max(100, Math.round(s.adv * dayVolume * volShare[t] * Math.exp(0.35 * r.normal()) * (1 + 1.5 * Math.abs(ret) / (sigmaMin * Math.sqrt(volMult[t]) + 1e-12)) / 2))
        for (let k = 0; k < K; k++) {
          mid *= Math.exp(ret / K)
          const ts = barTs + Math.floor((k + 0.5) * MINUTE / K) + r.int(1000)
          const spread = Math.max(0.01, cents(mid * s.spread / 1e4 * (0.7 + 0.6 * r())))
          const bid = Math.floor((mid - spread / 2) * 100 + 1e-6) / 100, ask = cents(Math.max(bid + 0.01, bid + spread))
          const depth = Math.max(100, Math.round(s.adv / 20_000 * Math.exp(0.6 * r.normal())) * 1)
          push({ type: 'quote', symbol: s.symbol, ts, bid, ask, bidSize: depth, askSize: Math.max(100, Math.round(depth * Math.exp(0.4 * r.normal()))) }, ts + latency)
          const nt = Math.floor(this.tpq + r())
          for (let j = 0; j < nt; j++) {
            const buyer = r() < 0.5
            const px = buyer ? ask : bid, size = Math.max(1, Math.round(minuteVolume / (K * Math.max(1, nt)) * 0.03 * Math.exp(0.5 * r.normal())))
            push({ type: 'trade', symbol: s.symbol, ts: ts + 1 + j, price: px, size }, ts + 1 + j + latency)
            tradeVol += size; lastTradePx = px
          }
          const m = (bid + ask) / 2
          if (open === null) open = m
          high = Math.max(high, m, lastTradePx); low = Math.min(low, m, lastTradePx)
        }
        const close = cents(mid)
        open = cents(open); high = cents(Math.max(high, open, close)); low = cents(Math.min(low, open, close))
        vol = minuteVolume
        push({ type: 'bar', symbol: s.symbol, ts: barTs, open, high, low, close, volume: vol }, barTs + MINUTE + 800 + r.int(2500))
        const lastClose = prevClose; prevClose = close
        // planted ORB effect (validation only): first close through the 30-minute range drifts onward
        if (this.edge?.type === 'orb' && !isEtf) {
          if (t < 30) { orHigh = Math.max(orHigh, high); orLow = Math.min(orLow, low) }
          else if (t <= 150 && edgeUntil <= t) {
            // first close through the range on each side (mirrors the ORB hypothesis being tested)
            const up = close > orHigh && lastClose <= orHigh && !(orState & 1), dn = close < orLow && lastClose >= orLow && !(orState & 2)
            if (up || dn) { orState |= up ? 1 : 2; edgeDir = up ? 1 : -1; edgeUntil = t + 1 + this.edge.minutes; planted.push({ symbol: s.symbol, barTs, dir: edgeDir }) }
          }
        }
      }
      s.price = mid
    }
    events.sort((a, b) => a[1] - b[1] || (a[0].ts - b[0].ts))
    return { events, regime, corporateActions, planted }
  }
}
