# DayWatch Quant research report

Generated 2026-12-19T21:24:08.759Z. **Paper research only — no real orders.**

**Data:** synthetic · fidelity quotes+trades+bars · survivorship controlled: true

> ⚠️ SYNTHETIC DATA: validates the research machinery only; says nothing about real-market profitability.

**Split:** development 2024-01-17 → 2024-10-22 (194 days, 10 warm-up days excluded) · lockbox 2024-10-23 → 2024-12-31 (48 days, sha256 daf7f91cf7d1…)
**Walk-forward:** 7 expanding folds, initial train 60 days, test 20 days, 134 out-of-sample days. Trials counted for deflation: 50.

## Verdict

**No strategy demonstrated a reliable edge. The system should remain inactive (no paper entries) until new hypotheses pass validation.**

| Strategy | OOS trades | Net bps/trade | 95% CI | Win | PF | DSR | Sensitivity + | Verdict |
|---|---:|---:|---|---:|---:|---:|---:|---|
| Opening-range breakout (`orb`) | 1726 | -6.31 | [-7.57, -5.10] | 34.7% | 0.63 | 0.000 | 0/4 | **NO EDGE** |
| Intraday momentum (`momentum`) | 5228 | -6.20 | [-7.21, -5.12] | 34.9% | 0.63 | 0.000 | 0/4 | **NO EDGE** |
| VWAP pullback in trend (`vwapPullback`) | 2239 | -6.10 | [-7.15, -5.00] | 35.0% | 0.61 | 0.000 | 0/4 | **NO EDGE** |
| VWAP reversion (`vwapReversion`) | 10741 | -6.21 | [-6.80, -5.61] | 27.4% | 0.60 | 0.000 | 0/4 | **NO EDGE** |
| Relative-volume anomaly (`rvolAnomaly`) | 12 | 12.27 | [-5.81, 33.61] | 50.0% | 2.02 | 0.059 | 0/1 | **INCONCLUSIVE** |
| Short-horizon mean reversion (`meanReversion`) | 744 | -8.99 | [-10.68, -7.28] | 29.4% | 0.42 | 0.000 | 0/3 | **NO EDGE** |
| Order-flow imbalance (`orderFlow`) | 20949 | -6.81 | [-7.03, -6.58] | 37.8% | 0.47 | 0.000 | 0/4 | **NO EDGE** |
| Relative strength vs market/sector (`relativeStrength`) | 127 | -8.37 | [-13.72, -2.62] | 30.7% | 0.59 | 0.000 | 0/4 | **NO EDGE** |
| Random-entry benchmark (`randomEntry`) | 1931 | -7.28 | [-8.48, -6.07] | 33.7% | 0.56 | 0.000 | 0/4 | **BENCHMARK** |

Reasons:

- `orb`: net expectancy -6.3 bps ≤ 0 after costs; 95% CI [-7.6, -5.1] bps includes or is below 0; deflated Sharpe probability 0.000 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `momentum`: net expectancy -6.2 bps ≤ 0 after costs; 95% CI [-7.2, -5.1] bps includes or is below 0; deflated Sharpe probability 0.000 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `vwapPullback`: net expectancy -6.1 bps ≤ 0 after costs; 95% CI [-7.1, -5.0] bps includes or is below 0; deflated Sharpe probability 0.000 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `vwapReversion`: net expectancy -6.2 bps ≤ 0 after costs; 95% CI [-6.8, -5.6] bps includes or is below 0; deflated Sharpe probability 0.000 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `rvolAnomaly`: only 12 out-of-sample trades (< 100); 95% CI [-5.8, 33.6] bps includes or is below 0; deflated Sharpe probability 0.059 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `meanReversion`: net expectancy -9.0 bps ≤ 0 after costs; 95% CI [-10.7, -7.3] bps includes or is below 0; deflated Sharpe probability 0.000 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `orderFlow`: net expectancy -6.8 bps ≤ 0 after costs; 95% CI [-7.0, -6.6] bps includes or is below 0; deflated Sharpe probability 0.000 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `relativeStrength`: net expectancy -8.4 bps ≤ 0 after costs; 95% CI [-13.7, -2.6] bps includes or is below 0; deflated Sharpe probability 0.000 < 0.95; only 0% of parameter perturbations profitable; positive in 0 regime(s) with ≥ 30 trades
- `randomEntry`: Null benchmark: expected to lose the round-trip cost

