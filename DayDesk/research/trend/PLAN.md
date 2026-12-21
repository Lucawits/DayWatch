# Round 9: monthly trend rule on five asset-class ETFs (pre-registered 2026-12-21)

This was committed before any return of this rule in this repository was computed. The rule is published and has
no free parameters, so there is nothing to select. The whole period is a single test, run once.

## Why this round, and what it is not

Rounds 1–8 found no day-trading edge that survives real costs (`../README.md`). The owner's standing goal is a bot
that is consistently profitable, so this round tests the best-documented low-cost rule that this repository has
not used.

**Source:** Faber (2007), "A Quantitative Approach to Tactical Asset Allocation", Journal of Wealth Management.
- It was developed on data up to 2006, so 2007–2026 is after its sample.
- Its basis is the time-series momentum literature; see Moskowitz, Ooi and Pedersen (2012).

**This is not day trading.** It trades once a month and can hold positions for months. It is judged here because
it might make money consistently after costs, not because it fits the day-trading brief. If it passes, that
difference goes to the owner before anything is built.

**Data not used before:** none of these ETFs' prices have been used for a strategy in this repository. The stock
rounds excluded ETFs, and rounds 7–8 used SPY only. Faber's own paper reports good results up to 2006; that
period is not part of this test.

## Rule

- **Assets:** one ETF per asset class.

  | Asset class | ETF |
  |---|---|
  | US stocks | VTI |
  | Foreign developed stocks | EFA |
  | US 7–10y Treasuries | IEF |
  | US REITs | VNQ |
  | Commodities | GSG (from July 2006) |

- **Signal:** on each month's last session, an asset is held for the next month if its close is above the average
  of its last 10 month-end closes, the current one included. Otherwise its 20% slot is cash.
- **Joining:** an asset joins once it has 10 month-end closes. GSG's first signal is at the end of April 2007, and
  its slot is cash until then.
- **Size:** each held asset is floor($20,000 ÷ the close) shares, out of a $100,000 book. No leverage and no
  compounding.
- **Rebalance:** at the month-end close by market-on-close, trading only the difference in shares.
- **Cash** earns nothing. This is conservative: IBKR pays interest on USD balances.
- **Dividends:** credited at 85% on the ex-date (15% US withholding for a Canadian resident).

## Data and costs

- **Prices:** Yahoo daily closes, split-adjusted but not dividend-adjusted, and dividend events. A day across a
  split is skipped.
- **Commission:** IBKR Pro Fixed, $0.005 a share with a $1 minimum. SEC fee and FINRA TAF on sells; CAT
  $0.00003 a share.
- **Base:** fills at the close.
- **Stress:** every fill 5 bp worse.

## Test: 2007-01-03 to 2026-12-18 (`trend.mjs fetch`, then `test`, run once)

The first signal is the end of December 2006, so the first held month is January 2007.

**Pass, at IBKR costs; all are required:**
1. Base net > 0, and the lower bound of the **99%** day-bootstrap CI (10,000 resamples) > 0. The 99% level is
   the multiple-testing guard from round 8.
2. Stress net > 0.
3. At least 14 of 20 calendar years positive at base.
4. Worst drawdown < 25% of the book.

**Reported:**
- the share of positive days, weeks and months;
- the Sharpe ratio;
- for comparison, buying and holding the same five ETFs at 20% each (rebalanced monthly, gross);
- each asset's contribution.

`test` refuses to run if `results.json` exists. Its output is committed as is.

**Afterwards:**
- **Pass:** this is reported to the owner as a monthly allocation rule, not a day-trading bot. A paper version is
  built only if the owner asks for it.
- **Fail:** it is reported as a fail.

## Result (2026-12-21): PASS

From `results.json`, which was run once. 2007-01-03 to 2026-12-18, on a $100,000 book at IBKR costs.

| | Trend rule, base | Trend rule, stress (5 bp a fill) | Holding the same five ETFs (with fees) |
|---|---|---|---|
| Net | **+$90,750** | **+$88,527** | +$110,960 |
| 95% CI | +$23,696 to +$156,875 | — | — |
| **99% CI** | **+$1,202** to +$179,326 | — | — |
| Worst drawdown | **9.4%** | — | 56.7% |
| Sharpe | 0.60 | — | 0.39 |
| Positive months | 61.3% | — | 62.9% |

- **Pass checks:** net ✓, 99% CI ✓ (just), stress ✓, 16 of 20 years ✓, drawdown ✓.
- **Losing years:** 2012 (−$865), 2015 (−$3,404), 2018 (−$839), 2022 (−$1,819). The best year was 2021 (+$19,444).
- **By asset:** VTI +$36,419, EFA +$19,511, VNQ +$14,366, GSG +$14,980, IEF +$5,474.
- **Days and weeks:** 53% of days and 55% of weeks are positive.

**What the pass means:**
- Over 20 years the rule earned about $4,500 a year on $100,000, about 4.5% a year simple, with cash earning
  nothing. Its worst drawdown was 9.4%.
- It made somewhat less than holding the five ETFs, but with a sixth of the drawdown, so a better risk-adjusted
  return.
- The 99% interval only just clears zero. This is a modest, well-known effect, not a large one.

**What it is not:**
- It is not day trading.
- It does not make money every week: 45% of weeks lose. It makes money in most years.
- Its future returns can be lower than its past ones, as every published rule's can.

**Next step (owner's decision):** a paper version trades five ETFs once a month, by market-on-close on the last
session. That needs the owner's explicit approval before it runs. Real money stays locked until a paper period
also passes.

### Diagnostic after the test: can it be traded as tested? (post hoc, selects nothing)

The tested rule, like Faber's, reads the month-end close and trades at that same close. No order can do that
exactly. `delay.mjs` reruns the same rule on the same data with two schedules a bot can actually follow.
Results are in `results-delay.json`.

| Schedule | Net | 95% CI | 99% CI | Stress | Years up | Drawdown | Sharpe |
|---|---|---|---|---|---|---|---|
| As tested: signal and trade at the month-end close | +$90,750 | +$23,696 to +$156,875 | **+$1,202** to +$179,326 | +$88,527 | 16 | 9.4% | 0.60 |
| Signal one session early, trade at the month-end close (MOC) | +$85,438 | +$18,303 to +$151,415 | **−$4,918** to +$174,827 | +$83,218 | 14 | 9.6% | 0.56 |
| Signal at the month-end close, trade at the next session's close | +$79,052 | +$12,487 to +$145,778 | **−$11,776** to +$166,618 | +$76,824 | 15 | 10.8% | 0.52 |

Both tradable schedules stay profitable, with small drawdowns, at 95% confidence. **Neither clears the 99% bar
the test required.** Part of the pass depends on trading at the same close that produced the signal. A paper
version would use the early-signal schedule (MOC orders by 15:50 ET), so the honest expectation is about
$4,000–4,500 a year on $100,000, with a real chance it is less.
