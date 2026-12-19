// Simulated execution ("paper broker"). There is NO brokerage connection in this module or anywhere
// in DayWatch Quant: fills are computed locally from observed market data.
//
// Fill rules (conservative by construction):
//  quote mode – an order becomes active orderLatencyMs after the decision and then trades only
//    against the quote prevailing at that moment or later. Buys pay the ask, sells receive the bid,
//    plus adverse slippage. Each quote update supplies at most participation × displayed size, so
//    large orders fill partially over several quotes or expire partially filled. No fills while halted.
//  bar mode (no quote data) – an order fills inside the first bar whose interval ends after the
//    order becomes active, at the worse of the open and the bar's typical price, plus an assumed
//    half spread and slippage, limited to barParticipation × bar volume. Stops trigger on the bar's
//    range and fill at the worse of stop and open; when stop and target are both inside one bar the
//    stop is assumed to have traded first.
import { MINUTE, money } from './util.mjs'

export const EXEC_DEFAULTS = Object.freeze({
  maxQuoteAgeMs: 15_000, orderLatencyMs: 150, // decision -> simulated venue arrival (network + broker), not computation
  orderTimeoutMs: 10_000, participation: 1, barParticipation: 0.02, barHalfSpreadBps: 3,
  maxChaseBps: 10, closePenaltyBps: 25, exitRetryMs: 2_000
})


export class Book {
  // verify: function(order) -> boolean supplied by the risk manager. Entry orders without a valid
  // risk approval are refused. Only research shadow books pass verify === 'research-shadow'.
  constructor({ costs, exec = {}, startingCash, verify, mode = 'quotes', name = 'main', onTrade = () => {} }) {
    if (typeof verify !== 'function' && verify !== 'research-shadow') throw new Error('Book requires a risk verifier')
    this.costs = costs; this.x = { ...EXEC_DEFAULTS, ...exec }; this.verify = verify; this.mode = mode; this.name = name
    this.cash = startingCash; this.startingCash = startingCash
    this.positions = new Map(); this.orders = new Map(); this.trades = []; this.onTrade = onTrade
    this.log = []
    this.rejectedOrders = 0
    this.nextId = 1 // per-book ids keep runs reproducible
  }

  note(type, details) { this.log.push({ type, ...details }); if (this.log.length > 2000) this.log.splice(0, 1000) }

  openPositionFor(symbol) { for (const p of this.positions.values()) if (p.symbol === symbol) return p; return null }

  submitEntry(intent, approval, now) {
    if (this.verify !== 'research-shadow' && !this.verify(approval)) { this.rejectedOrders++; throw new Error('Unapproved order refused by book') }
    const qty = approval?.qty ?? intent.qty
    if (!Number.isSafeInteger(qty) || qty < 1) throw new Error('Invalid order quantity')
    const pos = { id: this.nextId++, symbol: intent.symbol, side: intent.side, strategy: intent.strategy, intentQty: qty, qty: 0, entryQty: 0,
      cashflow: 0, fees: 0, entryNotional: 0, exitNotional: 0, exitQty: 0, stop: intent.stop, target: intent.target, risk: intent.risk,
      holdUntil: null, holdMs: intent.holdMin * MINUTE, state: 'opening', createdAt: now, openedAt: null, exitReason: null,
      why: intent.why, score: intent.score, confidence: intent.confidence, regime: intent.regime, features: intent.features, signalPrice: intent.price }
    this.positions.set(pos.id, pos)
    const ref = intent.price
    const limit = intent.side > 0 ? ref * (1 + this.x.maxChaseBps / 1e4) : ref * (1 - this.x.maxChaseBps / 1e4)
    pos.entryOrder = this.#order(pos, intent.side > 0 ? 'buy' : 'sell', qty, limit, 'entry', now)
    return pos
  }

