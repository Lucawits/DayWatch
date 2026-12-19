// Research pipeline: candidate generation -> walk-forward evaluation of gates and models ->
// robustness (sensitivity, Monte Carlo, deflated Sharpe) -> verdicts -> optional single-shot
// lockbox holdout. Designed to say "no edge" whenever the evidence does not clear the bar.
import { createHash } from 'node:crypto'
import { runBacktest } from '../backtest.mjs'
import { Gate, ScheduledGate } from '../gate.mjs'
import { FEATURE_NAMES } from '../features.mjs'
import { STRATEGIES, SENSITIVE } from '../strategies/index.mjs'
import { fitLogistic, fitGBDT, fitAnomaly, auc, brier, permutationImportance } from '../ml/models.mjs'
import { tradeStats, dailyStats, deflatedSharpe, bootstrapMean, monteCarlo } from './stats.mjs'
import { mean, std, variance } from '../util.mjs'

export const CRITERIA = Object.freeze({
  minOosTrades: 100,          // per strategy, out-of-sample
  ciLevel: 0.95,              // day-block bootstrap CI of mean net bps must exclude 0
  minDsr: 0.95,               // deflated Sharpe probability
  minSensitivityPass: 0.75,   // share of parameter perturbations with positive net expectancy
  minRegimesPositive: 2,      // regimes (≥ 30 trades each) with positive net expectancy
  minRegimeTrades: 30
})

const ALL_STRATEGIES = Object.keys(STRATEGIES)
const byDay = (cands) => { const m = new Map(); for (const c of cands) { if (!m.has(c.day)) m.set(c.day, []); m.get(c.day).push(c) } return m }
const net = c => c.outcome.netBps
const withOutcome = cands => cands.filter(c => c.outcome && Number.isFinite(c.outcome.netBps))

function summarize(cands, days, notional) {
  const s = tradeStats(cands.map(c => ({ pnl: net(c) })))
  const perDay = days.map(d => cands.filter(c => c.day === d).reduce((a, c) => a + c.outcome.pnl, 0))
  const perDayBps = days.map(d => { const x = cands.filter(c => c.day === d); return x.length ? mean(x.map(net)) : 0 })
  const ci = bootstrapMean(cands.length ? dayClusteredMeans(cands) : [], {})
  return { trades: s.n, meanNetBps: s.expectancy, winRate: s.winRate, profitFactor: s.profitFactor, tStat: s.tStat,
    ci95NetBps: [ci.lo, ci.hi], pPositive: ci.pPositive, totalPnlPerNotional: perDay.reduce((a, x) => a + x, 0), notional,
    daily: dailyStats(perDay.map(x => x / (notional * 10))), _perDay: perDay, _perDayBps: perDayBps }
}
// Trades on the same day are correlated; bootstrap over day-level sums of per-trade bps, scaled back.
function dayClusteredMeans(cands) {
  const m = byDay(cands), out = []
  const n = cands.length, k = m.size
  for (const xs of m.values()) out.push(xs.reduce((a, c) => a + net(c), 0) * k / n)
  return out
}

function chooseThreshold(scores, outcomes, minN = 30) {
  // Pick a cut on VALIDATION data only. Candidate cuts are score quantiles; 'no filter' is included.
  const sorted = [...scores].sort((a, b) => a - b), cuts = [-Infinity, ...[0.25, 0.5, 0.75].map(q => sorted[Math.floor(q * (sorted.length - 1))])]
  let best = { cut: -Infinity, value: -Infinity }
  for (const cut of cuts) {
    const sel = outcomes.filter((_, i) => scores[i] >= cut)
    if (sel.length < minN) continue
    const v = mean(sel)
    if (v > best.value) best = { cut, value: v }
  }
  return best.cut
}

