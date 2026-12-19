// Independent risk manager. Strategies and the confidence gate only produce intents; the Book
// refuses any entry order that does not carry an approval minted here (private WeakSet), and every
// check runs on every intent regardless of which strategy produced it.
// Exits (risk-reducing) are never blocked. Any internal inconsistency fails CLOSED: no new entries,
// flatten what is held.
import { MINUTE } from './util.mjs'

export const RISK_DEFAULTS = Object.freeze({
  riskPerTradeFrac: 0.0025,     // equity at risk to the stop per trade (0.25%)
  maxPositionFrac: 0.20,        // notional per position / equity
  maxGrossFrac: 1.0,            // gross notional / equity (no leverage)
  maxNetFrac: 0.6,              // |net| notional / equity
  maxCorrelatedFrac: 0.5,       // sqrt(n' C n) / equity — correlation-aware exposure
  maxPositions: 4, maxTradesPerDay: 20, maxTradesPerSymbol: 2,
  dailyLossFrac: 0.01,          // stop trading & flatten at -1% on the day
  maxDrawdownFrac: 0.05,        // kill switch at -5% from peak equity (persists across days)
  maxSpreadBps: 20, maxQuoteAgeMs: 15_000, maxBarAgeMs: 15_000,
  feedSilenceMs: 10_000, feedDeadMs: 60_000,
  symbolVolRatioMax: 4, marketVolRatioMax: 3,
  firstEntryMinute: 5, noEntriesLastMinutes: 30, flattenMinutes: 5,
  liquidityFrac: 1.0,           // ≤ this × displayed touch size (quote mode)
  barLiquidityFrac: 0.01,       // ≤ this × average recent one-minute volume (bar mode)
  minPrice: 5, allowShort: true
})

export class RiskManager {
  #approved = new WeakSet()
  #seen = new Set()
  constructor(cfg = {}) {
    for (const k of Object.keys(cfg)) if (!(k in RISK_DEFAULTS)) throw new Error(`Unknown risk setting: ${k}`)
    this.cfg = Object.freeze({ ...RISK_DEFAULTS, ...cfg })
    this.killed = null          // persistent (drawdown, integrity, operator)
    this.dayHalt = null         // resets each session
    this.degraded = null        // transient (feed silence)
    this.peakEquity = null
    this.rejections = {}
    this.verify = (approval) => this.#approved.has(approval) && !approval.used && (approval.used = true)
  }

  startDay(session, equity) {
    this.session = session; this.dayStartEquity = equity; this.dayHalt = null; this.degraded = null
    this.peakEquity = Math.max(this.peakEquity ?? equity, equity)
    this.tradesToday = 0; this.perSymbol = new Map(); this.#seen.clear()
  }

  kill(reason) { if (!this.killed) this.killed = String(reason) }
  reset(operatorNote) { // explicit human action only
    if (!operatorNote) throw new Error('Reset requires an operator note')
    this.killed = null
  }
  get blocked() { return this.killed || this.dayHalt || this.degraded }

  #reject(reason) { this.rejections[reason] = (this.rejections[reason] || 0) + 1; return { ok: false, reason } }

