# Round 11: replicate the two passing rules, unchanged, on country ETFs (pre-registered 2026-12-21)

Committed before any country-ETF price was downloaded. No earlier round used these funds. A search of every
earlier data store found only other tickers that contain the same letters, such as NEWA and NEWP.

## Why this round

Two rules have passed one untouched test each:
- **Round 9:** Faber's monthly trend rule on five asset-class ETFs.
- **Round 10:** Connors' RSI(2) pullback rule on nine sector ETFs.

One pass can be luck, so a rule is more believable if it also works on markets it has never seen. In this round
nothing is chosen: both rules run exactly as frozen in their paper tests, on a new universe. The owner's goal is a
bot that is consistently profitable, and this is the strongest evidence past data can still give about that.

## Data

- **Universe:** the 17 original iShares MSCI single-country ETFs, all launched in March 1996: EWA, EWC, EWD, EWG,
  EWH, EWI, EWJ, EWK, EWL, EWM, EWN, EWO, EWP, EWQ, EWS, EWU and EWW.
- **Prices:** Yahoo daily OHLC from 1996, split-adjusted but not dividend-adjusted, with dividend and split events.
  This is the same handling as rounds 9 and 10.
- **Test period:** 2001-01-02 to 2026-12-18, 26 years. It starts after US decimalization (2001); early Yahoo opens
  are not reliable.
- **Data check before the test (reported):** for each fund, the share of sessions from 2001 on where the open equals
  the prior close, a sign of a stale open. If a fund has more than 5% such sessions, both tests are also reported
  without that fund. The verdict still uses all 17.

## Test A: the swing rule (round 10, `r10-rsi70`)

- **Rule:** buy at the next open after a close above the 200-session average with RSI(2) < 10. Sell at the next open
  after a close with RSI(2) > 70.
- **Code:** `simulate` in `../meanrev/meanrev.mjs`, unchanged.
- **Book:** $100,000 with a slot of $100,000 / 17 ($5,882) per fund.
- **Costs:** IBKR fees. Some of these funds trade thinly, so slippage is set higher than in round 10:
  - **Base:** 2 bp worse than the open on each fill.
  - **Stress:** 10 bp worse.

## Test B: the monthly trend rule (round 9, the tradable schedule)

- **Rule:** on the last session of each month, hold a fund if the close of the session before is above the mean of
  that close and the 9 previous month-end closes. Trade at the month-end close. This is the paper bot's schedule,
  `simulate` with `delay:-1` in `../trend/trend.mjs`.
- **Book:** $100,000 with a slot of $100,000 / 17 per fund.
- **Costs:**
  - **Base:** IBKR fees with fills at the official close, as in round 9.
  - **Stress:** 10 bp worse on each fill.

## Pass requires all of, for each test separately

1. Base net > 0.
2. The 99% day-bootstrap interval of the base net is above 0.
3. Stress net > 0.
4. At least 18 of the 26 years are positive.
5. Worst drawdown is under 25% of the book.

Also reported, not criteria:
- buy-and-hold of the 17 funds;
- each fund's contribution;
- yearly results;
- the share of positive weeks and months;
- the stale-open check.

`test` refuses to run if `results.json` exists. Its output is committed as is.

## Reading the result

- **A rule that passes here:** the evidence for it is replicated on a second, independent universe.
- **A rule that fails here:** its paper bot keeps running, because its paper test was approved and is about
  mechanics. The failure is reported prominently: it means the round 9 or round 10 pass may have been luck or
  specific to its universe, and real money should wait for more evidence.
- **Either way:** nothing is tuned afterwards, and the country ETFs count as used.