function trainGates(train, { seed = 1 } = {}) {
  const cands = withOutcome(train)
  if (cands.length < 200) return null
  const days = [...new Set(cands.map(c => c.day))].sort()
  const cutDay = days[Math.floor(days.length * 0.75)]
  const fit = cands.filter(c => c.day < cutDay), val = cands.filter(c => c.day >= cutDay)
  const X = cands.map(c => c.x), y = cands.map(c => (c.outcome.pnl > 0 ? 1 : 0))
  const Xf = fit.map(c => c.x), yf = fit.map(c => (c.outcome.pnl > 0 ? 1 : 0))
  const gates = { all: new Gate({ mode: 'all' }) }
  gates.heuristic = new Gate({ mode: 'heuristic', threshold: chooseThreshold(val.map(c => c.score), val.map(net)) })
  // regime table: enable (strategy, regime) cells with positive training expectancy and t > 1
  const table = {}
  for (const s of ALL_STRATEGIES) {
    table[s] = []
    for (const r of ['trend-up', 'trend-down', 'range', 'volatile', 'unknown']) {
      const xs = cands.filter(c => c.strategy === s && c.regime === r).map(net)
      if (xs.length >= 20 && mean(xs) / (std(xs) / Math.sqrt(xs.length)) > 1) table[s].push(r)
    }
  }
  gates.regime = new Gate({ mode: 'all', regimeTable: table })
  gates.anomaly = new Gate({ mode: 'all', anomaly: fitAnomaly(X), anomalyMax: 8 })
  const models = {}
  if (fit.length >= 150 && val.length >= 50 && new Set(yf).size === 2) {
    for (const [name, fitter] of [['logistic', fitLogistic], ['gbdt', (a, b) => fitGBDT(a, b, { seed })]]) {
      const vm = fitter(Xf, yf)
      const thr = chooseThreshold(val.map(c => vm.predict(c.x)), val.map(net))
      const full = fitter(X, y) // refit on all training days; threshold chosen on validation only
      models[name] = full
      gates[name] = new Gate({ mode: 'model', model: full, threshold: thr })
    }
  }
  return { gates, models, table }
}