  // Returns {ok, qty, approval} or {ok:false, reason}. Never throws on bad input: rejects.
  evaluateEntry(intent, { now, market, book, mode, sectorOf = () => null }) {
    const c = this.cfg, s = this.session
    if (this.killed) return this.#reject('kill-switch:' + this.killed)
    if (this.dayHalt) return this.#reject('day-halt:' + this.dayHalt)
    if (this.degraded) return this.#reject('degraded:' + this.degraded)
    if (!s || now < s.open + c.firstEntryMinute * MINUTE || now > s.close - c.noEntriesLastMinutes * MINUTE) return this.#reject('outside-entry-window')
    if (intent.side < 0 && !c.allowShort) return this.#reject('short-disabled')
    const key = `${intent.strategy}|${intent.symbol}|${intent.barTs}|${intent.side}`
    if (this.#seen.has(key)) return this.#reject('duplicate-intent')
    const st = market.get(intent.symbol)
    if (!st) return this.#reject('unknown-symbol')
    if (st.halted) return this.#reject('symbol-halted')
    if (book.openPositionFor(intent.symbol)) return this.#reject('already-positioned')
    if (book.positions.size >= c.maxPositions) return this.#reject('max-positions')
    if (this.tradesToday >= c.maxTradesPerDay) return this.#reject('max-trades-day')
    if ((this.perSymbol.get(intent.symbol) || 0) >= c.maxTradesPerSymbol) return this.#reject('max-trades-symbol')
    // data quality
    let price, liquidityShares
    if (mode === 'quotes') {
      const q = st.quote
      if (!q || now - q.receivedAt > c.maxQuoteAgeMs) return this.#reject('stale-quote')
      if (!(q.bid > 0 && q.ask >= q.bid)) return this.#reject('invalid-quote')
      if (st.spreadBps() > c.maxSpreadBps) return this.#reject('wide-spread')
      price = intent.side > 0 ? q.ask : q.bid
      liquidityShares = Math.floor((intent.side > 0 ? q.askSize : q.bidSize) * c.liquidityFrac)
    } else {
      const b = st.bars.at(-1)
      if (!b || now - (b.ts + MINUTE) > c.maxBarAgeMs) return this.#reject('stale-bar')
      price = b.close
      const n = Math.min(20, st.bars.length); let v = 0
      for (let i = 1; i <= n; i++) v += st.bars.at(-i).volume
      liquidityShares = Math.floor(v / n * c.barLiquidityFrac)
    }
    if (!(price >= c.minPrice)) return this.#reject('price-below-minimum')
    // abnormal volatility (symbol and market)
    const rv = st.realizedVol(15), base = st.ctx.baseVol
    if (rv && base && rv / base > c.symbolVolRatioMax) return this.#reject('abnormal-symbol-volatility')
    if (intent.benchVolRatio && intent.benchVolRatio > c.marketVolRatioMax) return this.#reject('abnormal-market-volatility')
    // sizing
    const equity = book.equity(market)
    const stopDist = Math.abs(price - intent.stop)
    if (!(stopDist > 0) || intent.side * (price - intent.stop) <= 0) return this.#reject('stop-through-price')
    const perShare = stopDist + 2 * price * 5e-4 // stop distance plus a cost cushion (spread/slippage/fees)
    let qty = Math.floor(equity * c.riskPerTradeFrac / perShare)
    qty = Math.min(qty, Math.floor(equity * c.maxPositionFrac / price), liquidityShares)
    const gross = book.grossExposure(market)
    qty = Math.min(qty, Math.floor((equity * c.maxGrossFrac - gross) / price))
    let net = 0
    for (const p of book.positions.values()) net += p.side * (p.qty || p.intentQty) * market.get(p.symbol).last
    qty = Math.min(qty, Math.floor((equity * c.maxNetFrac - intent.side * net) / price))
    // correlation-aware: effective exposure sqrt(n' C n) after adding the candidate
    const legs = [...book.positions.values()].map(p => ({ symbol: p.symbol, n: p.side * (p.qty || p.intentQty) * market.get(p.symbol).last }))
    const rho = (a, b) => {
      if (a === b) return 1
      const r = market.corr(a, b)
      if (Number.isFinite(r)) return r
      const sa = sectorOf(a), sb = sectorOf(b)
      return sa && sa === sb ? 0.7 : 0.4 // conservative priors when history is too short
    }
    const eff = (extra) => {
      const all = [...legs, extra]; let v = 0
      for (const x of all) for (const y of all) v += x.n * y.n * rho(x.symbol, y.symbol)
      return Math.sqrt(Math.max(0, v))
    }
    while (qty > 0 && eff({ symbol: intent.symbol, n: intent.side * qty * price }) > equity * c.maxCorrelatedFrac) qty = Math.floor(qty * 0.8)
    if (!(qty >= 1)) return this.#reject('size-zero-after-limits')
    this.#seen.add(key)
    this.tradesToday++; this.perSymbol.set(intent.symbol, (this.perSymbol.get(intent.symbol) || 0) + 1)
    // Single-use approval: the Book marks it used, so it cannot be replayed for a second order.
    const approval = Object.defineProperties({ used: false }, { qty: { value: qty, enumerable: true }, key: { value: key, enumerable: true }, issuedAt: { value: now, enumerable: true } })
    this.#approved.add(approval)
    return { ok: true, qty, approval }
  }

  // Continuous monitoring. Returns {flatten: reason} when positions must be exited now.
  monitor(now, { book, market, lastFeedAt }) {
    const c = this.cfg
    const integrity = book.checkIntegrity()
    if (integrity) { this.kill('state-integrity:' + integrity); return { flatten: this.killed } }
    if (lastFeedAt !== null && this.session && now >= this.session.open && now < this.session.close) {
      const silent = now - lastFeedAt
      if (silent > c.feedDeadMs) { this.dayHalt = this.dayHalt || 'feed-dead'; return { flatten: 'feed-dead' } }
      this.degraded = silent > c.feedSilenceMs ? 'feed-silent' : null
    }
    const equity = book.equity(market)
    if (!Number.isFinite(equity)) { this.kill('equity-not-finite'); return { flatten: this.killed } }
    this.peakEquity = Math.max(this.peakEquity ?? equity, equity)
    if (equity <= this.peakEquity * (1 - c.maxDrawdownFrac)) { this.kill('max-drawdown'); return { flatten: 'max-drawdown' } }
    if (equity - this.dayStartEquity <= -this.dayStartEquity * c.dailyLossFrac) { this.dayHalt = this.dayHalt || 'daily-loss-limit'; return { flatten: 'daily-loss-limit' } }
    if (this.killed) return { flatten: this.killed }
    if (this.session && now >= this.session.close - c.flattenMinutes * MINUTE) return { flatten: 'end-of-session' }
    return {}
  }
}
