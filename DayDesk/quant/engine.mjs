// Deterministic, quote-driven PAPER simulator. No brokerage order API exists here.
import { performance } from 'node:perf_hooks'
import { CostModel } from './src/costs.mjs'

const regulatory = new CostModel({ commissionPerShare: 0, minimumCommission: 0 })

export const DEFAULTS = Object.freeze({
  startingCash: 10_000, riskPerTrade: 10, dailyLossLimit: 50,
  maxPositionValue: 1_000, maxPositions: 2, maxTrades: 6,
  minPrice: 5, maxSpreadFraction: .001, relativeVolume: 1.25,
  minOpeningDollarVolume: 250_000, openingMinutes: 30,
  entryMinutes: 150, flattenMinutes: 5, maxHoldMinutes: 60,
  quoteAgeMs: 5_000, barDelayMs: 8_000, orderTimeoutMs: 5_000,
  maxChaseFraction: .001, maxStopFraction: .03, rewardRisk: 2,
  slippageBps: 2, commissionPerShare: .005, minimumCommission: 1,
  // Extra estimated fees, not a promise about a particular brokerage.
  extraFeePerShare: .001
})

const positive = n => Number.isFinite(n) && n > 0
const whole = n => Number.isSafeInteger(n) && n > 0
const money = n => Math.round((n + Number.EPSILON) * 100) / 100
const priceUp = n => Math.ceil(n * 10_000 - 1e-8) / 10_000
const priceDown = n => Math.floor(n * 10_000 + 1e-8) / 10_000
const feeUp = n => Math.ceil(n * 100 - 1e-8) / 100
const validSymbol = s => typeof s === 'string' && /^[A-Z][A-Z0-9.-]{0,9}$/.test(s)

export function validateConfig(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('config must be an object')
  for (const key of Object.keys(input)) if (!Object.hasOwn(DEFAULTS,key)) throw new Error(`Unknown config: ${key}`)
  const c = { ...DEFAULTS, ...input }
  for (const [k,v] of Object.entries(c)) if (!positive(v)) throw new Error(`Invalid config: ${k}`)
  for (const k of ['maxPositions','maxTrades','openingMinutes','entryMinutes','flattenMinutes','maxHoldMinutes']) {
    if (!whole(c[k])) throw new Error(`Expected a positive integer: ${k}`)
  }
  if (c.openingMinutes < 6 || c.entryMinutes <= c.openingMinutes || c.maxPositionValue > c.startingCash ||
      c.dailyLossLimit > c.startingCash || c.riskPerTrade > c.dailyLossLimit ||
      c.maxSpreadFraction >= 1 || c.maxStopFraction >= 1 || c.maxChaseFraction >= 1 || c.slippageBps >= 10000) {
    throw new Error('Inconsistent risk/strategy configuration')
  }
  return Object.freeze(c)
}

export function validateSession(s) {
  if (!s || !Number.isSafeInteger(s.open) || !Number.isSafeInteger(s.close) ||
      s.close <= s.open || s.close - s.open > 7 * 60 * 60_000 || s.open % 60_000 || s.close % 60_000) {
    throw new Error('Expected a regular exchange session with UTC millisecond minute boundaries')
  }
  return Object.freeze({open:s.open, close:s.close})
}

export function validateUniverse(symbols) {
  if (!Array.isArray(symbols) || !symbols.length || symbols.length > 200 || symbols.some(s => !validSymbol(s)) || new Set(symbols).size !== symbols.length) {
    throw new Error('Universe must contain 1–200 unique uppercase US equity symbols')
  }
  return [...symbols]
}

const fresh = (q, now, maxAge) => q && q.ts <= now && now - q.ts <= maxAge
const stateFor = () => ({lastBar:null, quote:null, openingHigh:0, openingDollarVolume:0,
  bars:0, totalVolume:0, totalTurnover:0, previousClose:null,
  recentVolumes:[], recentLows:[], invalid:false, attempted:false})

