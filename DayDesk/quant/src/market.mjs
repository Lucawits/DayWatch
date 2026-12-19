// In-memory per-symbol market state. Updated incrementally on each event; never reads ahead.
import { MINUTE, Ring } from './util.mjs'

const CORR_WINDOW = 60

export class SymbolState {
  constructor(symbol, ctx = {}) {
    this.symbol = symbol
    this.ctx = ctx // prior-day context: prevClose, adv, atrDaily, volProfile (cumulative fraction by minute), baseVol
    this.quote = null // {bid, ask, bidSize, askSize, ts, receivedAt}
    this.lastTrade = null
    this.halted = false
    this.lastEventAt = null
    this.bars = [] // completed one-minute bars of the current session: {ts, open, high, low, close, volume, ofi, signedVolume}
    this.returns = new Ring(CORR_WINDOW) // 1-minute log returns for correlation / vol
    this.cumVolume = 0
    this.cumTurnover = 0
    this.dayOpen = null
    this.sessionHigh = -Infinity
    this.sessionLow = Infinity
    // Order-flow accumulators for the current minute (Cont, Kukanov & Stoikov 2014 style OFI).
    this.minuteOfi = 0
    this.minuteSigned = 0
    this.minuteTraded = 0
    this.tradedRing = new Ring(30)
    this.ofiRing = new Ring(30)
    this.signedRing = new Ring(30)
    this.quoteUpdates = 0
    this.gaps = 0
  }

  get vwap() { return this.cumVolume > 0 ? this.cumTurnover / this.cumVolume : null }
  get mid() { return this.quote ? (this.quote.bid + this.quote.ask) / 2 : (this.bars.length ? this.bars.at(-1).close : null) }
  get last() { return this.bars.length ? this.bars.at(-1).close : this.mid }
  spreadBps() { const q = this.quote; return q ? (q.ask - q.bid) / ((q.ask + q.bid) / 2) * 10_000 : null }
  quoteImbalance() { const q = this.quote; return q ? (q.bidSize - q.askSize) / (q.bidSize + q.askSize) : 0 }

  onQuote(q, receivedAt) {
    const prev = this.quote
    if (prev) {
      // OFI increment: change in bid-side demand minus change in ask-side supply.
      const eb = (q.bid >= prev.bid ? q.bidSize : 0) - (q.bid <= prev.bid ? prev.bidSize : 0)
      const ea = (q.ask <= prev.ask ? q.askSize : 0) - (q.ask >= prev.ask ? prev.askSize : 0)
      this.minuteOfi += eb - ea
    }
    this.quote = { bid: q.bid, ask: q.ask, bidSize: q.bidSize, askSize: q.askSize, ts: q.ts, receivedAt }
    this.quoteUpdates++
    this.lastEventAt = receivedAt
  }

  onTrade(t, receivedAt) {
    // Trade signing: quote rule (vs prevailing midpoint), tick rule fallback (Lee & Ready 1991).
    const mid = this.quote ? (this.quote.bid + this.quote.ask) / 2 : null
    let sign = 0
    if (mid !== null && t.price !== mid) sign = t.price > mid ? 1 : -1
    else if (this.lastTrade) sign = t.price > this.lastTrade.price ? 1 : t.price < this.lastTrade.price ? -1 : this.lastTrade.sign
    this.minuteSigned += sign * t.size
    this.minuteTraded += t.size
    this.lastTrade = { price: t.price, size: t.size, ts: t.ts, sign }
    this.lastEventAt = receivedAt
  }

  onBar(b, receivedAt) {
    const prev = this.bars.at(-1)
    if (prev && b.ts !== prev.ts + MINUTE) this.gaps++
    const bar = { ts: b.ts, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, ofi: this.minuteOfi, signedVolume: this.minuteSigned }
    this.bars.push(bar)
    if (this.dayOpen === null) this.dayOpen = b.open
    if (prev) this.returns.push(Math.log(b.close / prev.close))
    this.cumVolume += b.volume
    this.cumTurnover += b.volume * (b.high + b.low + b.close) / 3 // typical-price VWAP approximation
    this.sessionHigh = Math.max(this.sessionHigh, b.high)
    this.sessionLow = Math.min(this.sessionLow, b.low)
    this.ofiRing.push(this.minuteOfi); this.signedRing.push(this.minuteSigned); this.tradedRing.push(this.minuteTraded)
    this.minuteOfi = 0; this.minuteSigned = 0; this.minuteTraded = 0
    this.lastEventAt = receivedAt
    return bar
  }

