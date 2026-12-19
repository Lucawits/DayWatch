# DayWatch Quant — US equities research & paper trading

**Paper only.** No code in this project can submit an order to any brokerage, paper or live. All fills
are simulated locally from market data. This is a research tool, not an investment product.

**Headline finding (see [Research results](#research-results)): no strategy in this repository has
demonstrated a reliable edge.** On the only data available in this environment (synthetic markets), the
pipeline correctly finds no edge where none exists and detects a planted one. No real-market data was
evaluated, so nothing here says whether any strategy is profitable in real markets. The live paper
system therefore ships with **no approved strategy and stays flat by default**; all strategies run as
paper-only shadow challengers until evidence and an explicit human approval say otherwise.

Use Node.js 22+. No dependencies.

```sh
cd DayDesk/quant
npm test                     # 56 offline tests
npm run research:null        # full research pipeline on a no-edge synthetic market (~7 min)
npm run research:planted     # same, with a planted opening-range effect (positive control)
npm run backtest             # one ungated portfolio backtest -> state/latest.json
npm run bench                # local decision-latency benchmark
npm run dashboard            # read-only monitor at http://127.0.0.1:8770/
```

## Architecture

```
 market data (Alpaca IEX/SIP stream | recordings | synthetic)        everything below is one process,
        │  [event, receivedAt]  (receipt-time ordered)                single-threaded, no I/O on the hot path
        ▼
 Runtime.process ── MarketState (per-symbol, in memory: quote, bars, VWAP, OFI, signed flow, vol…)
        │                │
        │                ├─ Regime classifier (benchmark SPY)       src/regime.mjs
        │                └─ Strategies → candidates (propose only)  src/strategies/
        │                         │
        │                  features (causal)  → Confidence gate (all | heuristic | model | regime table | anomaly)
        │                         │
        │                  RiskManager.evaluateEntry → single-use approval (private WeakSet)
        │                         │
        └──────────────► Book (simulated broker: latency, spread, partial fills, halts, fees)
                                  │
             research shadow Book (every candidate, fixed notional, same fill engine → ML labels)
```

The **same `Runtime`** runs backtests, replays, shadow books and live paper sessions, so the code that is
researched is the code that runs. Files:

| Path | Role |
|---|---|
| `src/runtime.mjs` | event-driven runtime; validation of every event; equity curve; latency |
| `src/market.mjs` | in-memory market state and causal features |
| `src/strategies/index.mjs` | 8 hypotheses + random-entry benchmark |
| `src/regime.mjs`, `src/gate.mjs`, `src/features.mjs` | regime, confidence gating, feature vector |
| `src/execution.mjs` | simulated execution (quote mode and bar mode) |
| `src/risk.mjs` | independent risk manager and kill switch |
| `src/costs.mjs` | commissions, SEC/FINRA fees, slippage, borrow |
| `src/calendar.mjs` | NYSE calendar 2024–2027 incl. early closes |
| `src/data/` | synthetic market, recording datasets, point-in-time context, corporate actions |
| `src/backtest.mjs` | chronological multi-day driver |
| `src/research/` | walk-forward, lockbox, bootstrap, Monte Carlo, deflated Sharpe, reports |
| `src/ml/models.mjs` | logistic regression, GBDT, robust anomaly score, AUC, permutation importance |
| `src/registry.mjs` | champion/challenger lifecycle; human approval only |
| `src/paper.mjs` | live paper session (champion + shadow challengers, journal, kill file, daily report) |
| `dashboard/` | read-only monitoring UI |
| `engine.mjs`, `cli.mjs`, `replay.mjs` | v1 single-strategy paper trader (kept; fixed fees) |

See [docs/AUDIT.md](docs/AUDIT.md) for the audit of v1 and [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) for every material assumption.

## Strategies (hypotheses, not claims)

Opening-range breakout, intraday momentum (volatility-scaled), VWAP pullback in trend, VWAP reversion
(range regime only), relative-volume anomaly (time-of-day RVOL vs prior sessions), short-horizon mean
reversion, order-flow imbalance (quote OFI + Lee–Ready signed volume; requires quotes and trades), and
relative strength vs market/sector ETF. A **random-entry benchmark** with identical stop/target/hold
structure runs alongside; anything worth trading must beat it after costs. Parameters are fixed priors,
never fitted here; sensitivity is reported instead.

Strategies only *propose*. A candidate becomes an order only if the confidence gate accepts it **and** the
risk manager approves it. The system can and does stay inactive.

## Backtesting realism

- Chronological replay by receipt time; out-of-order, future-stamped, crossed, incomplete or malformed events are rejected and counted.
- Orders reach the simulated venue after a latency, trade only against the quote prevailing then (or later), pay the spread plus slippage, are limited by displayed size (partial fills), expire, and never fill while halted.
- Fees: commission, SEC Section 31 and FINRA TAF on sales (dated), short borrow.
- Exchange calendar with early closes; end-of-session flatten; unresolved positions are force-closed with a penalty and flagged, never silently ignored.
- Point-in-time context (ADV, volume profile, baseline vol, beta) from completed prior sessions only; split/dividend adjustment.
- Bar-only data is supported with explicitly pessimistic fill rules and labelled lower fidelity.
- Tested: corrupting every event after time *T* leaves every decision before *T* identical (no look-ahead); identical input gives an identical ledger.

## Research methodology

1. Split sessions: warm-up · **development** (80%) · **lockbox** (final 20%, hashed).
2. One pass over development days records every candidate and its simulated outcome (shadow book).
3. **Walk-forward** (expanding window, 60-day initial train, 20-day tests). Gates and models are trained on earlier days only; thresholds are chosen on an inner validation slice of the training window, never on test data.
4. Per strategy, on *ungated* out-of-sample trades: net bps/trade, day-clustered block-bootstrap CI, deflated Sharpe probability (trials counted), regime breakdown, parameter sensitivity (±30% on two main parameters), Monte Carlo of the equity path.
5. Gates (heuristic score, regime table, anomaly screen, logistic regression, GBDT) are compared with the ungated pool; ML must beat simpler baselines on net expectancy, not on AUC.
6. Walk-forward **portfolio** simulation with capital, risk limits and overlapping positions.
7. Strategies that clear every pre-registered criterion get **one** lockbox evaluation (ledger prevents re-use for a different configuration). If none clears, the lockbox stays unspent.

## Risk controls (cannot be bypassed by strategy code)

Per-trade risk (0.25% of equity to the stop), position notional cap (20%), gross (100%) and net (60%)
exposure caps, correlation-aware exposure √(nᵀCn) ≤ 50% of equity using live 1-minute return
correlations (sector priors when history is short), max positions / trades per day / trades per symbol,
daily loss limit (−1%: halt and flatten), max drawdown kill switch (−5% from peak, persists across sessions
until an operator reset with a note), stale quote / stale bar rejection, feed silence (degrade at 10 s,
halt + flatten at 60 s), abnormal symbol and market volatility filters, spread and price floors, halted
symbols, duplicate-intent protection, single-use approvals, state-integrity checks (fail closed),
end-of-session flatten, and a file-based kill switch (`touch KILL`).

## Live paper trading (simulated fills on real-time data)

```sh
export DAYWATCH_DATA_KEY=...  DAYWATCH_DATA_SECRET=...   # market-data credentials, never committed
node daywatch.mjs paper --symbols AAPL,MSFT,NVDA,JPM,XOM
node daywatch.mjs dashboard    # in another terminal
```

Uses Alpaca's read-only market-data endpoints only (`/v2/calendar`, `/v2/stocks/bars`, stream `v2/{iex|sip}`).
It loads 25 prior sessions of split-adjusted minute bars for context, subscribes to quotes, trades and bars
(plus trading statuses on SIP), journals every event for replay, writes `state/latest.json` each second
and a daily markdown report at the close. The **champion** book trades approved strategies only (none by
default). Every other strategy runs in its own **shadow** book on the same stream.

Promotion is never automatic (`src/registry.mjs`): research on real (non-synthetic) data with a CANDIDATE
verdict **and** a confirmed lockbox moves a strategy to *shadow*; ≥ 20 forward shadow sessions with
positive net results make it eligible; only `node daywatch.mjs approve <id> --by NAME --note TEXT` approves
it, and only if its parameters are unchanged since validation. New research showing no edge demotes it.

Recorded sessions can be researched directly: `node daywatch.mjs research --recordings recordings/`.

## Latency

`npm run bench` measures in-process computation from event receipt to decision. On this container
(Node 22, 4 vCPU):

| Universe | Events | Throughput | p50 | p95 | p99 | p99.9 |
|---|---:|---:|---:|---:|---:|---:|
| 24 symbols | 102,804 | ~0.8 M events/s | 0.33 µs | 3.0 µs | 9.0 µs | 43 µs |
| 108 symbols | 926,157 | ~0.7 M events/s | 0.52 µs | 4.7 µs | 8.2 µs | 47 µs |

Bar events (which run all strategies, gating and risk) are the slowest: p99 ≈ 34 µs, p99.9 ≈ 0.24 ms
(includes GC pauses). This is 2–4 orders of magnitude below the network/broker latency (tens of ms) that
dominates a retail setup, so **no lower-level language is justified**: profiling shows no meaningful
computational bottleneck. Network, broker and exchange latency are not measured here; they are modelled
as a 150 ms order-arrival delay in simulation.

## Research results

Full reports: [docs/research/null-world.md](docs/research/null-world.md) and
[docs/research/planted-orb-world.md](docs/research/planted-orb-world.md). Both use 2024 sessions
(252 days: 10 warm-up, 194 development, 48 lockbox), 16 stocks + SPY + 7 sector ETFs, quotes, trades and
bars (~20 M events per pass), seed 7. Reproduce with `npm run research:null` / `npm run research:planted`.

**Sections 1–2 are experiments on synthetic data. They test whether the research machinery tells the
truth; they say nothing about real markets. Section 3 is a small real-data check.**

### 1. Null world (no exploitable effect exists)

| | OOS trades | Net bps/trade (95% CI) | Verdict |
|---|---:|---|---|
| Opening-range breakout | 1,726 | −6.3 [−7.6, −5.1] | NO EDGE |
| Intraday momentum | 5,228 | −6.2 [−7.2, −5.1] | NO EDGE |
| VWAP pullback | 2,239 | −6.1 [−7.1, −5.0] | NO EDGE |
| VWAP reversion | 10,741 | −6.2 [−6.8, −5.6] | NO EDGE |
| Relative-volume anomaly | 12 | +12.3 [−5.8, +33.6] | INCONCLUSIVE (too few trades) |
| Mean reversion | 744 | −9.0 [−10.7, −7.3] | NO EDGE |
| Order-flow imbalance | 20,949 | −6.8 [−7.0, −6.6] | NO EDGE |
| Relative strength | 127 | −8.4 [−13.7, −2.6] | NO EDGE |
| *Random-entry benchmark* | 1,931 | −7.3 [−8.5, −6.1] | benchmark |

Every strategy loses roughly its round-trip cost (spread + fees + slippage ≈ 6–7 bps), indistinguishable
from random entry, exactly as it must when prices are martingales. No ML gate made the pool profitable
(GBDT −6.5, logistic −6.5, heuristic −6.3 bps/trade vs −6.6 ungated; out-of-sample AUC 0.55 comes from
stop/target geometry, not from predicting profit). The regime gate learned on training data enabled
**nothing** and stayed flat — the correct behaviour. The ungated portfolio lost 4.9% and tripped the
−5% drawdown kill switch, after which it stayed flat. **Lockbox not spent.**

### 2. Planted world (positive control: a 2 bp/min, 30-minute drift after the first close through the 30-minute range)

| | OOS trades | Net bps/trade (95% CI) | DSR | Sensitivity | Verdict |
|---|---:|---|---:|---:|---|
| Opening-range breakout | 1,294 | **+7.6 [+5.6, +9.6]** | 1.00 | 4/4 | **CANDIDATE** |
| Intraday momentum | 5,533 | −1.7 [−2.7, −0.7] | 0.00 | 0/4 | NO EDGE |
| all others | | −4 to −10 | 0.00 | 0/4 | NO EDGE |

Lockbox (48 untouched days, opened once): ORB **+9.8 bps/trade [+7.3, +12.2]** over 455 trades →
confirmed. Walk-forward portfolio with ORB only: +$17.1k on $100k over 134 days, max drawdown 0.4%.
The planted effect is deliberately strong; the Sharpe ratios this produces (> 10) are not realistic and
must not be read as an expectation for any real strategy.

What the positive control also revealed: of the 60 bps planted per event, the ORB implementation keeps
only ~11 bps net on aligned entries, because its 1.5-ATR stop and 2R target truncate the drift and its
volume filter fires on later, non-planted crosses. Exit design, not entry signals, dominated outcomes.

### 3. Real-market sanity check (Yahoo 1-minute bars, 18 sessions)

Report: [docs/research/yahoo-real-sample.md](docs/research/yahoo-real-sample.md). Data: Yahoo Finance
consolidated 1-minute bars, 2026-11-23 → 2026-12-18 (18 complete sessions; the 2026-11-27 half day was
skipped), 23 large caps + SPY + 8 sector ETFs. 5 warm-up days, 11 development days, 3 walk-forward folds
(6 out-of-sample days), and a 2-day lockbox. Reproduce with:

```bash
NODE_USE_ENV_PROXY=1 node daywatch.mjs fetch-yahoo
```

```bash
node daywatch.mjs research --recordings recordings/yahoo --warmup-days 5 --train-days 5 --test-days 2 --final-holdout
```

| Strategy | OOS trades | Net bps/trade | 95% CI | Verdict |
|---|---:|---:|---|---|
| orb | 53 | −5.9 | [−9.7, −2.0] | NO EDGE |
| momentum | 181 | −12.8 | [−15.0, −10.3] | NO EDGE |
| vwapPullback | 114 | −11.0 | [−13.3, −8.9] | NO EDGE |
| vwapReversion | 379 | −15.8 | n/a (< 5 days with trades) | NO EDGE |
| meanReversion | 61 | −13.2 | [−18.0, −8.5] | NO EDGE |
| relativeStrength | 7 | −19.7 | n/a | INCONCLUSIVE |
| rvolAnomaly | 1 | −37.2 | n/a | INCONCLUSIVE |
| orderFlow | — | — | — | NOT TESTED (needs quotes) |
| randomEntry (benchmark) | 108 | −17.0 | [−20.1, −14.0] | BENCHMARK |

No candidate, so the lockbox was not spent. The ungated walk-forward portfolio lost $703 on $100k over
6 days (Monte Carlo P(loss) 91%). No confidence gate or model made trades profitable; the best per-trade
gate (GBDT, −12.4 bps) is still deeply negative.

How much this tells you: little, in either direction. It is one month, bars only (fills use a modelled
3 bp half-spread plus 1 bp slippage, not real quotes), and the universe is today's large caps (survivorship).
It does agree with the synthetic results: the simple intraday signals here do not clear ~10–15 bps of
round-trip cost, and most do worse than their cost. Yahoo data is unofficial and for personal research
under Yahoo's terms. Recordings are gitignored and not committed.

### ML verdict

Compared out-of-sample against simpler baselines after costs, on both worlds:

| Gate (planted world, pooled strategies) | Net bps/trade | Comment |
|---|---:|---|
| Ungated | −5.7 | baseline |
| Heuristic score | −5.8 | no value |
| Anomaly screen | −4.8 | small, still negative |
| Logistic regression | −1.6 | better, still negative |
| Gradient-boosted trees | −1.1 | better, still negative |
| **Regime/strategy table (simple statistics)** | **+6.5** | best: essentially strategy selection |

Gradient boosting beat logistic regression slightly, but **both lost to a transparent per-regime
strategy table** and neither turned the pool profitable. Per the mission rules, ML models are therefore
**not used** in the trading path; the code remains for future comparisons. No LLM is used anywhere.

### Methodology change disclosed

The first planted-world run rejected ORB despite a t-statistic near 7 because the deflated Sharpe test
estimated trial variance across strategies whose SRs are systematically negative (cost-dominated), making
the threshold unreachable. The test was changed to use the null sampling variance 1/(n−1) of a Sharpe
estimate (`src/research/stats.mjs`) and **both worlds were re-run**. All null-world verdicts are identical
under either version. This change was made after seeing results; reviewers should weigh it accordingly.

### Bottom line

- **No real-market edge has been demonstrated, and none can be claimed from this work.** The one real
  sample (18 sessions of Yahoo bars) shows every tested strategy losing after costs.
- The pipeline does not manufacture edges from noise (null world), finds a real one when it exists
  (planted world), and confirms it on an untouched holdout.
- The paper system ships inactive; to change that, collect real data (`daywatch.mjs paper` records
  every session), run `research --recordings`, then shadow-test and approve explicitly.

## Limitations and what would change the conclusion

- No real historical **quote/trade** data was available (no Alpaca keys in the build environment; IEX HIST files require signed URLs). The only real data is ~1 month of Yahoo 1-minute bars, which cannot test quote-driven strategies and models fills from bars. For a real verdict, record months of sessions with `paper` (quotes + trades) or convert licensed historical data to the NDJSON format, then run `research --recordings`.
- In bar mode, entries fill on the next bar at max(open, typical price) plus the modelled half-spread, and stops fill at the stop or a worse open. Orders live 120 s and the feed counts as silent after 90 s, because bars arrive every 60 s.
- IEX is one venue; its BBO is often wider than the NBBO and it sees a small share of volume.
- No queue position, hidden liquidity, auctions, SSR, hard-to-borrow constraints, or broker-specific routing. Corporate actions must be supplied for recording datasets.
- The synthetic generator is a stylised model; passing on it is necessary, not sufficient.