export class PaperEngine {
  constructor({symbols, session, config={}}) {
    this.cfg = validateConfig(config)
    this.session = validateSession(session)
    this.symbols = validateUniverse(symbols)
    this.states = new Map(this.symbols.map(s => [s,stateFor()]))
    this.positions = new Map()
    this.pending = new Map()
    this.cash = this.cfg.startingCash
    // Deliberately do not recycle same-session sale proceeds (cash-only simulation).
    this.spendable = this.cash
    this.realized = 0
    this.peakEquity = this.cash
    this.maxDrawdownUSD = 0
    this.trades = []
    this.events = []
    this.latencies = []
    this.now = this.session.open - 1
    this.haltReason = null
    this.malformed = 0
    this.entryCutoff = Math.min(this.session.open + this.cfg.entryMinutes * 60_000, this.flattenAt)
    this.entered = 0
  }

  get flattenAt() { return this.session.close - this.cfg.flattenMinutes * 60_000 }
  fee(qty) { return feeUp(Math.max(this.cfg.minimumCommission, qty*this.cfg.commissionPerShare) + qty*this.cfg.extraFeePerShare) }
  // Fix (audit): sales also pay SEC Section 31 and FINRA TAF fees, previously omitted.
  sellFee(qty, price) { return feeUp(this.fee(qty) + regulatory.fees('sell', qty, price, this.now)) }
  buyPrice(ask) { return priceUp(ask * (1 + this.cfg.slippageBps / 10_000)) }
  sellPrice(bid) { return Math.max(0, priceDown(bid * (1 - this.cfg.slippageBps / 10_000))) }

  log(type, details={}) {
    this.events.push({type, at:this.now, ...details})
    // Bounded in-memory diagnostic buffer, with completed trades retained separately.
    if (this.events.length > 1000) this.events.shift()
  }

  halt(reason) {
    if (!this.haltReason) { this.haltReason = String(reason); this.log('halt',{reason:this.haltReason}) }
    this.pending.clear()
  }

  // No fabricated liquidation: open positions exit only on a fresh subsequent quote.
  markToMarket() {
    let value=0, stale=false
    for (const [symbol,p] of this.positions) {
      const q=this.states.get(symbol).quote
      if (!fresh(q,this.now,this.cfg.quoteAgeMs)) stale=true
      value+=q ? this.sellPrice(q.bid)*p.qty-this.sellFee(p.qty,this.sellPrice(q.bid)) : 0
    }
    return {equity:money(this.cash+value), stale}
  }

  clock(now) {
    if (!Number.isSafeInteger(now)) throw new TypeError('Invalid clock')
    if (now < this.now) return false
    this.now=now
    for (const [symbol,o] of this.pending) if (now>=o.expires || now>=this.entryCutoff) {
      this.pending.delete(symbol); this.log('entry-expired',{symbol})
    }
    if (now>=this.flattenAt) this.pending.clear()
    if (now>=this.session.close) { this.halt('session-closed'); return true }
    const mark=this.markToMarket()
    if (mark.stale) this.halt('stale-position-quote')
    else {
      this.peakEquity=Math.max(this.peakEquity,mark.equity)
      this.maxDrawdownUSD=Math.max(this.maxDrawdownUSD,money(this.peakEquity-mark.equity))
      if (mark.equity-this.cfg.startingCash <= -this.cfg.dailyLossLimit) this.halt('daily-loss-limit')
    }
    return true
  }

  // receipt time drives replay and live decisions; exchange time may never be in the future.
  ingest(e, receivedAt) {
    const started=performance.now()
    try {
      if (!Number.isSafeInteger(receivedAt) || receivedAt<this.now) { this.malformed++; return false }
      if (!e || !this.states.has(e.symbol) || !Number.isSafeInteger(e.ts) || e.ts>receivedAt) {
        this.malformed++; this.clock(receivedAt); return false
      }
      this.clock(receivedAt)
      if (e.ts<this.session.open || receivedAt>=this.session.close) return false
      const s=this.states.get(e.symbol)
      if (e.type==='quote') return this.quote(e,s)
      if (e.type==='bar') return this.bar(e,s)
      this.malformed++; return false
    } finally {
      this.latencies.push(performance.now()-started)
      if (this.latencies.length>4096) this.latencies.shift()
    }
  }

