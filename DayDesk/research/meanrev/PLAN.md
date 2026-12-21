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