## Performance by regime (out-of-sample, net bps/trade)

| Strategy | trend-up | trend-down | range | volatile |
|---|---:|---:|---:|---:|
| `orb` | -6.3 (259) | -2.2 (277) | -7.3 (991) | -7.3 (199) |
| `momentum` | -5.1 (868) | -5.0 (928) | -7.2 (2925) | -4.5 (507) |
| `vwapPullback` | -7.9 (289) | -4.2 (248) | -6.1 (1476) | -6.0 (226) |
| `vwapReversion` | – | – | -6.2 (10741) | – |
| `rvolAnomaly` | -21.3 (1) | 21.1 (3) | 6.0 (7) | 63.1 (1) |
| `meanReversion` | -11.7 (128) | -9.8 (161) | -7.9 (455) | – |
| `orderFlow` | -7.0 (3421) | -7.2 (3389) | -6.8 (11749) | -5.9 (2302) |
| `relativeStrength` | -7.8 (79) | -9.3 (48) | – | – |
| `randomEntry` | -7.6 (325) | -3.9 (294) | -8.5 (1116) | -5.0 (196) |

## Confidence gates and models (pooled real strategies, out-of-sample)

A gate is only useful if it raises net expectancy per trade; trading less is not an improvement by itself.

| Gate | Trades | Net bps/trade | 95% CI | Δ daily P&L vs ungated (95% CI) | AUC | Brier |
|---|---:|---:|---|---|---:|---:|
| all | 41766 | -6.56 | [-6.83, -6.27] | 0 [0, 0] | n/a | n/a |
| heuristic | 18658 | -6.33 | [-7.77, -4.98] | 1140 [975, 1303] | n/a | n/a |
| regime | 0 | n/a | [n/a, n/a] | 2008 [1918, 2094] | n/a | n/a |
| anomaly | 24003 | -6.32 | [-6.74, -5.88] | 892 [805, 978] | n/a | n/a |
| logistic | 25526 | -6.48 | [-7.70, -5.23] | 799 [536, 1082] | 0.554 | 0.223 |
| gbdt | 27315 | -6.50 | [-7.88, -5.07] | 708 [412, 1015] | 0.550 | 0.224 |

AUC measures ranking of win/loss, not profitability: stop/target geometry alone predicts win probability. Only net expectancy decides.

## Feature importance (GBDT, last fold)

| Feature | Gain | | Feature | Permutation ΔAUC (OOS) |
|---|---:|---|---|---:|
| rewardRisk | 3777.9 | | benchTrendZ | 0.0084 |
| benchTrendZ | 829.9 | | rewardRisk | 0.0075 |
| signedFlow | 550.0 | | spreadBps | 0.0039 |
| benchVolRatio | 532.7 | | gapZ | 0.0033 |
| heuristicScore | 513.4 | | volRatio | 0.0030 |
| vwapDevAtr | 482.2 | | benchVolRatio | 0.0021 |
| volRatio | 480.7 | | retOpenZ | 0.0019 |
| strat_orderFlow | 477.8 | | quoteImbalance | 0.0014 |
| relStrengthZ | 458.0 | | heuristicScore | 0.0013 |
| spreadBps | 443.8 | | rvolTod | 0.0010 |

## Walk-forward portfolio simulation (capital, risk limits, overlapping positions)

**ungatedAllStrategies:** 500 trades over 134 days · net P&L $-4932.83 · expectancy $-9.87/trade · win 33.6% · PF 0.54 · Sharpe -6.55 · max DD 4.9% · Monte Carlo P(loss) 99.9% · 95th pct DD 8.3% · unresolved at close 0

Risk rejections: abnormal-market-volatility 19, already-positioned 146, max-positions 395, max-trades-day 6422, abnormal-symbol-volatility 4, max-trades-symbol 46, kill-switch:max-drawdown 34235

## Lockbox holdout

Status: **NOT SPENT**. No development-period candidate to confirm; holdout preserved for future hypotheses.

## Computation

Candidate pass: 24.1 s for 19,921,628 events. Local decision latency per event: p50 0.27 µs, p95 1.08 µs, p99 2.44 µs (computation only; excludes network, broker and exchange latency).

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