  quote(q,s) {
    if (![q.bid,q.ask,q.bidSize,q.askSize].every(positive) || q.ask<q.bid ||
        this.now-q.ts>this.cfg.quoteAgeMs || (s.quote && q.ts<=s.quote.ts)) {
      this.malformed++; return false
    }
    s.quote={...q}
    // Evaluate current exposure against the newly arrived bid, not the previous quote.
    this.clock(this.now)
    const p=this.positions.get(q.symbol)
    if (p) {
      const reason=this.haltReason || (this.now>=this.flattenAt ? 'end-of-session' :
        this.now-p.openedAt>=this.cfg.maxHoldMinutes*60_000 ? 'time-exit' :
        q.bid<=p.stop ? 'stop' : q.bid>=p.target ? 'target' : null)
      if (reason) this.exit(q,p,reason)
      // Never re-enter the same symbol on an exit event.
      return true
    }
    const o=this.pending.get(q.symbol)
    if (!o || this.haltReason || this.now>=this.entryCutoff || this.now>=o.expires || q.ts<=o.signalAt || q.ts<o.createdAt) return true
    // Consume signal on its first fresh, causal quote. A rejected fill is not a trade.
    this.pending.delete(q.symbol)
    const price=this.buyPrice(q.ask)
    if (price<this.cfg.minPrice || q.bid<=o.breakout || price>o.maxEntry || price<=o.stop || (price-o.stop)/price>this.cfg.maxStopFraction || !this.narrow(q)) {
      this.log('entry-rejected',{symbol:q.symbol,reason:'price-or-spread'}); return true
    }
    if (this.entered>=this.cfg.maxTrades || this.positions.size>=this.cfg.maxPositions) return true
    const riskPerShare=price-this.sellPrice(o.stop)
    // Re-size at actual simulated execution price, including estimated entry and stop-exit fees.
    let qty=Math.min(Math.floor(this.cfg.maxPositionValue/price),Math.floor(this.spendable/price),
      Math.floor(this.cfg.riskPerTrade/riskPerShare),Math.floor(q.askSize))
    while (qty>0 && (qty*riskPerShare+this.fee(qty)+this.sellFee(qty,o.stop)>this.cfg.riskPerTrade || qty*price+this.fee(qty)>this.spendable)) qty--
    if (qty<1) { this.log('entry-rejected',{symbol:q.symbol,reason:'budget-or-liquidity'}); return true }
    const fee=this.fee(qty), cost=money(price*qty+fee)
    this.cash=money(this.cash-cost); this.spendable=money(this.spendable-cost)
    this.entered++
    const position={symbol:q.symbol,qty,entry:price,entryFee:fee,entryCost:cost,stop:o.stop,
      target:priceUp(price+this.cfg.rewardRisk*(price-o.stop)),openedAt:this.now}
    this.positions.set(q.symbol,position); this.log('entry',{...position})
    this.clock(this.now)
    return true
  }

  narrow(q) { return (q.ask-q.bid)/((q.ask+q.bid)/2) <= this.cfg.maxSpreadFraction }

