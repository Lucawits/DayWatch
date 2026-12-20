# Forward paper test of configuration 88 (pre-registered)

Written on December 20, 2026, before any forward data existed. The first forward session is Monday, December 21, 2026. Paper only: nothing here places an order.

## Question

Does logistic configuration 88 make money after fees on penny-stock sessions after its selection date? See the [diagnosis](../README.md#configuration-88-diagnosis-december-20-2026). It was the best of 192 rules after the fact, and its earlier profits came from four trades.

## Frozen rule

- Four paper books, one per published group (A–D). Each uses that group's fitted profit model (`snapshot/all-penny/logistic-<fold>-2.json`) and its published score cutoff (`timing-test-<fold>.json`, result 88).
- Wide entry, 5% entry cap, liquidity guard, 60-minute clock exit, the top-scoring eligible stock per half-hour window, $10,000 per book, up to 10% per position, halt at 5% drawdown.
- Decisions, sizing, fills and fees come from the published code without changes: `ranked` and `replay` (logistic-timing.mjs), `fill` (logistic-fill.mjs), `probability` (logistic-refit.mjs) and `features` (prediction-data.mjs).
- `forward.mjs` checks a SHA-256 of the frozen files and records it in every result.
- The published `replay` is carried from session to session (`replaySession`), and a test checks that it matches the one-shot published function exactly. Same-time-of-day returns are stored at 7 significant digits, as the published panel stored its features.

## Data and universe

- **Stocks:** the 1,505 stocks with at least one liquid window in the snapshot, frozen before forward data. Each book trades only stocks in its own group, which its model was never fit on. These stocks did appear in the published test, so forward **dates** are the new evidence.
- **Prices:** Yahoo 5-minute bars, collected after each session closes. Each session is processed once into `results/state.json`. A later revision cannot change it, and a missing session stops the run.
- **Sessions:** early-close sessions are included, as in the original study.
- **Known biases:**
  - Stocks that listed after December 18 are not included.
  - Bar fills cannot see spreads, halts or queue position.
  - Yahoo data is unofficial.

## Pass criteria (all must hold after 40 forward sessions, about February 18, 2027)

1. At least 60 trades across the four books.
2. Pooled net after fees > 0.
3. Pooled net minus each book's single best trade > 0.
4. At least 3 of 4 books are net positive.
5. Pooled net under the stress fill (3× slippage) > 0.
6. Pooled net exceeds the random-pick benchmark from the same windows.
7. The day-clustered bootstrap 95% lower bound of pooled net > 0.
8. No book halted by drawdown.

Interim results are reported as IN PROGRESS and are not a decision. If any criterion fails at 40 sessions, the result is FAIL. A failed test does not justify a tuned variant. Any new rule requires a new plan and fresh forward dates.

## Deviations

Any code change that alters trades after December 20, 2026 is recorded here with its date and reason.

- None.

## Addendum (December 20, 2026): historical out-of-sample test

Written before downloading any of the data below. The user asked for a result now rather than after 40 forward sessions.

- **Dates:** every NYSE session from 2025-01-02 to 2026-09-24. Configuration 88's models were fit on 2026-09-25 onward and it was selected on later dates, so these dates never entered its fitting or selection. The separate hourly study used Jan–Sep 2026 hourly bars with a different model; it did not choose this rule.
- **Rule, stocks and code:** the same frozen rule, the same 1,505 stocks, and the same `sessionWindows` → `ranked` → `replaySession` path as the forward test. Each book starts with $10,000, as published.
- **Prices:** Alpaca historical 5-minute SIP bars, unadjusted, so prices are the nominal prices traded at the time, as in the original study.
- **Known biases:**
  - The stocks are today's listings, so delisted stocks are missing (survivorship). That most likely flatters a long-only rule.
  - The vendor differs from the original (Alpaca, not Yahoo).
- **Criteria:** the eight forward criteria, pooled over the whole period. For consistency, also: net after fees positive in at least 5 of the 7 calendar quarters (2025 Q1 – 2026 Q3, the last one partial) for the four books combined.
- **No tuning:** if the rule fails, that is the answer. Any modified rule must be fit on 2025 data only, frozen, and judged on 2026-01-02 to 2026-09-24 data it was not fit on, with these criteria, before anyone sees its 2026 results.