  #order(pos, side, qty, limit, purpose, now) {
    const o = { id: this.nextId++, posId: pos.id, symbol: pos.symbol, side, qty, filled: 0, limit, purpose,
      createdAt: now, activeAt: now + this.x.orderLatencyMs, expiresAt: now + this.x.orderLatencyMs + this.x.orderTimeoutMs, active: false }
    this.orders.set(o.id, o)
    return o
  }

  requestExit(pos, reason, now) {
    if (pos.state === 'closed' || pos.exitOrder) return
    if (pos.entryOrder) { this.orders.delete(pos.entryOrder.id); pos.entryOrder = null; if (pos.qty === 0) return this.#close(pos, now, 'entry-unfilled') }
    pos.exitReason = pos.exitReason || reason
    pos.state = 'closing'
    pos.exitOrder = this.#order(pos, pos.side > 0 ? 'sell' : 'buy', pos.qty, null, 'exit', now)
  }

  #fill(o, qty, price, now) {
    const pos = this.positions.get(o.posId)
    const fee = this.costs.fees(o.side, qty, price, now)
    const flow = (o.side === 'buy' ? -1 : 1) * qty * price - fee
    this.cash = money(this.cash + flow)
    pos.cashflow += flow; pos.fees += fee
    o.filled += qty
    if (o.purpose === 'entry') {
      pos.qty += qty; pos.entryQty += qty; pos.entryNotional += qty * price
      if (pos.openedAt === null) { pos.openedAt = now; pos.openedBar = this.currentBarTs ?? null; pos.holdUntil = now + pos.holdMs; pos.state = 'open' }
    } else { pos.qty -= qty; pos.exitQty += qty; pos.exitNotional += qty * price }
    this.note('fill', { at: now, symbol: o.symbol, side: o.side, qty, price, purpose: o.purpose })
    if (o.filled >= o.qty) {
      this.orders.delete(o.id)
      if (o.purpose === 'entry') pos.entryOrder = null
      else { pos.exitOrder = null; if (pos.qty === 0) this.#close(pos, now, pos.exitReason) }
    }
  }

  #close(pos, now, reason) {
    pos.state = 'closed'; this.positions.delete(pos.id)
    if (pos.entryQty === 0) { this.note('entry-unfilled', { at: now, symbol: pos.symbol, strategy: pos.strategy }); return }
    if (pos.side < 0) { const b = this.costs.borrow(pos.entryNotional, now - pos.openedAt); pos.cashflow -= b; pos.fees += b; this.cash = money(this.cash - b) }
    const entry = pos.entryNotional / pos.entryQty, exit = pos.exitNotional / pos.exitQty
    const trade = { id: pos.id, strategy: pos.strategy, symbol: pos.symbol, side: pos.side > 0 ? 'long' : 'short', qty: pos.entryQty,
      requestedQty: pos.intentQty, entry: +entry.toFixed(4), exit: +exit.toFixed(4), openedAt: pos.openedAt, closedAt: now,
      fees: money(pos.fees), pnl: money(pos.cashflow), r: pos.risk ? pos.cashflow / (pos.entryQty * pos.risk) : null,
      reason, why: pos.why, score: pos.score, confidence: pos.confidence, regime: pos.regime, features: pos.features,
      slippageVsSignalBps: pos.signalPrice ? pos.side * (entry - pos.signalPrice) / pos.signalPrice * 1e4 : null }
    this.trades.push(trade); this.onTrade(trade)
  }

  // Orders reaching the venue trade against the quote prevailing at arrival (quote mode).
  activate(now, market) {
    for (const o of this.orders.values()) {
      if (o.active || o.activeAt > now || now >= o.expiresAt) continue
      o.active = true
      if (this.mode === 'quotes') { const st = market.get(o.symbol); if (st?.quote) this.#match(o, st, now) }
    }
  }

  #match(o, st, now) {
    if (st.halted || !o.active || now >= o.expiresAt) return
    const q = st.quote
    if (!q || !Number.isSafeInteger(q.ts) || !Number.isSafeInteger(q.receivedAt) ||
        q.ts > now || q.receivedAt > now || now-q.ts > this.x.maxQuoteAgeMs || now-q.receivedAt > this.x.maxQuoteAgeMs) return
    const buy = o.side === 'buy'
    const touch = buy ? q.ask : q.bid
    if (o.limit !== null && (buy ? touch > o.limit : touch < o.limit)) return
    const avail = Math.floor((buy ? q.askSize : q.bidSize) * this.x.participation)
    const qty = Math.min(o.qty - o.filled, avail)
    if (qty < 1) return
    this.#fill(o, qty, +(touch + this.costs.slip(touch, o.side)).toFixed(4), now)
  }

  onQuote(st, now) {
    for (const o of [...this.orders.values()]) if (o.symbol === st.symbol && o.active) this.#match(o, st, now)
    if (st.halted) return
    const q = st.quote
    for (const p of this.positions.values()) {
      if (p.symbol !== st.symbol || p.state !== 'open') continue
      const mark = p.side > 0 ? q.bid : q.ask
      if (p.side * (mark - p.stop) <= 0) this.requestExit(p, 'stop', now)
      else if (p.side * (mark - p.target) >= 0) this.requestExit(p, 'target', now)
    }
  }

  onBar(st, bar, now) {
    if (this.mode !== 'bars' || st.halted) return
    const half = bar.open * this.x.barHalfSpreadBps / 1e4
    // stop/target first for positions opened before this bar
    for (const p of this.positions.values()) {
      if (p.symbol !== st.symbol || p.state !== 'open' || p.openedAt === null || (p.openedBar ?? Infinity) >= bar.ts) continue
      const stopHit = p.side > 0 ? bar.low <= p.stop : bar.high >= p.stop
      const tgtHit = p.side > 0 ? bar.high > p.target : bar.low < p.target
      if (stopHit || tgtHit) {
        const px = stopHit ? (p.side > 0 ? Math.min(p.stop, bar.open) - half : Math.max(p.stop, bar.open) + half) : p.target
        const side = p.side > 0 ? 'sell' : 'buy'
        p.exitReason = stopHit ? 'stop' : 'target'
        if (p.entryOrder) { this.orders.delete(p.entryOrder.id); p.entryOrder = null }
        if (p.exitOrder) { this.orders.delete(p.exitOrder.id); p.exitOrder = null }
        const o = this.#order(p, side, p.qty, null, 'exit', now); o.active = true
        const qty = Math.min(p.qty, Math.max(1, Math.floor(bar.volume * this.x.barParticipation)))
        this.#fill(o, qty, +(px + this.costs.slip(px, side)).toFixed(4), now)
        if (o.filled < o.qty) { p.state = 'closing'; p.exitOrder = o }
      }
    }
    this.currentBarTs = bar.ts
    for (const o of [...this.orders.values()]) {
      if (o.symbol !== st.symbol || bar.ts + MINUTE <= o.activeAt || bar.ts + MINUTE <= o.createdAt) continue
      o.active = true
      const typical = (bar.high + bar.low + bar.close) / 3
      const buy = o.side === 'buy'
      const px = buy ? Math.max(bar.open, typical) + half : Math.min(bar.open, typical) - half
      if (o.limit !== null && (buy ? px > o.limit : px < o.limit)) continue
      const qty = Math.min(o.qty - o.filled, Math.floor(bar.volume * this.x.barParticipation))
      if (qty >= 1) this.#fill(o, qty, +(px + this.costs.slip(px, o.side)).toFixed(4), now)
    }
    this.currentBarTs = null
  }

  // Expiry, time exits and exit retries.
  onClock(now) {
    for (const o of [...this.orders.values()]) {
      if (now < o.expiresAt) continue
      this.orders.delete(o.id)
      const p = this.positions.get(o.posId); if (!p) continue
      if (o.purpose === 'entry') {
        p.entryOrder = null
        if (p.qty === 0) this.#close(p, now, 'entry-unfilled')
        else this.note('partial-entry', { at: now, symbol: p.symbol, filled: p.qty, requested: p.intentQty })
      } else { p.exitOrder = null; p.state = 'open'; this.requestExit(p, p.exitReason, now) } // retry the remainder
    }
    for (const p of this.positions.values()) if (p.state === 'open' && p.holdUntil !== null && now >= p.holdUntil) this.requestExit(p, 'time', now)
  }

  exitAll(reason, now) { for (const p of [...this.positions.values()]) this.requestExit(p, reason, now) }

  // Unresolved at the close: we never hold overnight in simulation. Liquidate at the last observed
  // touch with an explicit penalty and flag it, so the cost of failing to exit is visible.
  forceCloseUnresolved(market, now) {
    const flagged = []
    for (const p of [...this.positions.values()]) {
      for (const id of [p.entryOrder?.id, p.exitOrder?.id]) if (id) this.orders.delete(id)
      p.entryOrder = p.exitOrder = null
      if (p.qty === 0) { this.#close(p, now, 'entry-unfilled'); continue }
      const st = market.get(p.symbol)
      const touch = p.side > 0 ? (st.quote?.bid ?? st.last) : (st.quote?.ask ?? st.last)
      const px = +(touch * (1 - p.side * this.x.closePenaltyBps / 1e4)).toFixed(4)
      const o = { id: this.nextId++, posId: p.id, symbol: p.symbol, side: p.side > 0 ? 'sell' : 'buy', qty: p.qty, filled: 0, limit: null, purpose: 'exit' }
      this.orders.set(o.id, o)
      p.exitReason = 'unresolved-at-close'
      this.#fill(o, p.qty, px, now)
      flagged.push(p.symbol)
    }
    return flagged
  }

  markValue(market) {
    let v = 0
    for (const p of this.positions.values()) {
      if (!p.qty) continue
      const st = market.get(p.symbol)
      const px = p.side > 0 ? (st.quote?.bid ?? st.last) : (st.quote?.ask ?? st.last)
      v += p.side * p.qty * px
    }
    return v
  }
  equity(market) { return this.cash + this.markValue(market) }
  grossExposure(market) {
    let g = 0
    for (const p of this.positions.values()) g += (p.qty || p.intentQty) * (market.get(p.symbol).last ?? 0)
    return g
  }
  checkIntegrity() {
    if (!Number.isFinite(this.cash)) return 'cash-not-finite'
    for (const p of this.positions.values()) if (!Number.isSafeInteger(p.qty) || p.qty < 0) return 'invalid-position-quantity'
    for (const o of this.orders.values()) if (o.filled > o.qty) return 'overfilled-order'
    return null
  }
}
