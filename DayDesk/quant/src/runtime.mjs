// Event-driven trading runtime shared by backtest, replay, shadow and live paper modes, so the
// code path that is researched is the code path that runs. Single-threaded, synchronous hot path;
// state stays in memory; no I/O inside process().
import { performance } from 'node:perf_hooks'
import { MarketState } from './market.mjs'
import { classifyRegime } from './regime.mjs'
import { candidateFeatures } from './features.mjs'
import { Book } from './execution.mjs'
import { CostModel } from './costs.mjs'
import { RiskManager } from './risk.mjs'
import { Gate, ScheduledGate } from './gate.mjs'
import { makeStrategies } from './strategies/index.mjs'
import { MINUTE, money, percentiles } from './util.mjs'

const positive = n => Number.isFinite(n) && n > 0
const LAT_CAP = 1 << 17

export class Runtime {
  constructor({ symbols, benchmark = 'SPY', sectors = {}, sectorEtfs = {}, strategies, strategyOverrides, gate, risk, costs, exec,
    startingCash = 100_000, mode = 'quotes', trackCandidates = false, shadowNotional = 10_000, keepCandidates = 500 } = {}) {
    if (!['quotes', 'bars'].includes(mode)) throw new Error('mode must be quotes or bars')
    this.mode = mode
    // Bar mode: 1-minute bars arrive every 60 s, so quote-mode timeouts (10 s order life, 10 s feed silence)
    // would expire every order and flag the feed silent between bars. Explicit settings still win.
    if (mode === 'bars' && !(risk instanceof RiskManager)) risk = { feedSilenceMs: 90_000, feedDeadMs: 300_000, ...(risk || {}) }
    if (mode === 'bars') exec = { orderTimeoutMs: 120_000, ...(exec || {}) }
    this.benchmark = benchmark
    this.sectors = sectors                 // symbol -> sector ETF symbol
    this.nonTradable = new Set([benchmark, ...Object.values(sectors), ...Object.keys(sectorEtfs)])
    this.symbols = [...new Set([...symbols, benchmark, ...Object.values(sectors)])]
    this.strategies = makeStrategies(strategies, strategyOverrides).filter(s => mode === 'quotes' || !s.requiresQuotes)
    this.gate = gate instanceof Gate || gate instanceof ScheduledGate ? gate : new Gate(gate)
    this.risk = risk instanceof RiskManager ? risk : new RiskManager(risk)
    this.costs = costs instanceof CostModel ? costs : new CostModel(costs)
    this.book = new Book({ costs: this.costs, exec: { ...exec, maxQuoteAgeMs: this.risk.cfg.maxQuoteAgeMs }, startingCash, verify: this.risk.verify, mode, name: 'paper' })
    this.trackCandidates = trackCandidates
    this.shadowNotional = shadowNotional
    this.keepCandidates = keepCandidates
    this.candidates = []           // all candidates (research) or recent ones (live)
    this.shadowLinks = new Map()
    if (trackCandidates) this.shadow = new Book({ costs: this.costs, exec, startingCash: 1e12, verify: 'research-shadow', mode, name: 'shadow',
      onTrade: t => { const c = this.shadowLinks.get(t.id); if (c) c.outcome = { pnl: t.pnl, r: t.r, netBps: t.pnl / (t.qty * t.entry) * 1e4, reason: t.reason, qty: t.qty } } })
    this.lat = new Float64Array(LAT_CAP); this.latN = 0
    this.days = []
    this.equityCurve = []
    this.now = -Infinity
    this.stats = { events: 0, malformed: 0, outOfOrder: 0, duplicateBars: 0, candidates: 0, accepted: 0, gateRejected: 0, riskRejected: 0 }
    this.regime = { regime: 'unknown' }
    this.session = null
  }

  startDay(session, contexts = {}) {
    if (this.session) throw new Error('Previous session not ended')
    this.session = session
    this.market = new MarketState(this.symbols, contexts)
    this.lastFeedAt = null
    this.dayStartEquity = this.book.equity(this.market)
    this.risk.startDay(session, this.dayStartEquity)
    for (const s of this.strategies) s.reset()
    this.regime = { regime: 'unknown' }
    this.flattening = null
    this.lastCurveMinute = null
    this.now = Math.max(this.now, session.open - MINUTE)
  }

