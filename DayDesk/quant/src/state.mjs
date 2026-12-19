// Builds the dashboard/monitoring document from runtimes. Read-only view: nothing here can trade.
import { tradeStats, dailyStats } from './research/stats.mjs'

function downsample(curve, max = 1500) {
  if (curve.length <= max) return curve
  const step = curve.length / max, out = []
  for (let i = 0; i < max; i++) out.push(curve[Math.floor(i * step)])
  out.push(curve.at(-1)); return out
}

export function bookView(rt, { name, role }) {
  const snap = rt.snapshot()
  const trades = rt.book.trades
  const ts = tradeStats(trades)
  const daily = rt.days.map(d => d.pnl / d.startEquity)
  // intraday Sharpe/DD from the equity curve when fewer than 5 sessions exist
  const ds = dailyStats(daily.length >= 5 ? daily : stepReturns(rt.equityCurve))
  const byStrategy = {}
  for (const s of new Set([...trades.map(t => t.strategy), ...rt.strategies.map(s => s.id)])) {
    const x = trades.filter(t => t.strategy === s), st = tradeStats(x)
    byStrategy[s] = { trades: st.n, net: st.total, expectancy: st.expectancy, winRate: st.winRate, profitFactor: st.profitFactor }
  }
  const rejected = snap.recentCandidates.filter(c => !c.accepted)
  return { name, role, strategies: rt.strategies.map(s => s.id), gate: rt.gate.mode ?? 'scheduled',
    equity: snap.equity, cash: snap.cash, realized: snap.realized, unrealized: snap.unrealized, startingCash: rt.book.startingCash,
    metrics: { trades: ts.n, winRate: ts.winRate, profitFactor: ts.profitFactor, expectancy: ts.expectancy, sharpe: ds.sharpe, sharpeBasis: daily.length >= 5 ? 'daily' : 'intraday-minute (not annualisable; indicative only)', maxDrawdown: ds.maxDrawdown, tStat: ts.tStat },
    equityCurve: downsample(rt.equityCurve), positions: snap.positions, signals: snap.recentCandidates.slice(-40).reverse(),
    rejectedCount: rejected.length, trades: trades.slice(-100).reverse().map(t => ({ ...t, features: undefined })), byStrategy,
    risk: snap.risk, regime: snap.regime, health: snap.health, latency: snap.latency, days: snap.days }
}
function stepReturns(curve) {
  const r = []
  for (let i = 1; i < curve.length; i++) if (curve[i - 1][1] > 0) r.push(curve[i][1] / curve[i - 1][1] - 1)
  return r
}

export function dashboardState({ mode, source, books, research = null, warnings = [] }) {
  return { schema: 1, generatedAt: Date.now(), mode: 'PAPER ONLY', runMode: mode, source, warnings, books, research }
}