export async function research({ dataset, holdoutFrac = 0.2, warmupDays = 10, trainDays = 60, testDays = 20, notional = 10_000, runtime = {},
  sensitivity = true, finalHoldout = false, lockboxLedger = { entries: [] }, allowLockboxReuse = false, log = () => {} }) {
  const sessions = dataset.sessions.map(s => s.date)
  const usable = sessions.slice(warmupDays)
  const nHold = Math.max(1, Math.floor(usable.length * holdoutFrac))
  const dev = usable.slice(0, usable.length - nHold), holdout = usable.slice(usable.length - nHold)
  const lockbox = { dates: [holdout[0], holdout.at(-1)], count: holdout.length, sha256: createHash('sha256').update(JSON.stringify({ holdout, source: dataset.meta.source, seed: dataset.meta.seed, edge: dataset.meta.edge, files: dataset.meta.files })).digest('hex') }
  const report = { generatedAt: new Date().toISOString(), dataset: dataset.meta, criteria: CRITERIA, split: { warmupDays, dev: [dev[0], dev.at(-1), dev.length], lockbox },
    assumptions: [], strategies: {}, gates: {}, portfolio: {}, trials: 0 }
  const rtBase = { trackCandidates: true, shadowNotional: notional, ...runtime }

  log(`candidate pass over ${dev.length} development days`)
  const t0 = Date.now()
  const base = await runBacktest({ dataset, runtime: { ...rtBase, gate: { mode: 'all' } }, tradeDates: dev, warmupDays })
  report.timing = { candidatePassSec: (Date.now() - t0) / 1000, events: base.stats.events, latency: base.latency() }
  const cands = withOutcome(base.candidates)
  report.candidateCount = cands.length
  const devDays = [...new Set(base.days.map(d => d.date))].sort()

  // ---- walk-forward (expanding window) over candidates ----
  const folds = []
  for (let i = trainDays; i < devDays.length; i += testDays) folds.push({ train: devDays.slice(0, i), test: devDays.slice(i, i + testDays) })
  report.walkForward = { folds: folds.length, trainDaysInitial: trainDays, testDays, oosDays: folds.reduce((a, f) => a + f.test.length, 0) }
  const oos = {}, scheduled = {}, modelEval = { logistic: { p: [], y: [] }, gbdt: { p: [], y: [] } }
  let lastModels = null, lastTest = null
  for (const [k, f] of folds.entries()) {
    const trS = new Set(f.train), teS = new Set(f.test)
    const trainSet = cands.filter(c => trS.has(c.day)), testSet = cands.filter(c => teS.has(c.day))
    const g = trainGates(trainSet, { seed: k + 1 })
    log(`fold ${k + 1}/${folds.length}: train ${trainSet.length} test ${testSet.length}`)
    if (!g) continue
    for (const [name, gate] of Object.entries(g.gates)) {
      (oos[name] ??= []).push(...testSet.filter(c => gate.decide(c, c.x).accept))
      scheduled[name] ??= new Map(); for (const d of f.test) scheduled[name].set(d, gate)
    }
    for (const name of ['logistic', 'gbdt']) if (g.models[name]) for (const c of testSet) { modelEval[name].p.push(g.models[name].predict(c.x)); modelEval[name].y.push(c.outcome.pnl > 0 ? 1 : 0) }
    lastModels = g.models; lastTest = testSet
  }
  const oosDays = folds.flatMap(f => f.test)
  const oosAll = oos.all || []
  const oosSet = new Set(oosDays)

  // ---- per-strategy evaluation on ungated OOS candidates (no selection involved) ----
  const strategyIds = [...new Set(cands.map(c => c.strategy))]
  const trialSharpes = []
  for (const s of ALL_STRATEGIES) {
    const xs = oosAll.filter(c => c.strategy === s)
    const sum = summarize(xs, oosDays, notional)
    const regimes = {}
    for (const r of ['trend-up', 'trend-down', 'range', 'volatile', 'unknown']) {
      const rr = xs.filter(c => c.regime === r)
      if (rr.length) regimes[r] = { trades: rr.length, meanNetBps: mean(rr.map(net)) }
    }
    report.strategies[s] = { name: STRATEGIES[s].name, hypothesis: STRATEGIES[s].hypothesis, benchmark: !!STRATEGIES[s].benchmark,
      inDevCandidates: cands.filter(c => c.strategy === s).length, oos: strip(sum), regimes, exitReasons: countBy(xs, c => c.outcome.reason) }
    if (xs.length > 10) trialSharpes.push(mean(sum._perDay) / (std(sum._perDay) || Infinity))
    report.strategies[s]._perDay = sum._perDay
  }
  // ---- gates (pooled across non-benchmark strategies), paired vs ungated per day ----
  const real = c => !STRATEGIES[c.strategy].benchmark
  const ungated = summarize(oosAll.filter(real), oosDays, notional)
  for (const [name, sel] of Object.entries(oos)) {
    const sum = summarize(sel.filter(real), oosDays, notional)
    const diff = sum._perDay.map((x, i) => x - ungated._perDay[i])
    const ci = bootstrapMean(diff, {})
    report.gates[name] = { ...strip(sum), deltaDailyPnlVsUngated: { mean: mean(diff), ci95: [ci.lo, ci.hi] } }
    if (sel.length > 10) trialSharpes.push(mean(sum._perDay) / (std(sum._perDay) || Infinity))
  }
  for (const name of ['logistic', 'gbdt']) {
    const e = modelEval[name]
    if (e.p.length) report.gates[name] = { ...(report.gates[name] || {}), oosAuc: auc(e.p, e.y), oosBrier: brier(e.p, e.y), baseRate: mean(e.y) }
  }
  if (lastModels?.gbdt && lastTest?.length > 50) {
    report.featureImportance = {
      gbdtGain: lastModels.gbdt.importance().map((v, j) => ({ feature: FEATURE_NAMES[j], gain: v })).sort((a, b) => b.gain - a.gain).slice(0, 12),
      permutationLastFold: permutationImportance(lastModels.gbdt, lastTest.map(c => c.x), lastTest.map(c => (c.outcome.pnl > 0 ? 1 : 0)), FEATURE_NAMES).slice(0, 12)
    }
  }

  // ---- parameter sensitivity: each perturbation re-runs the candidate pass (dev days only) ----
  const sens = {}
  if (sensitivity) {
    for (const idx of [0, 1]) for (const mult of [0.7, 1.3]) {
      const overrides = {}
      for (const s of ALL_STRATEGIES) {
        const key = SENSITIVE[s]?.[idx]; if (!key) continue
        let v = STRATEGIES[s].params[key] * mult
        if (Number.isInteger(STRATEGIES[s].params[key])) v = Math.max(1, Math.round(v))
        overrides[s] = { [key]: v }
      }
      log(`sensitivity pass: parameter #${idx + 1} × ${mult}`)
      const rt = await runBacktest({ dataset, runtime: { ...rtBase, gate: { mode: 'all' }, strategyOverrides: overrides }, tradeDates: dev, warmupDays })
      const cs = withOutcome(rt.candidates)
      for (const s of ALL_STRATEGIES) {
        const xs = cs.filter(c => c.strategy === s && oosSet.has(c.day))
        ;(sens[s] ??= []).push({ param: SENSITIVE[s]?.[idx], mult, trades: xs.length, meanNetBps: xs.length ? mean(xs.map(net)) : null })
      }
      report.trials += ALL_STRATEGIES.length
    }
  }
  // ---- deflated Sharpe and verdicts ----
  report.trials += trialSharpes.length
  const srVar = variance(trialSharpes.filter(Number.isFinite))
  for (const s of ALL_STRATEGIES) {
    const r = report.strategies[s], pd = r._perDay; delete r._perDay
    r.sensitivity = sens[s] || []
    r.dsr = r.oos.trades > 10 ? deflatedSharpe(pd, Math.max(2, report.trials)) : null
    r.monteCarlo = r.oos.trades > 10 ? monteCarlo(pd, { startEquity: notional * 10 }) : null
    r.verdict = STRATEGIES[s].requiresQuotes && dataset.meta.fidelity === 'bars'
      ? { status: 'NOT TESTED', reasons: ['needs quotes and trades; this dataset has bars only'] }
      : verdict(r)
  }
  report.srVarianceAcrossTrials = srVar // reported only; see deflatedSharpe()

  // ---- walk-forward PORTFOLIO simulation (risk limits, capital, overlapping positions) ----
  const passing = ALL_STRATEGIES.filter(s => report.strategies[s].verdict.status === 'CANDIDATE')
  const realIds = ALL_STRATEGIES.filter(s => !STRATEGIES[s].benchmark)
  log('portfolio walk-forward: all real strategies, ungated')
  report.portfolio.ungatedAllStrategies = await portfolio(dataset, { ...runtime, strategies: realIds, gate: { mode: 'all' } }, oosDays, warmupDays)
  if (passing.length) {
    log(`portfolio walk-forward: validated strategies ${passing.join(', ')}`)
    report.portfolio.validatedOnly = await portfolio(dataset, { ...runtime, strategies: passing, gate: { mode: 'all' } }, oosDays, warmupDays)
    // A gate earns its place only if it raises per-trade net expectancy above the ungated pool AND its
    // own selection is significantly positive. (Merely trading less is not an improvement.)
    const bestGate = Object.entries(report.gates).filter(([n, g]) => n !== 'all' && scheduled[n] && g.trades >= CRITERIA.minOosTrades &&
      g.meanNetBps > (report.gates.all?.meanNetBps ?? 0) && g.ci95NetBps?.[0] > 0).sort((a, b) => b[1].meanNetBps - a[1].meanNetBps)[0]
    if (bestGate) report.portfolio.validatedWithGate = { gate: bestGate[0], ...(await portfolio(dataset, { ...runtime, strategies: passing, gate: new ScheduledGate(scheduled[bestGate[0]]) }, oosDays, warmupDays)) }
  }
  report.recommendation = passing.length
    ? `Strategies ${passing.join(', ')} cleared every development-period criterion. Next: single-shot lockbox holdout, then ≥ 20 forward paper sessions in shadow mode, then explicit human approval.`
    : 'No strategy demonstrated a reliable edge. The system should remain inactive (no paper entries) until new hypotheses pass validation.'

  // ---- lockbox ----
  if (finalHoldout) {
    if (!passing.length) report.holdout = { status: 'NOT SPENT', reason: 'No development-period candidate to confirm; holdout preserved for future hypotheses.' }
    else {
      log(`LOCKBOX: one-time evaluation of ${passing.join(', ')} on ${holdout.length} untouched days`)
      const frozen = { strategies: passing, params: Object.fromEntries(passing.map(s => [s, STRATEGIES[s].params])), runtime }
      const hash = createHash('sha256').update(JSON.stringify(frozen)).digest('hex')
      // A lockbox may be opened once. Re-opening it for a different configuration turns it into a
      // tuning set; refuse unless explicitly overridden, and then label the result as biased.
      const prior = lockboxLedger.entries.filter(e => e.lockboxSha256 === lockbox.sha256)
      const reused = prior.some(e => e.configSha256 !== hash)
      if (reused && !allowLockboxReuse) throw new Error('This lockbox was already spent on a different configuration. Use a new holdout period (or --allow-lockbox-reuse, which marks results as biased).')
      lockboxLedger.entries.push({ at: new Date().toISOString(), lockboxSha256: lockbox.sha256, configSha256: hash, strategies: passing })
      const rt = await runBacktest({ dataset, runtime: { ...rtBase, gate: { mode: 'all' }, strategies: passing }, tradeDates: holdout, warmupDays })
      const hc = withOutcome(rt.candidates)
      report.holdout = { status: reused ? 'SPENT (REUSED — BIASED)' : 'SPENT', configSha256: hash, lockboxSha256: lockbox.sha256, perStrategy: {} }
      for (const s of passing) {
        const xs = hc.filter(c => c.strategy === s)
        const sum = summarize(xs, holdout, notional)
        report.holdout.perStrategy[s] = { ...strip(sum), confirmed: sum.trades >= 30 && sum.meanNetBps > 0 && sum.ci95NetBps[0] > 0 }
      }
      report.holdout.portfolio = summarizeRuntime(rt)
    }
  } else report.holdout = { status: 'NOT EVALUATED', reason: 'Run with --final-holdout once, with a frozen configuration.' }
  return report
}

