# Round 3: open-to-close penny day trades on ten years of past data

Pre-registered before any rule below is evaluated. Everything here uses past data only.
Rounds 1–2 and config 88 used 2025–2026 and all failed out of sample, so this round moves the
development and selection periods to years none of that work touched.

## Data

- Alpaca SIP, `adjustment=raw` and `adjustment=split`, daily bars 2015-11-01 to 2026-12-18.
- Symbols: every active Alpaca US equity on NYSE, NASDAQ, NYSE American or Cboe BZX, plus
  **every inactive symbol** (delisted stocks mostly show as inactive/OTC today; SIP returns their
  listed-era bars). Excluded by name: warrants, units, rights, ETFs, ETNs, funds, preferreds,
  depositary shares, notes, indexes; symbols that are not 1–5 capital letters.
- Splits: gaps and returns use the split-adjusted series; price and dollar-volume filters use raw.
  A bar whose previous bar is more than 10 calendar days earlier has no gap (ticker reuse, halts).
- 1-minute SIP bars (raw) for every candidate symbol-day (any rule below fires) and for the
  random benchmark sample, for entries, stops and exits.

## Universe on day t (known before the open except the opening print)

- Raw official open between $0.50 and $10.00.
- At least 20 prior daily bars; mean raw dollar volume of the prior 20 bars ≥ $1,000,000.

## Signals (adjusted prices)

- gap `g = open_t / close_{t-1} − 1`; prior-day return `r1 = close_{t-1} / close_{t-2} − 1`;
  five-day stretch `r5 = close_{t-1} / close_{t-6} − 1`.
- The opening print is public at 09:30. **Entry is the close of the 09:30 one-minute bar** (first
  bar at or after 09:30 that traded, at most 09:35, else no trade), never the open itself.
- Exit at the official daily close (market-on-close), or at the stop if one is set and a
  one-minute high (short) or low (long) after entry reaches it; the stop fills at the stop price
  or at that bar's open if it opened beyond the stop.

## Rules (38) and benchmarks

| id | side | condition | thresholds | stop |
|---|---|---|---|---|
| gapfade-X[-s] | short | g ≥ X | X ∈ {10, 20, 40}% | none / +25% |
| gapgo-X[-s] | long | g ≥ X | X ∈ {10, 20, 40}% | none / −15% |
| dropbounce-X[-s] | long | g ≤ −X | X ∈ {10, 20, 30}% | none / −15% |
| dropfollow-X[-s] | short | g ≤ −X | X ∈ {10, 20}% | none / +25% |
| runnerfade-Y[-s] | short | r1 ≥ Y | Y ∈ {30, 60, 100}% | none / +25% |
| runnergo-Y[-s] | long | r1 ≥ Y | Y ∈ {30, 60, 100}% | none / −15% |
| stretchfade-Z[-s] | short | r5 ≥ Z | Z ∈ {100, 200}% | none / +25% |

Benchmarks `random-long` and `random-short`: five universe symbol-days per session, drawn with a
fixed seed, same entry, exit and costs.

At most five trades per rule per day, largest signal first (|g|, r1 or r5); ties by symbol.
$1,000 per trade, whole shares at the raw entry price; $10,000 book; each day is flat by the close.

## Costs

- Commission $0.005/share, $1 minimum, capped at 1% of notional (IBKR Pro tiered-like); SEC and
  FINRA TAF on sells (quant/src/costs.mjs).
- Slippage per side: entry `max($0.005, 0.75%)`, close and stops `max($0.005, 0.5%)`.
- Shorts: locate $0.02/share, borrow 100%/yr for the hold.
- Stress: slippage ×2 (and locate $0.04 for shorts).

## Periods

- Development: 2016-01-04 … 2020-12-31.
- Validation: 2021-01-04 … 2022-12-30.
- Holdout, used once for the frozen rule: 2023-01-03 … 2026-12-18. 2023–2024 is untouched;
  2025–2026 intraday data was used in rounds 1–2 for different (intraday spike) rules, so it is
  not fully naive and is reported separately.

