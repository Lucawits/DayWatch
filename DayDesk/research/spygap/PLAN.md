# Round 8: fade SPY's opening gap, hold to the closing auction (pre-registered 2026-12-21)

This was committed before any open-to-close return of SPY conditional on its gap was computed.

## Why this round

What the measurements so far show (`../orb/ROUND6.md`, `../overnight/PLAN.md`):
- In volatile stocks, the stop-loss exit costs a median 12.7 bp past the stop. Exits in the closing auction cost
  nothing.
- In SPY a marketable order costs almost nothing: a penny spread on a ~$500 price is 0.1 bp a side, and IBKR's
  commission is about 0.1 bp a side.

A strategy that trades SPY after the open and exits in the closing auction with no stop is therefore nearly free
to run. Its edge must still exceed about 4 bp a round trip, which is the stress cost.

**Published basis:** overnight returns tend to reverse during the next trading day. Sources: Branch and Ma
(2012), "Overnight return, the invisible hand behind intraday returns?" (Journal of Applied Finance); Berkman,
Koch, Tuttle and Zhang (2012) for individual stocks; Lou, Polk and Skouras (2019).

**Disclosed beforehand:** round 7 reported that SPY's daytime leg (open to close) made +$68,453 gross over
2007–2026 without any condition. The long side of this test therefore starts from a known positive drift. That is
why the selection and the test both report the long and the two-sided versions. Gap-conditional returns have not
been computed.

**Multiple testing:** this is the ninth pre-registered round, after the published-strategy studies. To keep a pass
from being luck, the test requires the **99%** day-bootstrap interval to be above zero, not 95%.

## Rule

- **Gap** = (official open + any dividend going ex that day) ÷ prior official close − 1. Adding back the dividend
  stops an ex-dividend drop from looking like a gap.
- **If gap ≤ −θ:** buy. **If gap ≥ +θ** (two-sided candidates only): sell short. A marketable order is sent right
  after the open; it is modelled as the official open plus slippage.
- **Exit:** market-on-close in the closing auction. There is no stop.
- **Size:** floor($100,000 ÷ the open) shares, one position at most, no leverage and no compounding.

## Prices and costs

- **Prices:**
  - Development uses Yahoo daily opens and closes.
  - The test uses Yahoo for 2007–2015, and for 2016–2026 the SIP opening and closing auction prints (fallback: the
    SIP daily bar), as in round 7 (`../overnight/overnight.mjs` `series`).
  - Dividends come from Yahoo, by ex-date.
- **Commission:** IBKR Pro Fixed, $0.005 a share with a $1 minimum. SEC fee and FINRA TAF on sells, CAT $0.00003 a
  share. No borrow fee, since a SPY short is closed the same day.

| Case | Entry fill (after the open) | Exit fill (closing auction) |
|---|---|---|
| **Base** | open ± 1 bp | the auction price |
| **Stress** | open ± 3 bp | auction ∓ 2 bp |

## Development: 1998-01-02 to 2006-12-29, Yahoo (`spygap.mjs dev`)

- **Data:** these years are unused in this repository; rounds 3–5 excluded ETFs. Before 1998, 4–14% of Yahoo's
  SPY opens equal the prior close (stale), so development starts in 1998, where that share is 2% or less. Before
  2001 SPY traded in sixteenths, so 1 bp understates entry costs then. That affects only the choice.
- **Grid (6):** θ ∈ {0.25%, 0.5%, 1.0%} × side ∈ {both, long only}.
- **Selection:** the highest base net among candidates with at least 100 trades and stress net > 0. If none
  qualifies, the round fails here and no test is run.

## Test: 2007-01-03 to 2026-12-18, run once (`spygap.mjs test`)

**Pass, at IBKR costs; all are required:**
1. Base net > 0, and the lower bound of the **99%** day-bootstrap CI (10,000 resamples) > 0.
2. Stress net > 0.
3. At least 14 of 20 calendar years positive at base.
4. Worst drawdown < 25% of the book.

**Reported:**
- the share of trading days, weeks and months that are positive;
- the Sharpe ratio;
- the result from 2013 on, after Branch and Ma;
- every grid candidate's test result, marked as not selected.

`test` refuses to run if `results-test.json` exists. Its output is committed as is.

**Afterwards:**
- **Pass:** a SPY gap-fade paper bot on Alpaca paper, offered for a 20-session paper test. It is switched on only
  with the owner's approval.
- **Fail:** it is reported as a fail.

## Result (2026-12-21): FAIL

**Development (1998–2006, `results-dev.json`):** `g0.5-long` was selected. It made +$12,896 at base costs and
+$2,697 at stress over 255 trades, with 8 of 9 years positive. `g1-long` made more (+$23,660) but had only 76
trades, under the 100-trade minimum.

**Test (2007–2026, run once, `results-test.json`):**

| | g0.5-long |
|---|---|
| Trades | 716 |
| Base net | **−$39,337** (95% CI −$113,687 to +$37,644; 99% CI −$136,836 to +$61,363) |
| Stress net | −$67,934 |
| Positive years | 7 of 20 |
| Worst drawdown | 61% |
| Sharpe | −0.60 |
| From 2013 | +$5,870 |

- Positive shares: 50% of trading days, 50% of weeks, 55% of months.
- Every grid candidate lost money in the test. The two-sided versions lost between $53k and $140k at base.
- **Fade the gap in SPY was positive in 1998–2006 and negative in 2007–2026.** That is the pattern of a historical
  fluke or a decayed effect, not an edge.