function verdict(r) {
  const c = CRITERIA, o = r.oos, reasons = []
  if (r.benchmark) return { status: 'BENCHMARK', reasons: ['Null benchmark: expected to lose the round-trip cost'] }
  if (o.trades < c.minOosTrades) reasons.push(`only ${o.trades} out-of-sample trades (< ${c.minOosTrades})`)
  if (!(o.meanNetBps > 0)) reasons.push(`net expectancy ${fmt(o.meanNetBps)} bps ≤ 0 after costs`)
  if (o.ci95NetBps[0] === null) reasons.push('no confidence interval: fewer than 5 out-of-sample days with trades')
  else if (!(o.ci95NetBps[0] > 0)) reasons.push(`95% CI [${fmt(o.ci95NetBps[0])}, ${fmt(o.ci95NetBps[1])}] bps includes or is below 0`)
  if (r.dsr === null) reasons.push('deflated Sharpe not computable (too few trades or days)')
  else if (!(r.dsr >= c.minDsr)) reasons.push(`deflated Sharpe probability ${fmt(r.dsr, 3)} < ${c.minDsr}`)
  const sp = r.sensitivity.filter(x => x.trades >= 20)
  const pass = sp.length ? sp.filter(x => x.meanNetBps > 0).length / sp.length : 0
  if (pass < c.minSensitivityPass) reasons.push(`only ${Math.round(pass * 100)}% of parameter perturbations profitable`)
  const posRegimes = Object.values(r.regimes).filter(x => x.trades >= c.minRegimeTrades && x.meanNetBps > 0).length
  if (posRegimes < c.minRegimesPositive) reasons.push(`positive in ${posRegimes} regime(s) with ≥ ${c.minRegimeTrades} trades`)
  // "NO EDGE" is a claim, so it needs evidence: a CI wholly below zero, or a full-size sample that loses.
  // Small negative samples stay INCONCLUSIVE.
  const fatal = (o.ci95NetBps[1] !== null && o.ci95NetBps[1] < 0) || (o.trades >= c.minOosTrades && !(o.meanNetBps > 0))
  return { status: reasons.length === 0 ? 'CANDIDATE' : fatal ? 'NO EDGE' : 'INCONCLUSIVE', reasons }
}

