// Performance statistics and multiple-testing-aware significance.
import { mean, std, skewness, kurtosis, normCdf, normInv, rng, quantile } from '../util.mjs'

export function tradeStats(trades, pnlKey = 'pnl') {
  const p = trades.map(t => t[pnlKey]).filter(Number.isFinite)
  const wins = p.filter(x => x > 0), losses = p.filter(x => x < 0)
  const gw = wins.reduce((a, x) => a + x, 0), gl = -losses.reduce((a, x) => a + x, 0)
  const m = mean(p), s = std(p)
  return { n: p.length, total: p.reduce((a, x) => a + x, 0), expectancy: m, winRate: p.length ? wins.length / p.length : null,
    profitFactor: gl > 0 ? gw / gl : (gw > 0 ? Infinity : null), avgWin: wins.length ? gw / wins.length : null, avgLoss: losses.length ? -gl / losses.length : null,
    tStat: p.length > 2 && s > 0 ? m / (s / Math.sqrt(p.length)) : null }
}

// Daily series: returns fraction per day.
export function dailyStats(dailyReturns) {
  const r = dailyReturns, m = mean(r), s = std(r)
  const down = r.filter(x => x < 0), dd = Math.sqrt(down.reduce((a, x) => a + x * x, 0) / Math.max(1, r.length))
  let eq = 1, peak = 1, maxDD = 0
  for (const x of r) { eq *= 1 + x; peak = Math.max(peak, eq); maxDD = Math.max(maxDD, 1 - eq / peak) }
  return { days: r.length, totalReturn: eq - 1, meanDaily: m, volDaily: s, sharpe: s > 0 ? m / s * Math.sqrt(252) : null,
    sortino: dd > 0 ? m / dd * Math.sqrt(252) : null, maxDrawdown: maxDD, positiveDays: r.filter(x => x > 0).length / Math.max(1, r.length) }
}

// Probabilistic Sharpe Ratio (Bailey & López de Prado 2012), per-period SR.
export function psr(returns, srBenchmark = 0) {
  const n = returns.length; if (n < 10) return null
  const sr = mean(returns) / std(returns); if (!Number.isFinite(sr)) return null
  const g3 = skewness(returns), g4 = kurtosis(returns)
  const denom = Math.sqrt(Math.max(1e-12, 1 - g3 * sr + (g4 - 1) / 4 * sr * sr))
  return normCdf((sr - srBenchmark) * Math.sqrt(n - 1) / denom)
}
// Deflated Sharpe Ratio (Bailey & López de Prado 2014): PSR against the expected maximum SR of
// `trials` strategies under the null. Default srVariance = 1/(n-1), the sampling variance of a
// zero-mean SR estimate. (Cross-trial variance is NOT used by default: our trial set contains
// cost-dominated strategies with systematically negative SRs, which would inflate it and make the
// deflation meaninglessly strict; the cross-trial figure is still reported for transparency.)
export function deflatedSharpe(returns, trials, srVariance = null) {
  if (srVariance === null) srVariance = 1 / Math.max(1, returns.length - 1)
  if (trials < 2 || !(srVariance > 0)) return psr(returns, 0)
  const g = 0.5772156649, sd = Math.sqrt(srVariance)
  const sr0 = sd * ((1 - g) * normInv(1 - 1 / trials) + g * normInv(1 - 1 / (trials * Math.E)))
  return psr(returns, sr0)
}

// Stationary-ish block bootstrap over days (blocks keep within-week dependence). Returns CI of the mean.
export function bootstrapMean(values, { iters = 2000, block = 5, seed = 11, alpha = 0.05 } = {}) {
  const n = values.length; if (n < 5) return { lo: null, hi: null, pPositive: null }
  const r = rng(seed), means = new Float64Array(iters)
  for (let it = 0; it < iters; it++) {
    let s = 0, k = 0
    while (k < n) { const start = r.int(n); for (let b = 0; b < block && k < n; b++, k++) s += values[(start + b) % n] }
    means[it] = s / n
  }
  means.sort()
  return { lo: quantile(means, alpha / 2), hi: quantile(means, 1 - alpha / 2), pPositive: means.filter(x => x > 0).length / iters }
}

// Monte Carlo of the equity path from daily P&L: resampled paths -> distribution of outcome and drawdown.
export function monteCarlo(dailyPnl, { iters = 2000, block = 5, seed = 5, startEquity = 100_000 } = {}) {
  const n = dailyPnl.length; if (n < 5) return null
  const r = rng(seed), totals = [], dds = []
  for (let it = 0; it < iters; it++) {
    let eq = startEquity, peak = eq, dd = 0, k = 0
    while (k < n) { const s = r.int(n); for (let b = 0; b < block && k < n; b++, k++) { eq += dailyPnl[(s + b) % n]; peak = Math.max(peak, eq); dd = Math.max(dd, (peak - eq) / peak) } }
    totals.push(eq - startEquity); dds.push(dd)
  }
  totals.sort((a, b) => a - b); dds.sort((a, b) => a - b)
  return { iters, pnlP05: quantile(totals, 0.05), pnlP50: quantile(totals, 0.5), pnlP95: quantile(totals, 0.95), probLoss: totals.filter(x => x < 0).length / iters,
    maxDrawdownP50: quantile(dds, 0.5), maxDrawdownP95: quantile(dds, 0.95) }
}