## Selection (development and validation only)

A rule qualifies if, in development, it has ≥ 150 trades, net > 0, stressed net > 0, ≥ 3 of 5
years positive, and net per trade above the same-side random benchmark; and in validation it has
≥ 60 trades, net > 0 and stressed net > 0. Among qualifiers, the highest validation stressed net
per trade is frozen (rule id and the SHA-256 of `daily.mjs` written to `selection.json`) before
the holdout is read. If none qualifies, that is the result and the holdout is not run.

## Holdout pass (all required)

Net > 0; stressed net > 0; day-clustered bootstrap 95% CI of net (10,000 resamples) above 0;
≥ 3 of the 4 calendar years positive; 2023–2024 subtotal > 0; net > 0 without the five best
trades; peak-to-trough drawdown on the $10,000 book < 20%.

A failure is reported as a failure. No threshold, stop, cost or period is changed after the
holdout is read. A pass makes the rule a paper candidate only; real money needs a Canadian-usable
broker API, a live borrow check and the user's explicit approval at that time.

## Known limits

Historical borrow availability is unknown (assumed available at the stated cost), Alpaca's
inactive list may miss some delistings, opening-print liquidity is approximated by the 09:30
one-minute bar, and survivorship of the symbol list before Alpaca's records began is unknown.

## Amendment 1 (2026-12-20, after selection v1 was read)

Selection v1 (`results/selection-v1.json`, no qualifier) was dominated by one corrupt daily close: AQB
2017-01-11, entered at $0.315 with a recorded close of $26.36, a single ±$84,000 trade. This amendment
was written **after seeing development and validation results**, so it is disclosed as post hoc. It is a
data-integrity check only and applies identically to every rule and benchmark:

- skip a symbol-day (no trade) when the first one-minute bar's open differs from the daily raw open by
  more than 20%, or the last one-minute bar's close differs from the daily raw close by more than 20%.

Nothing else changes: rules, thresholds, costs, periods, criteria and the tie-break stay as written.
Selection is rerun once into `results/selection.json`. The 2023–2026 holdout has not been evaluated by
any round-3 code and remains the one-shot test. Because the amendment was chosen after seeing that it
moves the 40% gap rules, a selection under it carries less weight than the plan intended; only the
holdout counts as evidence.

## Result (2026-12-20)

Selection v1: no qualifier (corrupt AQB close). Selection v2 (amendment 1): `gapfade-40` only.
Holdout 2023-01-03 … 2026-12-18, run once: **FAIL**. 915 trades, +$18,858.61 at base costs
(+$20.61/trade; 2023 +$191, 2024 +$4,230, 2025 +$1,630, 2026 +$12,807; +$15,144 without the top five),
but −$2,347.01 with doubled slippage and locate, bootstrap 95% CI [−$3,195, +$39,650], and a 39%
peak-to-trough drawdown on the $10,000 book (97% stressed). Failed checks: stress, CI, drawdown.

Reading: shorting 40%+ opening gaps in penny stocks had a positive gross edge in all three eras, but it is
about the size of plausible execution costs on these names and comes with squeeze drawdowns a $10,000
book cannot carry. Whether it survives depends on real fill quality at 09:31 and borrow availability,
which only live paper fills can measure. Per the plan, nothing is tuned after this result.

## Diagnostic after the holdout (does not change the result)

`spreads.mjs` read the SIP NBBO for the first 50 quotes after 09:31 on each of the 915 holdout trades:
median quoted spread 0.53% (p25 0.35%, p75 0.81%, p90 1.11%), so crossing half the spread costs about
0.27% against the 0.75% entry slippage assumed and 1.5% stressed. Quotes do not show depth, fading or
borrow, so this does not show the base case is achievable, and the drawdown (39%) and bootstrap checks
fail at base costs regardless. All SIP history (2016–2026) has now been used; further evidence on this rule
can only come from live paper fills.
