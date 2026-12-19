// Transaction-cost model. Every figure is an explicit, dated ASSUMPTION; override in config.
// - Commission: per share with a per-order minimum (broker dependent; many US retail brokers
//   charge $0 commission but are compensated through payment for order flow, which shows up as
//   worse execution — modelled here through slippage, not ignored).
// - SEC Section 31 fee on SALES: $20.60 per $1M from 2026-04-04 (SEC Fee Rate Advisory 2026-2);
//   $0.00 from 2025-05-14 to 2026-04-03; $27.80 per $1M before 2025-05-14.
// - FINRA Trading Activity Fee on SALES: $0.000195/share, max $9.79/trade from 2026-04-04
//   (FINRA Information Notice 2026-03-17); $0.000166/share, max $8.30 earlier.
//   A proposed Oct–Dec 2026 TAF pause (SR-FINRA-2026-021) is NOT assumed.
// - Short sales: borrow fee (annualised, easy-to-borrow default) charged pro rata for holding time.

export const COST_DEFAULTS = Object.freeze({
  commissionPerShare: 0.005, minimumCommission: 1, maxCommissionFraction: 0.01,
  slippageBps: 1, borrowFeeAnnual: 0.005
})

function secRate(ts) {
  if (ts >= Date.parse('2026-04-04T00:00:00-04:00')) return 20.60e-6
  if (ts >= Date.parse('2025-05-14T00:00:00-04:00')) return 0
  return 27.80e-6
}
function taf(ts) {
  return ts >= Date.parse('2026-04-04T00:00:00-04:00') ? { perShare: 0.000195, max: 9.79 } : { perShare: 0.000166, max: 8.30 }
}
const up = n => Math.ceil(n * 100 - 1e-7) / 100 + 0 // + 0 normalises -0

export class CostModel {
  constructor(cfg = {}) { this.cfg = { ...COST_DEFAULTS, ...cfg } }
  commission(qty, notional) {
    const c = this.cfg
    return qty > 0 ? Math.min(Math.max(c.minimumCommission, qty * c.commissionPerShare), notional * c.maxCommissionFraction) : 0
  }
  // Fees for one fill. side: 'buy' | 'sell'. Regulatory fees apply to sells (long exit or short entry).
  fees(side, qty, price, ts) {
    const notional = qty * price
    let f = this.commission(qty, notional)
    if (side === 'sell') {
      const t = taf(ts)
      f += up(notional * secRate(ts)) + Math.min(t.max, up(qty * t.perShare))
    }
    return up(f)
  }
  borrow(notional, holdMs) { return up(notional * this.cfg.borrowFeeAnnual * holdMs / (365 * 86_400_000)) }
  // Adverse slippage beyond the touch, in price units.
  slip(price, side) { const s = price * this.cfg.slippageBps / 10_000; return side === 'buy' ? s : -s }
}
