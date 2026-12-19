# DayWatch Quant research report

Generated 2026-12-19T21:39:54.658Z. **Paper research only — no real orders.**

**Data:** recordings · fidelity bars · survivorship controlled: false

> ⚠️ Recorded universe was chosen at recording time; survivorship and selection bias are NOT controlled.

**Split:** development 2026-12-02 → 2026-12-16 (11 days, 5 warm-up days excluded) · lockbox 2026-12-17 → 2026-12-18 (2 days, sha256 218c04dd2b29…)
**Walk-forward:** 3 expanding folds, initial train 5 days, test 2 days, 6 out-of-sample days. Trials counted for deflation: 47.

## Verdict

**No strategy demonstrated a reliable edge. The system should remain inactive (no paper entries) until new hypotheses pass validation.**

| Strategy | OOS trades | Net bps/trade | 95% CI | Win | PF | DSR | Sensitivity + | Verdict |
|---|---:|---:|---|---:|---:|---:|---:|---|
| Opening-range breakout (`orb`) | 53 | -5.85 | [-9.72, -1.98] | 41.5% | 0.75 | n/a | 2/4 | **NO EDGE** |
| Intraday momentum (`momentum`) | 181 | -12.84 | [-14.98, -10.31] | 33.1% | 0.35 | n/a | 0/4 | **NO EDGE** |
| VWAP pullback in trend (`vwapPullback`) | 114 | -11.04 | [-13.26, -8.89] | 29.8% | 0.41 | n/a | 0/4 | **NO EDGE** |
| VWAP reversion (`vwapReversion`) | 379 | -15.78 | [n/a, n/a] | 17.9% | 0.23 | n/a | 0/4 | **NO EDGE** |
| Relative-volume anomaly (`rvolAnomaly`) | 1 | -37.18 | [n/a, n/a] | 0.0% | 0.00 | n/a | n/a | **INCONCLUSIVE** |
| Short-horizon mean reversion (`meanReversion`) | 61 | -13.25 | [-17.98, -8.52] | 29.5% | 0.22 | n/a | 0/3 | **NO EDGE** |
| Order-flow imbalance (`orderFlow`) | 0 | n/a | [n/a, n/a] | n/a | n/a | n/a | n/a | **NOT TESTED** |
| Relative strength vs market/sector (`relativeStrength`) | 7 | -19.66 | [n/a, n/a] | 28.6% | 0.33 | n/a | 0/1 | **INCONCLUSIVE** |
| Random-entry benchmark (`randomEntry`) | 108 | -17.03 | [-20.11, -13.96] | 22.2% | 0.22 | n/a | 0/4 | **BENCHMARK** |

Reasons:

- `orb`: only 53 out-of-sample trades (< 100); net expectancy -5.8 bps ≤ 0 after costs; 95% CI [-9.7, -2.0] bps includes or is below 0; deflated Sharpe not computable (too few trades or days); only 50% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `momentum`: net expectancy -12.8 bps ≤ 0 after costs; 95% CI [-15.0, -10.3] bps includes or is below 0; deflated Sharpe not computable (too few trades or days); only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `vwapPullback`: net expectancy -11.0 bps ≤ 0 after costs; 95% CI [-13.3, -8.9] bps includes or is below 0; deflated Sharpe not computable (too few trades or days); only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `vwapReversion`: net expectancy -15.8 bps ≤ 0 after costs; no confidence interval: fewer than 5 out-of-sample days with trades; deflated Sharpe not computable (too few trades or days); only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `rvolAnomaly`: only 1 out-of-sample trades (< 100); net expectancy -37.2 bps ≤ 0 after costs; no confidence interval: fewer than 5 out-of-sample days with trades; deflated Sharpe not computable (too few trades or days); only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `meanReversion`: only 61 out-of-sample trades (< 100); net expectancy -13.2 bps ≤ 0 after costs; 95% CI [-18.0, -8.5] bps includes or is below 0; deflated Sharpe not computable (too few trades or days); only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `orderFlow`: needs quotes and trades; this dataset has bars only
- `relativeStrength`: only 7 out-of-sample trades (< 100); net expectancy -19.7 bps ≤ 0 after costs; no confidence interval: fewer than 5 out-of-sample days with trades; deflated Sharpe not computable (too few trades or days); only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `randomEntry`: Null benchmark: expected to lose the round-trip cost

