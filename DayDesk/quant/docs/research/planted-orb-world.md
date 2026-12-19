# DayWatch Quant research report

Generated 2026-12-19T21:24:08.758Z. **Paper research only — no real orders.**

**Data:** synthetic (planted effect: {"type":"orb","bpsPerMin":2,"minutes":30}) · fidelity quotes+trades+bars · survivorship controlled: true

> ⚠️ SYNTHETIC DATA: validates the research machinery only; says nothing about real-market profitability.

**Split:** development 2024-01-17 → 2024-10-22 (194 days, 10 warm-up days excluded) · lockbox 2024-10-23 → 2024-12-31 (48 days, sha256 b3f352b831ea…)
**Walk-forward:** 7 expanding folds, initial train 60 days, test 20 days, 134 out-of-sample days. Trials counted for deflation: 51.

## Verdict

**Strategies orb cleared every development-period criterion. Next: single-shot lockbox holdout, then ≥ 20 forward paper sessions in shadow mode, then explicit human approval.**

| Strategy | OOS trades | Net bps/trade | 95% CI | Win | PF | DSR | Sensitivity + | Verdict |
|---|---:|---:|---|---:|---:|---:|---:|---|
| Opening-range breakout (`orb`) | 1294 | 7.56 | [5.63, 9.61] | 60.4% | 1.68 | 1.000 | 4/4 | **CANDIDATE** |
| Intraday momentum (`momentum`) | 5533 | -1.68 | [-2.67, -0.69] | 43.6% | 0.88 | 0.000 | 0/4 | **NO EDGE** |
| VWAP pullback in trend (`vwapPullback`) | 1659 | -6.07 | [-7.41, -4.71] | 35.1% | 0.62 | 0.000 | 0/4 | **NO EDGE** |
| VWAP reversion (`vwapReversion`) | 10420 | -7.75 | [-8.41, -7.09] | 23.9% | 0.53 | 0.000 | 0/4 | **NO EDGE** |
| Relative-volume anomaly (`rvolAnomaly`) | 13 | 12.86 | [-6.75, 33.21] | 53.8% | 2.17 | 0.079 | 1/1 | **INCONCLUSIVE** |
| Short-horizon mean reversion (`meanReversion`) | 823 | -9.63 | [-11.16, -8.07] | 28.2% | 0.39 | 0.000 | 0/3 | **NO EDGE** |
| Order-flow imbalance (`orderFlow`) | 21026 | -6.47 | [-6.75, -6.19] | 38.9% | 0.49 | 0.000 | 0/4 | **NO EDGE** |
| Relative strength vs market/sector (`relativeStrength`) | 286 | -4.08 | [-7.73, -0.52] | 40.2% | 0.75 | 0.000 | 0/4 | **NO EDGE** |
| Random-entry benchmark (`randomEntry`) | 1931 | -6.75 | [-7.89, -5.62] | 34.7% | 0.59 | 0.000 | 0/4 | **BENCHMARK** |

Reasons:

- `momentum`: net expectancy -1.7 bps ≤ 0 after costs; 95% CI [-2.7, -0.7] bps includes or is below 0; deflated Sharpe probability 0.000 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `vwapPullback`: net expectancy -6.1 bps ≤ 0 after costs; 95% CI [-7.4, -4.7] bps includes or is below 0; deflated Sharpe probability 0.000 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `vwapReversion`: net expectancy -7.8 bps ≤ 0 after costs; 95% CI [-8.4, -7.1] bps includes or is below 0; deflated Sharpe probability 0.000 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `rvolAnomaly`: only 13 out-of-sample trades (< 100); 95% CI [-6.8, 33.2] bps includes or is below 0; deflated Sharpe probability 0.079 < 0.95; positive in 0 regime(s) with ≥ 30 trades
- `meanReversion`: net expectancy -9.6 bps ≤ 0 after costs; 95% CI [-11.2, -8.1] bps includes or is below 0; deflated Sharpe probability 0.000 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `orderFlow`: net expectancy -6.5 bps ≤ 0 after costs; 95% CI [-6.8, -6.2] bps includes or is below 0; deflated Sharpe probability 0.000 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `relativeStrength`: net expectancy -4.1 bps ≤ 0 after costs; 95% CI [-7.7, -0.5] bps includes or is below 0; deflated Sharpe probability 0.000 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `randomEntry`: Null benchmark: expected to lose the round-trip cost

## Performance by regime (out-of-sample, net bps/trade)