  // Hot path. Returns false for rejected input. Never throws on market data.
  process(e, receivedAt) {
    const t0 = performance.now()
    try {
      if (!this.session) return false
      if (!Number.isSafeInteger(receivedAt) || receivedAt < this.now) { this.stats.outOfOrder++; return false }
      if (!e || typeof e !== 'object' || !Number.isSafeInteger(e.ts) || e.ts > receivedAt || !this.market.get(e.symbol)) { this.stats.malformed++; return false }
      this.#advance(receivedAt)
      if (receivedAt >= this.session.close || e.ts < this.session.open - MINUTE) return false
      const st = this.market.get(e.symbol)
      this.stats.events++
      this.lastFeedAt = receivedAt
      switch (e.type) {
        case 'quote': return this.#quote(st, e, receivedAt)
        case 'trade': if (!positive(e.price) || !positive(e.size)) { this.stats.malformed++; return false } st.onTrade(e, receivedAt); return true
        case 'bar': return this.#bar(st, e, receivedAt)
        case 'status': st.halted = !!e.halted; if (st.halted) this.book.note('halt', { at: receivedAt, symbol: e.symbol, reason: e.reason }); return true
        default: this.stats.malformed++; return false
      }
    } finally {
      this.lat[this.latN++ % LAT_CAP] = performance.now() - t0
    }
  }

  clock(now) { if (!this.session || !Number.isSafeInteger(now) || now < this.now) return false; this.#advance(now); return true }

  #advance(now) {
    this.now = now
    this.book.onClock(now)
    if (this.shadow) this.shadow.onClock(now)
    const action = this.risk.monitor(now, { book: this.book, market: this.market, lastFeedAt: this.lastFeedAt })
    if (action.flatten) { if (this.flattening !== action.flatten) this.book.note('flatten', { at: now, reason: action.flatten }); this.flattening = action.flatten; this.book.exitAll(action.flatten, now) }
    if (this.shadow && now >= this.session.close - this.risk.cfg.flattenMinutes * MINUTE) this.shadow.exitAll('end-of-session', now)
    if (this.risk.blocked) for (const p of [...this.book.positions.values()]) {
      if (p.entryOrder) this.book.requestExit(p, this.risk.blocked, now)
    }
    this.book.activate(now, this.market)
    if (this.shadow) this.shadow.activate(now, this.market)
    const minute = Math.floor(now / MINUTE)
    if (minute !== this.lastCurveMinute && now >= this.session.open) {
      this.lastCurveMinute = minute
      const eq = this.book.equity(this.market)
      if (Number.isFinite(eq)) this.equityCurve.push([now, money(eq)])
      if (this.equityCurve.length > 200_000) this.equityCurve.splice(0, 100_000)
    }
  }