  // --- derived features (all causal) ---
  rangeOf(n) { // high/low of the first n bars (opening range)
    if (this.bars.length < n) return null
    let hi = -Infinity, lo = Infinity
    for (let i = 0; i < n; i++) { hi = Math.max(hi, this.bars[i].high); lo = Math.min(lo, this.bars[i].low) }
    return { high: hi, low: lo }
  }
  realizedVol(n = 30) { // per-minute log-return std over the last n returns
    const k = Math.min(n, this.returns.length); if (k < 5) return null
    let s = 0, ss = 0
    for (let i = 0; i < k; i++) { const r = this.returns.last(i); s += r; ss += r * r }
    const m = s / k
    return Math.sqrt(Math.max(0, ss / k - m * m) * k / (k - 1))
  }
  ret(n) { const b = this.bars; return b.length > n ? Math.log(b.at(-1).close / b.at(-1 - n).close) : null }
  retSinceOpen() { return this.dayOpen && this.bars.length ? Math.log(this.bars.at(-1).close / this.dayOpen) : null }
  // Relative volume versus the same time of day on prior sessions (not vs. earlier minutes today).
  rvolTimeOfDay() {
    const p = this.ctx.volProfile, adv = this.ctx.adv, k = this.bars.length
    if (!p || !adv || !k || k > p.length) return null
    const expected = p[k - 1] * adv
    return expected > 0 ? this.cumVolume / expected : null
  }
  barRvol(n = 20) { // last bar volume vs mean of previous n bars
    const b = this.bars; if (b.length < n + 1) return null
    let s = 0; for (let i = b.length - 1 - n; i < b.length - 1; i++) s += b[i].volume
    return s > 0 ? b.at(-1).volume / (s / n) : null
  }
  atr(n = 14) {
    const b = this.bars; if (b.length < n + 1) return null
    let s = 0
    for (let i = b.length - n; i < b.length; i++) s += Math.max(b[i].high - b[i].low, Math.abs(b[i].high - b[i - 1].close), Math.abs(b[i].low - b[i - 1].close))
    return s / n
  }
  ofiNorm(n = 5) { // recent OFI scaled by mean displayed depth
    const k = Math.min(n, this.ofiRing.length); if (!k || !this.quote) return 0
    let s = 0; for (let i = 0; i < k; i++) s += this.ofiRing.last(i)
    const depth = (this.quote.bidSize + this.quote.askSize) / 2
    return depth > 0 ? s / (depth * k) : 0
  }
  signedFlow(n = 5) {
    const k = Math.min(n, this.signedRing.length); if (!k) return 0
    let s = 0, v = 0
    // normalised by OBSERVED trade volume (feeds such as IEX see only a subset of consolidated volume)
    for (let i = 0; i < k; i++) { s += this.signedRing.last(i); v += this.tradedRing.last(i) }
    return v > 0 ? s / v : 0
  }
  gap() { return this.ctx.prevClose && this.dayOpen ? Math.log(this.dayOpen / this.ctx.prevClose) : null }
}

export class MarketState {
  constructor(symbols, contexts = {}) {
    this.symbols = new Map(symbols.map(s => [s, new SymbolState(s, contexts[s] || {})]))
    this.lastEventAt = null
  }
  get(s) { return this.symbols.get(s) }
  // Return correlation of two symbols' recent 1-minute returns (NaN if insufficient history).
  corr(a, b) {
    const x = this.get(a)?.returns, y = this.get(b)?.returns
    if (!x || !y) return NaN
    const n = Math.min(x.length, y.length); if (n < 20) return NaN
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0
    for (let i = 0; i < n; i++) { const u = x.last(i), v = y.last(i); sx += u; sy += v; sxx += u * u; syy += v * v; sxy += u * v }
    const cov = sxy - sx * sy / n, vx = sxx - sx * sx / n, vy = syy - sy * sy / n
    return vx > 0 && vy > 0 ? cov / Math.sqrt(vx * vy) : NaN
  }
}