  bar(b,s) {
    const close=b.ts+60_000
    if (b.ts%60_000 || close>this.now || this.now-close>this.cfg.barDelayMs ||
        ![b.open,b.high,b.low,b.close,b.volume].every(positive) || b.high<Math.max(b.open,b.close,b.low) || b.low>Math.min(b.open,b.close)) {
      this.malformed++; return false
    }
    if (s.lastBar!==null && b.ts<=s.lastBar) return false // duplicates and late updates are not replayed
    const expected=s.lastBar===null ? this.session.open : s.lastBar+60_000
    if (b.ts!==expected) { s.invalid=true; this.pending.delete(b.symbol); this.log('bar-gap',{symbol:b.symbol}) }
    s.lastBar=b.ts; s.bars++
    const turnover=(b.high+b.low+b.close)/3*b.volume
    s.totalTurnover+=turnover; s.totalVolume+=b.volume
    const openingEnd=this.session.open+this.cfg.openingMinutes*60_000
    if (b.ts<openingEnd) { s.openingHigh=Math.max(s.openingHigh,b.high); s.openingDollarVolume+=turnover }
    const avg=s.recentVolumes.length===6 ? s.recentVolumes.reduce((a,v)=>a+v,0)/6 : Infinity
    const vwap=s.totalTurnover/s.totalVolume
    if (!this.haltReason && !s.invalid && !s.attempted && !this.positions.has(b.symbol) &&
        this.entered+this.pending.size<this.cfg.maxTrades && this.positions.size+this.pending.size<this.cfg.maxPositions &&
        b.ts>=openingEnd && this.now<this.entryCutoff && s.bars>this.cfg.openingMinutes &&
        s.openingDollarVolume>=this.cfg.minOpeningDollarVolume && b.close>=this.cfg.minPrice &&
        b.close>s.openingHigh && s.previousClose<=s.openingHigh && b.close>vwap && b.volume>=avg*this.cfg.relativeVolume &&
        fresh(s.quote,this.now,this.cfg.quoteAgeMs) && this.narrow(s.quote)) {
      const stop=priceDown(Math.min(b.close*.995,b.low,...s.recentLows))
      if (stop>0 && b.close>stop && (b.close-stop)/b.close<=this.cfg.maxStopFraction) {
        const maxEntry=priceUp(b.close*(1+this.cfg.maxChaseFraction))
        s.attempted=true
        this.pending.set(b.symbol,{signalAt:close,createdAt:this.now,expires:this.now+this.cfg.orderTimeoutMs,stop,maxEntry,breakout:s.openingHigh})
        this.log('signal',{symbol:b.symbol,barClose:b.close,stop,maxEntry,vwap,relativeVolume:b.volume/avg})
      }
    }
    s.previousClose=b.close
    s.recentVolumes.push(b.volume); if (s.recentVolumes.length>6) s.recentVolumes.shift()
    s.recentLows.push(b.low); if (s.recentLows.length>2) s.recentLows.shift()
    return true
  }

  exit(q,p,reason) {
    // US quote sizes are in shares (Alpaca changelog: CTA/UTP sizes in shares from 2025-11-03; earlier
    // data was in round lots, for which the raw count is a conservative lower bound).
    // If displayed liquidity is insufficient, do not pretend that a full fill occurred. This v1 engine
    // halts instead; partial fills are modelled in src/execution.mjs (v2 runtime).
    if (q.bidSize<p.qty) { this.halt('insufficient-exit-liquidity'); return false }
    const price=this.sellPrice(q.bid), fee=this.sellFee(p.qty,price)
    const proceeds=money(price*p.qty-fee), pnl=money(proceeds-p.entryCost)
    this.cash=money(this.cash+proceeds); this.realized=money(this.realized+pnl)
    this.positions.delete(q.symbol)
    const trade={...p,exit:price,exitFee:fee,closedAt:this.now,reason,pnl}
    this.trades.push(trade); this.log('exit',trade)
    this.clock(this.now)
    return true
  }

  snapshot() {
    const l=[...this.latencies].sort((a,b)=>a-b), pct=p=>l.length ? Number(l[Math.min(l.length-1,Math.ceil(l.length*p)-1)].toFixed(4)) : null
    const mark=this.markToMarket()
    const wins=this.trades.filter(t=>t.pnl>0).length
    return {mode:'PAPER ONLY', now:this.now, session:this.session, symbols:this.symbols.length,
      state:this.haltReason?'HALTED':this.now<this.session.open?'WAITING':this.now>=this.flattenAt?'EXIT ONLY':'ACTIVE',
      haltReason:this.haltReason, cashUSD:this.cash, spendableUSD:this.spendable, realizedNetPnlUSD:this.realized,
      indicativeEquityUSD:mark.equity, staleMark:mark.stale, confirmedFlat:this.positions.size===0,maxDrawdownUSD:this.maxDrawdownUSD,
      positions:[...this.positions.values()], pending:[...this.pending.keys()], trades:this.trades.length,
      winRate:this.trades.length?wins/this.trades.length:null, netExpectancyUSD:this.trades.length?money(this.realized/this.trades.length):null,
      malformedOrStaleEvents:this.malformed, localDecisionMs:{samples:l.length,p50:pct(.5),p95:pct(.95),p99:pct(.99)},
      recentEvents:this.events.slice(-20)}
  }
}