  #quote(st, q, now) {
    if (!positive(q.bid) || !positive(q.ask) || q.ask < q.bid || !(q.bidSize >= 0) || !(q.askSize >= 0) || (st.quote && q.ts < st.quote.ts)) { this.stats.malformed++; return false }
    st.onQuote(q, now)
    this.book.onQuote(st, now)
    if (this.shadow) this.shadow.onQuote(st, now)
    return true
  }

  #bar(st, b, now) {
    if (b.ts % MINUTE || b.ts + MINUTE > now || ![b.open, b.high, b.low, b.close].every(positive) || !(b.volume >= 0) ||
        b.high < Math.max(b.open, b.close, b.low) || b.low > Math.min(b.open, b.close)) { this.stats.malformed++; return false }
    if (st.bars.length && b.ts <= st.bars.at(-1).ts) { this.stats.duplicateBars++; return false }
    if (b.ts < this.session.open) return false
    const bar = st.onBar(b, now)
    this.book.onBar(st, bar, now)
    if (this.shadow) this.shadow.onBar(st, bar, now)
    if (st.symbol === this.benchmark) { this.regime = classifyRegime(st); return true }
    if (this.nonTradable.has(st.symbol) || st.bars.length < 2) return true
    const ctx = { bench: this.market.get(this.benchmark), sector: this.sectors[st.symbol] ? this.market.get(this.sectors[st.symbol]) : null, regime: this.regime }
    for (const s of this.strategies) {
      const c = s.evaluate(st, ctx)
      if (c) this.#candidate(st, s, c, ctx, bar, now)
    }
    return true
  }

  #candidate(st, s, raw, ctx, bar, now) {
    const c = { ...raw, strategy: s.id, symbol: st.symbol, day: this.session.date, at: now, barTs: bar.ts, price: bar.close, regime: ctx.regime.regime, benchVolRatio: ctx.regime.volRatio }
    if (!(Number.isFinite(c.stop) && Number.isFinite(c.target)) || c.side * (c.target - c.price) <= 0 || c.side * (c.price - c.stop) <= 0) return
    this.stats.candidates++
    const x = candidateFeatures(st, c, ctx)
    const d = this.gate.decide(c, x)
    const rec = { id: this.stats.candidates, day: this.session.date, at: now, barTs: c.barTs, strategy: c.strategy, symbol: c.symbol, side: c.side, price: c.price,
      stop: +c.stop.toFixed(4), target: +c.target.toFixed(4), score: +c.score.toFixed(3), confidence: +d.confidence.toFixed(3), regime: c.regime, why: c.why,
      accepted: false, decision: d.reason, x: this.trackCandidates ? x : undefined }
    if (this.shadow) {
      const qty = Math.floor(this.shadowNotional / c.price)
      if (qty >= 1) { const p = this.shadow.submitEntry({ ...c, qty, features: undefined }, null, now); this.shadowLinks.set(p.id, rec) }
    }
    if (!d.accept) { this.stats.gateRejected++; return this.#keep(rec) }
    const r = this.risk.evaluateEntry(c, { now, market: this.market, book: this.book, mode: this.mode, sectorOf: sym => this.sectors[sym] ?? null })
    if (!r.ok) { this.stats.riskRejected++; rec.decision = 'risk: ' + r.reason; return this.#keep(rec) }
    this.book.submitEntry({ ...c, confidence: d.confidence, features: undefined }, r.approval, now)
    this.stats.accepted++; rec.accepted = true; rec.qty = r.qty
    this.#keep(rec)
  }

  #keep(rec) {
    this.candidates.push(rec)
    if (!this.trackCandidates && this.candidates.length > this.keepCandidates) this.candidates.splice(0, this.candidates.length - this.keepCandidates)
  }

  endDay() {
    if (!this.session) throw new Error('No session')
    this.#advance(Math.max(this.now, this.session.close))
    const unresolved = this.book.forceCloseUnresolved(this.market, this.now)
    if (this.shadow) this.shadow.forceCloseUnresolved(this.market, this.now)
    const end = this.book.equity(this.market)
    const day = { date: this.session.date, startEquity: money(this.dayStartEquity), endEquity: money(end), pnl: money(end - this.dayStartEquity),
      trades: this.book.trades.filter(t => t.closedAt >= this.session.open).length, unresolved, regimeAtClose: this.regime.regime, haltReason: this.risk.blocked }
    this.days.push(day)
    this.session = null
    return day
  }

  latency() {
    const n = Math.min(this.latN, LAT_CAP)
    const p = percentiles(this.lat.subarray(0, n), [0.5, 0.95, 0.99, 0.999])
    const ms = v => (v === null ? null : +v.toFixed(5))
    return { samples: this.latN, unit: 'ms', p50: ms(p.p50), p95: ms(p.p95), p99: ms(p.p99), p999: ms(p.p100 ?? p.p99) }
  }

  snapshot() {
    const m = this.market
    const positions = m ? [...this.book.positions.values()].map(p => {
      const st = m.get(p.symbol), mark = p.side > 0 ? (st.quote?.bid ?? st.last) : (st.quote?.ask ?? st.last)
      return { symbol: p.symbol, strategy: p.strategy, side: p.side > 0 ? 'long' : 'short', qty: p.qty, state: p.state, stop: p.stop, target: p.target,
        entry: p.entryQty ? +(p.entryNotional / p.entryQty).toFixed(4) : null, mark, unrealized: money(p.cashflow + p.side * p.qty * (mark ?? 0)), why: p.why }
    }) : []
    const realized = money(this.book.trades.reduce((a, t) => a + t.pnl, 0))
    return { mode: 'PAPER ONLY', now: this.now, session: this.session, regime: this.regime, cash: this.book.cash,
      equity: m ? money(this.book.equity(m)) : this.book.cash, realized, unrealized: money(positions.reduce((a, p) => a + p.unrealized, 0)),
      risk: { killed: this.risk.killed, dayHalt: this.risk.dayHalt, degraded: this.risk.degraded, rejections: this.risk.rejections, peakEquity: this.risk.peakEquity },
      health: { lastFeedAt: this.lastFeedAt, feedAgeMs: this.lastFeedAt ? this.now - this.lastFeedAt : null, ...this.stats },
      latency: this.latency(), positions, recentCandidates: this.candidates.slice(-50), trades: this.book.trades.slice(-200), days: this.days.slice(-60) }
  }
}
