# Round 7: hold SPY overnight, closing auction to opening auction (pre-registered 2026-12-21)

This was committed before any overnight return in this repository was computed. The rule has no parameters,
so there is nothing to select. The whole period is a single test, run once.

## Why this round

Rounds 1–6 and the ORB study show the same thing. Intraday trading of volatile stocks loses to execution costs:
the spread on entry, and above all the stop-loss exit, which fills a median 12.7 bp past the stop
(`../orb/ROUND6.md`). Two kinds of strategy remain:
- trades whose fills avoid the spread, through the auctions;
- trades whose moves are large compared with their costs.

A published effect fits the first kind and is cheap to trade.
- **The effect:** most of the US stock market's return accrues overnight, from the close to the next open; the
  return during the trading day has been close to zero.
- **Published in:** Cooper, Cliff and Gulen (2008), "Return differences between trading and non-trading hours:
  Like night and day", using 1993–2006 data. Also Kelly and Clark (2011), and Lou, Polk and Skouras (2019), "A tug
  of war: overnight versus intraday expected returns", JFE.

**This is not day trading.** The position is held overnight and is flat during the trading day. It needs no
pattern-day-trader status and no stop.

**Honest expectation:** what this mostly captures is the stock market's return, earned at night. It carries
market risk: overnight gaps in crashes, such as 2008, 2020 and 2022. Passing would show that it made money after
real costs over 20 years. It would not make it riskless.

## Rule

- Every session t: buy SPY in the closing auction (market-on-close), and sell it in the opening auction of the
  next session (market-on-open).
- **Size:** floor($100,000 ÷ the closing price) shares. No leverage and no compounding.
- **Dividends:** if the next session is SPY's ex-dividend date, the position was held at the close before it and
  earns the dividend. It is credited at 85%, after the 15% US withholding tax on a Canadian resident's non-registered
  account. The open price drops by the dividend on that day.
- A night across a split is skipped. SPY did not split in 2007–2026.

## Prices

| Period | Source |
|---|---|
| 2016-01-04 to 2026-12-18 | Alpaca SIP auctions (`/v2/stocks/auctions`). The opening price is the largest print with condition O (opening); the closing price is the largest print with condition 6 (closing). If either is missing, the SIP daily bar's open or close is used, and the count is reported. |
| 2007-01-03 to 2015-12-31 | Yahoo daily open and close (`query1.finance.yahoo.com`, split-adjusted but not dividend-adjusted). Yahoo's open is a consolidated open, not always the opening auction print; this is a stated approximation. |
| Dividends | Yahoo dividend events, keyed by ex-date, for the whole period. |

## Costs (IBKR Canada, as in round 6)

- Commission (IBKR Pro Fixed): $0.005 a share, $1 minimum and at most 1% of value, on each fill.
- SEC Section 31 and FINRA TAF on sells, as dated in `quant/src/costs.mjs`; CAT $0.00003 a share on every fill.
- **Base:** fills at the auction price.
- **Stress:** every fill 2 bp worse.
- Not modelled: currency conversion (a USD account is assumed) and margin interest (no leverage).
- Settlement: the position is sold before it settles, which needs a margin account at IBKR, not a cash account.

## Test (`overnight.mjs fetch`, then `test`, run once), 2007-01-03 to 2026-12-18

This period starts after Cooper, Cliff and Gulen's sample. No overnight strategy has been computed on it in this
repository. SPY's opens and closes have been read before: as a hedge (round 4) and as a calendar. Its overnight
return has not been studied.

**Pass, SPY at IBKR costs; all are required:**
1. Base net > 0, and the lower bound of the day-bootstrap 95% CI (10,000 resamples) > 0.
2. Stress net > 0.
3. At least 14 of the 20 calendar years positive at base.
4. Worst drawdown < 25% of the $100,000 book.

**Reported but not part of the verdict:**
- the share of nights, weeks and months that are positive;
- the annualized Sharpe ratio;
- the result after the 2008 publication only;
- for comparison, holding SPY all the time (close to close, with dividends) and the daytime leg (open to close);
- QQQ and IWM under the same rule.

`test` refuses to run if `results.json` exists. Its output is committed as is.

## Afterwards

- **Pass:** an overnight SPY paper bot on Alpaca paper (buy with `time_in_force=cls` before 15:50 ET; sell with
  `time_in_force=opg` before 09:28 ET), offered to the owner for a 20-session paper test. It is switched on only
  with explicit approval, and real money stays locked until that paper test passes.
- **Fail:** it is reported as a fail.

## Result (2026-12-21): FAIL on the stress criterion

From `results.json`, which was run once. 5,022 nights of SPY, 2007-01-03 to 2026-12-18. One closing print is taken
from the SIP bar for lack of an auction print.

| | SPY, IBKR base | Stress (2 bp a fill) | Holding SPY all the time (gross) | Daytime only (gross) |
|---|---|---|---|---|
| Net on $100,000 | **+$124,178** (CI +$21,677 to +$227,694) | **−$76,438** | +$232,716 | +$68,453 |
| Sharpe (annualized) | 0.53 | — | 0.60 | 0.23 |
| Worst drawdown | 24.5% | — | 62.9% | — |

- **Pass checks:** net ✓, CI ✓, 17 of 20 years ✓, drawdown ✓, **stress ✗**. The losing years were 2008 (−$15,602),
  2016 (−$5,265) and 2022 (−$13,700).
- **Consistency:** 54.9% of nights, 58.3% of weeks and 65.4% of months are positive.
- **The edge is about 2.5 bp a night** after IBKR costs. Two basis points of slippage on each auction fill would
  erase it.
  - Auction fills have no spread, so the stress case is harsh for 2016–2026.
  - For 2007–2015, the Yahoo opens are not auction prints, so some error in the price source is real.
  - The verdict stands as pre-registered.
- **What it is:** market exposure taken at night. It earned about half of what holding SPY earned, with a lower
  drawdown and a *lower* Sharpe ratio. The night/day split is less lopsided in 2007–2026 than in the published
  sample: the daytime leg also made money in SPY. After the 2008 publication (from 2009), net is +$128,185 with a
  Sharpe of 0.64.
- **QQQ and IWM** (reported only): +$163,516 and +$177,081 at base, but negative at stress (−$37,201 and
  −$23,700), with drawdowns of 31% and 30%.

**Conclusion:** holding SPY overnight is not an edge. It is a cheaper-to-hold slice of the market's own return.
It is not consistently profitable either: 45% of nights lose, and 3 of 20 years lost money.