async function portfolio(dataset, runtime, days, warmupDays) {
  const rt = await runBacktest({ dataset, runtime, tradeDates: days, warmupDays })
  return summarizeRuntime(rt)
}
export function summarizeRuntime(rt) {
  const daily = rt.days.map(d => d.pnl / d.startEquity)
  const ts = tradeStats(rt.book.trades)
  return { days: rt.days.length, trades: ts.n, netPnl: ts.total, expectancyPerTrade: ts.expectancy, winRate: ts.winRate, profitFactor: ts.profitFactor,
    ...dailyStats(daily), monteCarlo: monteCarlo(rt.days.map(d => d.pnl)), unresolvedAtClose: rt.days.reduce((a, d) => a + d.unresolved.length, 0),
    riskRejections: rt.risk.rejections, latency: rt.latency(), byStrategy: Object.fromEntries([...new Set(rt.book.trades.map(t => t.strategy))].map(s => [s, tradeStats(rt.book.trades.filter(t => t.strategy === s))])) }
}

const fmt = (x, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? 'n/a' : x.toFixed(d))
function strip(s) { const o = { ...s }; delete o._perDay; delete o._perDayBps; return o }
function countBy(xs, f) { const m = {}; for (const x of xs) { const k = f(x); m[k] = (m[k] || 0) + 1 } return m }
