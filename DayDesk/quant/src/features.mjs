// Feature vector for each candidate, computed ONLY from state available at decision time.
import { REGIMES } from './regime.mjs'
import { STRATEGIES } from './strategies/index.mjs'

const STRATEGY_IDS = Object.keys(STRATEGIES)
export const FEATURE_NAMES = [
  'side', 'minute', 'retOpenZ', 'vwapDevAtr', 'rvolTod', 'barRvol', 'volRatio', 'spreadBps', 'ofi', 'signedFlow',
  'quoteImbalance', 'relStrengthZ', 'benchTrendZ', 'benchVolRatio', 'gapZ', 'stopBps', 'rewardRisk', 'heuristicScore',
  ...STRATEGY_IDS.map(s => 'strat_' + s), ...REGIMES.map(r => 'regime_' + r)
]

const f = (x, d = 0) => (x === null || x === undefined || !Number.isFinite(x) ? d : x)

export function candidateFeatures(st, c, ctx) {
  const b = st.bars.at(-1), atr = st.atr(14), base = st.ctx.baseVol, n = st.bars.length
  const r0 = st.retSinceOpen(), rb = ctx.bench?.retSinceOpen()
  const sigmaDay = base ? base * Math.sqrt(Math.max(1, n)) : null
  const v = [
    c.side, n,
    f(sigmaDay ? c.side * r0 / sigmaDay : 0),
    f(atr && st.vwap ? c.side * (b.close - st.vwap) / atr : 0),
    f(st.rvolTimeOfDay(), 1), f(st.barRvol(20), 1),
    f(base ? st.realizedVol(30) / base : 1, 1),
    f(st.spreadBps(), 0),
    f(c.side * st.ofiNorm(5)), f(c.side * st.signedFlow(5)), f(c.side * st.quoteImbalance()),
    f(sigmaDay && rb !== null && rb !== undefined ? c.side * (r0 - (st.ctx.beta ?? 1) * rb) / sigmaDay : 0),
    f(c.side * (ctx.regime.trendZ ?? 0)), f(ctx.regime.volRatio, 1),
    f(st.ctx.atrDailyFrac && st.gap() !== null ? c.side * st.gap() / st.ctx.atrDailyFrac : 0),
    f(Math.abs(b.close - c.stop) / b.close * 1e4),
    f(Math.abs(c.target - b.close) / Math.max(1e-9, Math.abs(b.close - c.stop))),
    f(c.score, 0.5),
    ...STRATEGY_IDS.map(s => (s === c.strategy ? 1 : 0)), ...REGIMES.map(r => (r === ctx.regime.regime ? 1 : 0))
  ]
  return v
}
