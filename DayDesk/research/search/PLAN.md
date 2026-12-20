# Penny day-trading rule search (pre-registered)

Written on December 20, 2026, before any of these rules were run on any data. Paper research only.

## Data and costs

- **Bars:** Alpaca 5-minute SIP bars, unadjusted (nominal traded prices), for the 1,505 frozen stocks of the forward test.
- **Survivorship:** only stocks listed today, so delisted stocks are missing. That most likely flatters long rules.
- **Periods:**
  - Development: 2025-01-02 to 2025-06-30.
  - Validation: 2025-07-01 to 2025-12-31.
  - Holdout: 2026-01-02 to 2026-09-24, untouched by this search and run once.
- **Eligible windows:** the signal-bar close is from $1.00 to $4.9999, the past 30 minutes traded at least $250,000, and the signal uses only completed bars.
- **Execution:**
  - Entry at the next bar's open, plus slippage of max(0.05%, $0.0025) per share.
  - Exit at the open of the bar where the holding period ends, minus the same slippage. Positions still open at the close exit at the last bar's close.
  - Size is $1,000 or 1% of the past 30 minutes' share volume, whichever is smaller.
  - Fees: $0.005 per share, $1 minimum, capped at 1% of notional (close to Interactive Brokers' fixed pricing), plus SEC and FINRA sell fees.
  - At most one trade per stock per day per rule. Long only.
- **No entries in the first 15 or last 30 minutes of the session.**

## Rule family (fixed: 24 rules)

`r30` is the return over the last six completed bars. `rvol` is the past 30 minutes' volume divided by the mean volume of the same 30 minutes over the previous 10 sessions.

| Family | Signal | Parameters |
|---|---|---|
| Reversal | `r30 <= −X` | X ∈ {6%, 10%, 15%} × hold ∈ {30, 60} min |
| Momentum | `r30 >= +X` and `rvol >= 3` | X ∈ {6%, 10%, 15%} × hold ∈ {30, 60} min |
| New high of day | close at a new session high, `rvol >= R`, after 10:30 ET | R ∈ {3, 5, 8} × hold ∈ {30, 60} min |
| VWAP reclaim | previous close below session VWAP, current close above it, and the session is down at least 5% from the open | hold ∈ {30, 60, 120} min, last entry 14:00 ET |
| Late-day drift | 15:00 ET signal: session return ≥ +10% and `rvol >= 3` | hold to the close (one rule) + the same with session return ≤ −10% (one rule) |

That is 6 + 6 + 6 + 3 + 2 = 23 rules (the heading says 24 by mistake; 23 is correct), plus a **random-entry benchmark**: eligible windows chosen by a fixed hash at the same rate.

## Selection (decided now)

A rule qualifies only if all of these hold:
- at least 100 trades in each of development and validation
- net after fees > 0 in both
- validation net > 0 after removing its 5 best trades

Among qualifying rules, choose the highest validation mean net per trade. Ties go to the rule with more validation trades. If none qualifies, the search stops with **no strategy** and nothing is tested on the holdout.

## Holdout test (one run of the single chosen rule)

The rule is frozen with its parameters, and its SHA-256 is recorded, before the holdout runs. It is simulated as a portfolio:
- $10,000 start
- $1,000 per trade
- at most 5 positions at once
- halt at a 5% drawdown

**PASS** only if all of these hold:
- at least 100 trades
- net after fees > 0
- net after removing the 5 best trades > 0
- net > 0 with 3× slippage
- net beats the random-entry benchmark
- the day-clustered bootstrap 95% lower bound of daily P&L sum > 0
- no drawdown halt
- positive in at least 2 of the 3 holdout quarters

A pass would justify a live **paper** test of a few weeks. Real money comes only after that, at small size, with the user's explicit approval at that time.

## Result (December 20, 2026)

**No rule qualified, so the search stopped and the holdout was not used.** All 23 rules lost money after fees in both development and validation, each on hundreds to thousands of trades. Most lost more per trade than the random-entry benchmark (−$6.91 and −$6.48 per $1,000 trade), which roughly equals the round-trip cost. The one positive development result, `lateday-up` (+$2.41 per trade), reversed in validation (−$3.45). Full table: [selection.json](selection.json). The trade list is kept locally under `.automation/forward/search/`.

## Round 2 (December 20, 2026): short the spike

Written before any short trade was simulated. **This hypothesis was suggested by the 2025 results.** Momentum entries lost more than random ones, which implies spikes tend to fall back. So 2025 can only tune it. The 2026 holdout, untouched by both rounds, is the only test.

- **Signal:** the momentum family's signal (`r30 >= +X`, `rvol >= 3`, the same eligibility and timing), entered **short** at the next bar's open.
- **Execution:**
  - Sell at open − slippage, buy back at the exit open + slippage, with the same slippage function.
  - Commissions both ways, SEC and FINRA fees on the short sale, and borrow at 100% a year pro rata for the hold.
- **Locate stress:** the same trades with an extra $0.02 per share, standing in for hard-to-borrow locate charges.
- **Benchmark:** random-entry shorts.
- **Development (2025, all of it):**
  - Grid: X ∈ {6%, 10%, 15%} × hold ∈ {30, 60} min.
  - A configuration qualifies only if all of these hold:
    - at least 200 trades in 2025
    - net > 0 in each half of 2025
    - net > 0 after removing its 5 best trades
    - net > 0 under locate stress
  - Choose the highest 2025 mean net per trade. If none qualifies, stop.
- **Holdout (one run, 2026-01-02 to 2026-09-24):** the portfolio and all criteria from the main plan, plus net > 0 under locate stress and 3× slippage combined.
- **What a backtest cannot show:** whether shares were actually borrowable at each moment, and the short-sale restriction (Rule 201). If the test passes, a live paper test must confirm that locates exist before any real money is used.

### Round 2 result (December 20, 2026)

**FAIL.** The frozen `fade-15-60` hit its pre-set 5% drawdown halt on 2026-01-22, after 32 trades. It was up $319 before the halt, all of it from its 5 best trades (−$768 without them). With the locate charge alone it was −$4. See [round2-holdout.json](round2-holdout.json).

Diagnostic only, which cannot change the verdict: across all 774 signals in 2026-01-02 to 2026-09-24, with no portfolio limits, the shorts made +$8.12 per $1,000 trade before shorting frictions. They made −$2,200 in total with a $0.02-per-share locate charge, and −$6,447 with locate plus 3× slippage. Profit was concentrated in April and June, and September lost $3,105. Spikes do tend to fall back, but the effect is smaller than realistic borrow and fill costs and swings from month to month. Whether shares could have been borrowed at all is untested.
