# Round 10: short-term mean reversion (RSI(2)) on sector ETFs (pre-registered 2026-12-21)

Committed before any sector-ETF price was downloaded. The project has never tested on these prices: the sector
tickers appear in the code only as labels.

## Why this round

The owner wants profit that shows up week by week, not a monthly rule. Every intraday rule so far lost to costs,
and the costs were spreads and stop exits in volatile stocks. This round trades the most liquid sector ETFs, enters
and exits in the auctions, and holds a few days.

**Published basis:** Connors and Alvarez (2008), *Short Term Trading Strategies That Work*, the RSI(2) chapter.
- When an index ETF is in a long-term uptrend (close above its 200-day average), a short, sharp pullback (2-day RSI
  very low) tends to be followed by a rebound within days.
- The book's evidence ends in 2007. This test starts in 2009, after publication.

**Multiple testing:** this is the tenth pre-registered round, so the test requires the **99%** day-bootstrap
interval to be above zero.

## Data and periods

- **Assets:** the nine original Select Sector SPDRs: XLB, XLE, XLF, XLI, XLK, XLP, XLU, XLV and XLY.
- **Prices:** Yahoo daily OHLC, split-adjusted but not dividend-adjusted, with dividend events. These are the same
  source and handling as round 9.
- **Development (selection only):** 1999-10-01 to 2008-12-31, after a 200-session warm-up from the funds' launch in
  December 1998.
- **Test (run once):** 2009-01-02 to 2026-12-18.

## Rule

- **RSI(2):** Wilder's RSI with period 2. The average gain and loss start as the means of the first 2 changes, then
  each update is avg = (avg + x) / 2. RSI = 100 − 100 / (1 + gain/loss), and 100 when the loss is 0.
- **Entry signal at a close:** close > the 200-session simple average of closes, and RSI(2) < θ.
- **Entry fill:** buy at the **next session's open**, as a market-on-open order in the opening auction.
- **Exit signal at a close**, checked from the entry day's close on: either
  - **sma5:** close > the 5-session simple average of closes; or
  - **rsi70:** RSI(2) > 70.
- **Exit fill:** sell at the **next session's open**. There is no stop and no time limit.
- **Size:** one position per ETF at a time. Each ETF has a $100,000 / 9 = $11,111 slot, and the order is
  floor(slot / open) shares. The book is $100,000, with no leverage, no compounding and cash at 0%.
- **P&L:** marked daily from close to close, with the entry day counted from the open and the exit day to the open.
- **Dividends:** a dividend going ex while a position is held is credited at 85% (US withholding).
- **Splits:** a split day is skipped for P&L, as in round 9.

## Costs

- **Fees:** IBKR Pro Fixed (`fees` in `../overnight/overnight.mjs`): $0.005 a share, $1 minimum, 1% maximum, plus
  SEC, FINRA TAF and CAT fees.
- **Base:** each fill is 1 bp worse than the official open.
- **Stress:** each fill is 5 bp worse.

## Grid and selection (development only)

| | θ = 5 | θ = 10 |
|---|---|---|
| exit sma5 | `r5-sma5` | `r10-sma5` |
| exit rsi70 | `r5-rsi70` | `r10-rsi70` |

**Select** the highest base net among candidates with at least 150 trades and stress net > 0. If none qualifies,
round 10 fails in development and the test is not run.

## Test: pass requires all of

1. Base net > 0.
2. The 99% day-bootstrap interval of the base net is above 0.
3. Stress net > 0.
4. At least 13 of the 18 years are positive.
5. Worst drawdown is under 25% of the book.

Also reported, not criteria:
- the share of positive weeks and months;
- trades and win rate;
- days in the market;
- buy-and-hold of the nine ETFs;
- the other three candidates;
- each ETF's contribution.

`test` refuses to run if `results-test.json` exists. Its output is committed as is.

**Afterwards:**
- **Pass:** it is reported to the owner. A paper version is built only with the owner's approval.
- **Fail:** it is reported as a fail. Nothing is re-selected on 2009–2026.

## Development result (1999-10-01 to 2008-12-31, `results-dev.json`)

