# Audit of the v1 paper trader (PR #1) and the fixes made

Scope: `engine.mjs`, `feed.mjs`, `cli.mjs`, `replay.mjs` and their tests as merged in PR #1.
The v1 engine is preserved (its 26 tests still pass) and remains available via `cli.mjs`.
v2 (`daywatch.mjs`, `src/`) supersedes it for research, backtesting and live paper sessions.

## Findings, by priority

| # | Severity | Finding | Resolution |
|---|---|---|---|
| 1 | **Critical (research)** | There was no backtesting or validation machinery. A single recorded session was the only evidence path, and the README rightly said the strategy was unproven. Nothing could have established or refuted an edge. | Built the v2 event-driven backtester, walk-forward validation, lockbox holdout, Monte Carlo, sensitivity, deflated Sharpe and benchmark comparisons (`src/backtest.mjs`, `src/research/`). |
| 2 | High (costs) | Sales were charged commission + a flat "extra fee" but **no SEC Section 31 fee or FINRA TAF**. | Added dated regulatory fees (`src/costs.mjs`) and applied them to v1 exits, mark-to-market and stop-loss sizing (`engine.mjs` `sellFee`). Rates verified against the SEC Fee Rate Advisory 2026-2 and FINRA Information Notice 2026-03-17 (see `docs/ASSUMPTIONS.md`). |
| 3 | High (data) | Comments/README stated Alpaca quote sizes are round lots. Alpaca's changelog says CTA/UTP quote sizes are reported **in shares from 2025-11-03**. Treating the raw value as a lower bound remains safe, but the documentation was wrong and liquidity was understated by ~100× on pre-change data assumptions. | Corrected comments and README. |
| 4 | High (execution realism) | v1 cannot partially fill. A position larger than the displayed bid size **halts the whole engine for the day** (`insufficient-exit-liquidity`) instead of exiting what it can. | v2 `Book` models partial fills on entries and exits, re-submits unfilled exit remainders, and expires entries with partial positions. v1 behaviour kept for compatibility, documented. |
| 5 | High (operational) | v1 halts permanently when a held symbol's quote is older than 5 s. On IEX, which only updates on IEX BBO changes, quiet symbols routinely exceed that, so the engine would stop trading for the day on normal data. | v2 separates *feed silence* (no events at all: degrade after 10 s, halt+flatten after 60 s) from per-symbol quote age (entries rejected when > 15 s old). |
| 6 | Medium (strategy) | Relative volume compared the breakout bar with the previous six minutes, ignoring the strong intraday volume U-shape; VWAP used typical price; only one strategy and no regime awareness or confidence scoring. | v2 adds time-of-day relative volume from point-in-time prior-session profiles, eight hypotheses plus a random-entry benchmark, regime classification and gating. VWAP remains a typical-price approximation (documented). |
| 7 | Medium (halts) | Trading halts were not represented in data or simulation. | v2 handles `status` events (SIP statuses channel; not available on IEX per Alpaca's status page) with no fills while halted; synthetic data includes LULD-style pauses with reopening gaps. |
| 8 | Medium (risk) | Risk limits were per-trade/per-day only: no drawdown kill switch persisting across sessions, no gross/net/correlation exposure limits, no abnormal-volatility filter, no state-integrity check, no external kill switch. | v2 `RiskManager` (see README). Approvals are single-use capabilities held in a private `WeakSet`; the `Book` refuses entries without one. |
| 9 | Low | Latency was measured but never benchmarked; no percentile breakdown by event type. | `daywatch.mjs bench`. |
| 10 | Low | The order ids were module-global, so two simulations in one process were not byte-identical. | Per-book id counters (v2); determinism test added. |

## Things v1 did well (kept)

Causal fill rule (signal bar cannot fill itself), refusal to fabricate closing fills, no overwriting of
journals, receipt-time replay, calendar/DST handling, strict config validation, and an explicit
"unresolved exposure" exit code. v2 keeps every one of these behaviours.
