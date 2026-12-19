// Market regime classification from the benchmark's own intraday path plus prior-day context.
// Rule-based on purpose: transparent, few parameters, and evaluated like any other component.
export const REGIMES = ['trend-up', 'trend-down', 'range', 'volatile', 'unknown']

export function classifyRegime(bench, { volatileRatio = 1.8, trendZ = 1.0, minBars = 15 } = {}) {
  if (!bench || bench.bars.length < minBars) return { regime: 'unknown', volRatio: null, trendZ: null }
  const rv = bench.realizedVol(30)
  const base = bench.ctx.baseVol // prior-session median per-minute vol (point-in-time)
  const volRatio = rv && base ? rv / base : null
  const r = bench.retSinceOpen()
  const n = bench.bars.length
  const sigma = (base || rv || 0) * Math.sqrt(n)
  const z = sigma > 0 ? r / sigma : 0
  let regime = 'range'
  if (volRatio !== null && volRatio >= volatileRatio) regime = 'volatile'
  else if (z >= trendZ) regime = 'trend-up'
  else if (z <= -trendZ) regime = 'trend-down'
  return { regime, volRatio, trendZ: z }
}