| Candidate | Base net | Stress net | Trades | Win rate | Average days held |
|---|---|---|---|---|---|
| r5-sma5 | +$13,847 | +$11,576 | 255 | 71.4% | 3.6 |
| r5-rsi70 | +$18,111 | +$15,857 | 253 | 71.5% | 5.2 |
| r10-sma5 | +$16,958 | +$12,448 | 507 | 66.5% | 3.8 |
| **r10-rsi70** | **+$23,245** | **+$18,954** | 482 | 69.1% | 5.4 |

**Selected:** `r10-rsi70`.

**Data checks before the test:**
- All nine series have 7,041 sessions from 1998-12-22 and are continuous across Yahoo's split adjustments:
  - five 2-for-1 splits on 2025-12-05;
  - XLF's 1.231 factor on 2016-09-19, which is the XLRE spin-off.
- The only daily move over 25% is XLF on 2008-09-19, the real rally when short selling was banned.

## Result (2026-12-21): PASS

From `results-test.json`, which was run once. 2009-01-02 to 2026-12-18, on a $100,000 book at IBKR costs.

| | r10-rsi70, base | r10-rsi70, stress (5 bp a fill) | Holding the nine ETFs |
|---|---|---|---|
| Net | **+$61,460** | **+$50,712** | +$703,786 |
| 95% CI | +$19,632 to +$103,887 | — | — |
| **99% CI** | **+$4,283** to +$117,732 | — | — |
| Years positive | **15 of 18** | — | — |
| Worst drawdown | **10.7%** | 10.9% | 31.1% |
| Sharpe | 0.67 | — | 0.65 |

- **Pass checks:** net ✓, 99% CI ✓, stress ✓, 15 of 18 years ✓, drawdown ✓.
- **Losing years:** 2011 (−$591), 2018 (−$3,361), 2022 (−$1,755). 2020 made only +$179.
- **By ETF:** every one of the nine is positive, from XLU +$784 to XLY +$16,204.
- **The other three candidates** are positive in the test too: r10-sma5 +$47,999, r5-rsi70 +$29,248, r5-sma5
  +$20,449. All are positive at stress.
- **Trades:** 1,208 trades, 71.4% winners, 5.0 days held on average. The median trade is +$88 on an $11,111 slot.
  **The worst trade is −$3,551**: the rule has no stop, so a pullback that keeps falling is held until it rebounds.

**After the test (post hoc, selects nothing):**
- **Opening prices** (`opens.mjs`, `results-opens.json`). The test filled at Yahoo's daily open. Over 2016–2026,
  24,806 opens were replaced by the official opening-auction print, the price a market-on-open order actually gets.
  - Yahoo's open differs from the print by a median 0 bp, with a 90th percentile of 1.4 bp.
  - The rule's 2016–2026 net moves from +$30,963 to +$30,990 at base, and from +$24,605 to +$24,631 at stress.
- **Exposure.** On average 1.6 of the 9 slots are in use, about 18% of the book. That is why the profit is small in
  dollars, about $3,400 a year, while the Sharpe ratio equals holding the ETFs with a third of the drawdown.
- **Weeks.** 691 of 938 weeks had a position, and 64.5% of those weeks were positive.

**What the pass means:**
- A published short-term rule kept its edge for 18 years after publication. It is tradable exactly as tested:
  signals at the official close, then orders in the next opening auction.
- Its edge per trade is real but small: an average of +$51, or 0.46% of a slot. It is a swing trade of a few days,
  not an intraday trade.

**Next step (owner's decision):** a paper version would send market-on-open orders after each close's signal. It
needs the owner's approval. Real money stays locked.

## Diagnostic after the test: both passing rules as one book (descriptive, on used data)

The paper account runs this rule alongside the round 9 trend rule. Adding their committed yearly results over
2009–2026 (results-test.json and ../trend/results.json, each on $100k, at base costs, not compounded):

- Combined: +$142,264. Positive in 15 of 18 years.
- Losing years: 2015 (−$366), 2018 (−$4,200) and 2022 (−$3,573).
- Best year: 2021 (+$27,528).

Neither rule made money every year. Their losing years mostly differ, so the combined book's losses are small, but
it still lost in 3 of 18 years. Run together at full size, the book can need up to about $200k of positions on
$100k of equity, which takes 2x margin. Without margin, halve both slots and halve the dollar figures. This was
computed after both tests, on data they had already used. It chooses nothing and is not evidence that the
combination will hold.