## Performance by regime (out-of-sample, net bps/trade)

| Strategy | trend-up | trend-down | range | volatile |
|---|---:|---:|---:|---:|
| `orb` | -11.8 (9) | -16.3 (17) | -6.6 (20) | 29.3 (7) |
| `momentum` | -17.7 (29) | -13.5 (71) | -6.7 (67) | -29.0 (14) |
| `vwapPullback` | -18.5 (22) | -7.4 (29) | -9.7 (59) | -16.0 (4) |
| `vwapReversion` | – | – | -15.8 (379) | – |
| `rvolAnomaly` | – | -37.2 (1) | – | – |
| `meanReversion` | -13.6 (4) | -8.9 (23) | -16.1 (34) | – |
| `orderFlow` | – | – | – | – |
| `relativeStrength` | -31.1 (5) | 8.9 (2) | – | – |
| `randomEntry` | -20.8 (20) | -15.9 (46) | -14.9 (36) | -25.6 (6) |

## Confidence gates and models (pooled real strategies, out-of-sample)

A gate is only useful if it raises net expectancy per trade; trading less is not an improvement by itself.

| Gate | Trades | Net bps/trade | 95% CI | Δ daily P&L vs ungated (95% CI) | AUC | Brier |
|---|---:|---:|---|---|---:|---:|
| all | 796 | -13.64 | [-16.52, -10.75] | 0 [0, 0] | n/a | n/a |
| heuristic | 251 | -13.46 | [-18.61, -8.30] | 1225 [973, 1476] | n/a | n/a |
| regime | 0 | n/a | [n/a, n/a] | 1777 [1402, 2151] | n/a | n/a |
| anomaly | 534 | -12.67 | [-15.70, -9.63] | 670 [446, 893] | n/a | n/a |
| logistic | 255 | -13.53 | [-18.38, -8.17] | 1212 [885, 1540] | 0.578 | 0.189 |
| gbdt | 295 | -12.41 | [-15.22, -9.71] | 1176 [933, 1418] | 0.551 | 0.193 |

AUC measures ranking of win/loss, not profitability: stop/target geometry alone predicts win probability. Only net expectancy decides.

## Feature importance (GBDT, last fold)

| Feature | Gain | | Feature | Permutation ΔAUC (OOS) |
|---|---:|---|---|---:|
| benchTrendZ | 390.7 | | heuristicScore | 0.0267 |
| benchVolRatio | 387.1 | | barRvol | 0.0218 |
| gapZ | 339.9 | | benchTrendZ | 0.0171 |
| rewardRisk | 334.3 | | rewardRisk | 0.0153 |
| rvolTod | 304.7 | | benchVolRatio | 0.0146 |
| relStrengthZ | 302.4 | | relStrengthZ | 0.0108 |
| stopBps | 280.8 | | strat_momentum | 0.0075 |
| minute | 277.2 | | stopBps | 0.0038 |
| heuristicScore | 256.4 | | rvolTod | 0.0030 |
| barRvol | 253.8 | | volRatio | 0.0025 |

## Walk-forward portfolio simulation (capital, risk limits, overlapping positions)

**ungatedAllStrategies:** 96 trades over 6 days · net P&L $-703.18 · expectancy $-7.32/trade · win 35.4% · PF 0.80 · Sharpe -5.74 · max DD 1.2% · Monte Carlo P(loss) 90.6% · 95th pct DD 1.5% · unresolved at close 0

Risk rejections: already-positioned 28, abnormal-symbol-volatility 2, max-positions 105, max-trades-symbol 7, size-zero-after-limits 3, max-trades-day 623

## Lockbox holdout

Status: **NOT SPENT**. No development-period candidate to confirm; holdout preserved for future hypotheses.

## Computation

Candidate pass: 0.8 s for 136,927 events. Local decision latency per event: p50 1.58 µs, p95 4.90 µs, p99 14.49 µs (computation only; excludes network, broker and exchange latency).

## Pass criteria

```json
{
  "minOosTrades": 100,
  "ciLevel": 0.95,
  "minDsr": 0.95,
  "minSensitivityPass": 0.75,
  "minRegimesPositive": 2,
  "minRegimeTrades": 30
}
```