| Strategy | trend-up | trend-down | range | volatile |
|---|---:|---:|---:|---:|
| `orb` | 9.2 (218) | 12.0 (229) | 6.1 (661) | 5.1 (186) |
| `momentum` | -0.5 (993) | -0.3 (1044) | -2.6 (2993) | -1.5 (503) |
| `vwapPullback` | -7.6 (237) | -5.4 (205) | -6.3 (1024) | -3.9 (193) |
| `vwapReversion` | – | – | -7.8 (10420) | – |
| `rvolAnomaly` | -21.6 (1) | 21.4 (3) | 8.1 (8) | 59.7 (1) |
| `meanReversion` | -10.1 (151) | -11.3 (180) | -8.9 (492) | – |
| `orderFlow` | -6.7 (3459) | -6.4 (3389) | -6.5 (11799) | -6.2 (2291) |
| `relativeStrength` | -5.4 (168) | -2.2 (118) | – | – |
| `randomEntry` | -6.6 (325) | -3.6 (294) | -8.0 (1116) | -4.4 (196) |

## Confidence gates and models (pooled real strategies, out-of-sample)

A gate is only useful if it raises net expectancy per trade; trading less is not an improvement by itself.

| Gate | Trades | Net bps/trade | 95% CI | Δ daily P&L vs ungated (95% CI) | AUC | Brier |
|---|---:|---:|---|---|---:|---:|
| all | 41054 | -5.73 | [-6.04, -5.41] | 0 [0, 0] | n/a | n/a |
| heuristic | 33462 | -5.83 | [-6.80, -4.81] | 291 [121, 482] | n/a | n/a |
| regime | 1277 | 6.51 | [4.50, 8.47] | 1782 [1693, 1872] | n/a | n/a |
| anomaly | 23521 | -4.80 | [-5.16, -4.44] | 893 [803, 977] | n/a | n/a |
| logistic | 10485 | -1.61 | [-2.34, -0.93] | 1599 [1521, 1675] | 0.601 | 0.223 |
| gbdt | 10159 | -1.10 | [-1.86, -0.38] | 1641 [1564, 1715] | 0.611 | 0.221 |

AUC measures ranking of win/loss, not profitability: stop/target geometry alone predicts win probability. Only net expectancy decides.

## Feature importance (GBDT, last fold)

| Feature | Gain | | Feature | Permutation ΔAUC (OOS) |
|---|---:|---|---|---:|
| rewardRisk | 8702.4 | | vwapDevAtr | 0.0293 |
| minute | 5443.1 | | minute | 0.0250 |
| vwapDevAtr | 4114.2 | | rewardRisk | 0.0182 |
| strat_vwapReversion | 1911.5 | | retOpenZ | 0.0026 |
| strat_orb | 1304.5 | | spreadBps | 0.0025 |
| stopBps | 968.4 | | heuristicScore | 0.0023 |
| retOpenZ | 723.6 | | strat_momentum | 0.0022 |
| volRatio | 620.3 | | strat_orb | 0.0022 |
| benchVolRatio | 559.1 | | benchTrendZ | 0.0009 |
| ofi | 555.4 | | rvolTod | 0.0008 |

## Walk-forward portfolio simulation (capital, risk limits, overlapping positions)

**ungatedAllStrategies:** 1356 trades over 134 days · net P&L $-4941.37 · expectancy $-3.64/trade · win 42.0% · PF 0.81 · Sharpe -4.77 · max DD 4.9% · Monte Carlo P(loss) 100.0% · 95th pct DD 7.9% · unresolved at close 0

Risk rejections: abnormal-market-volatility 34, already-positioned 472, max-positions 1123, max-trades-day 17682, abnormal-symbol-volatility 5, max-trades-symbol 158, outside-entry-window 34, kill-switch:max-drawdown 20193

**validatedOnly:** 1255 trades over 134 days · net P&L $17073.50 · expectancy $13.60/trade · win 60.2% · PF 1.84 · Sharpe 11.44 · max DD 0.4% · Monte Carlo P(loss) 0.0% · 95th pct DD 0.7% · unresolved at close 0

Risk rejections: abnormal-market-volatility 5, abnormal-symbol-volatility 1, max-positions 33

**validatedWithGate (gate: regime):** 1077 trades over 134 days · net P&L $14899.08 · expectancy $13.83/trade · win 62.1% · PF 1.94 · Sharpe 12.24 · max DD 0.4% · Monte Carlo P(loss) 0.0% · 95th pct DD 0.5% · unresolved at close 0

Risk rejections: max-positions 31

## Lockbox holdout

Status: **SPENT**. 
- `orb`: 455 trades, 9.82 bps/trade, CI [7.26, 12.17] → **confirmed**
- Portfolio on holdout: 445 trades, net $7163.85, Sharpe 16.47, max DD 0.3%

## Computation

Candidate pass: 24.2 s for 19,921,628 events. Local decision latency per event: p50 0.27 µs, p95 1.11 µs, p99 2.66 µs (computation only; excludes network, broker and exchange latency).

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
