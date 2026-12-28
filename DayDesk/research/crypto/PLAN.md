# Round 13: both passing rules, frozen, on Bitcoin and Ether (pre-registered 2026-12-28)

**Status: plan only.** No crypto price has been downloaded or looked at in this project. This file is committed
before the data is fetched, and nothing below is changed after the data is seen.

## Why

- **The rules.** Rounds 9 (monthly trend) and 10 (RSI(2) pullback) passed on US ETFs. Round 11 ran them unchanged on
  17 country ETFs: both were profitable with 99% intervals above zero, but each failed the consistency requirement.
- **The question.** Do the two rules work, unchanged, on a different asset class? This round asks that of
  Bitcoin and Ether.
- **Why crypto.** It trades every day, its daily history has never been used here, and Canadians can fund crypto
  accounts from a Canadian bank.
- **Nothing is selected.** Both rules and their settings are frozen, so the whole period is a test, run once.
  Each rule is judged on its own.

## Data

- Yahoo daily bars for `BTC-USD` (from 2014-09) and `ETH-USD` (from 2017-11). Dates are UTC days. The open is the
  first price after 00:00 UTC and the close is the last before 24:00.
- Coins: BTC and ETH only. They are the two that were the largest throughout. Picking today's large coins would
  favor survivors.
- Test window: **2015-07-01 to 2026-12-26**, which is 12 calendar years, 2015 being half a year.
  - BTC has enough history for both rules from the start.
  - ETH joins once each rule has the history it needs: 200 days for swing, 10 month-ends for trend. Until then, its
    slot stays in cash.

## The rules, frozen

**Trend (round 9).**
- At each month-end close, hold a coin for the next month if its close is above the mean of its last 10 month-end
  closes, including this one. Otherwise hold none.
- Trades happen at that close. A held coin is resized to its slot each month-end, as round 9 did.
- Slot: **$20,000 a coin**, round 9's per-asset slot.

**Swing (round 10, `r10-rsi70`).**
- Buy at the next open when a coin closes above its 200-day average with RSI(2) below 10.
- Sell at the next open after RSI(2) closes above 70.
- Slot: **$11,111 a coin**, round 10's per-asset slot.

**Changes for crypto, and nothing else:**
- Quantities are fractional; whole shares would round a Bitcoin to zero.
- Fees are a percentage of the trade instead of IBKR's per-share stock commission.
- There are no dividends or splits.
- A session is a UTC calendar day, including weekends: the 200-day average is over 200 daily bars, and a
  month-end is the last UTC day of the month.

The book is $100,000 and is not compounded, as in every round.

## Costs (each fill)

| Case | Fee | Slippage | Source |
|---|---|---|---|
| Base | 0.25% | 0.05% | Alpaca's tier-1 crypto taker fee, verified 2026-12-28 at docs.alpaca.markets/docs/crypto-fees |
| Stress | **0.80%** | 0.10% | Kraken Pro's tier-1 spot taker fee (kraken.com/help/fees, via web search 2026-12-28; the site can't be fetched from here) |

- The stress case is what a Canadian account would pay at small volume. Coinbase Advanced's entry tier is reported
  at 1.20% taker, which is higher still.
- A rule that fails at stress can't be traded with real money from a Canadian bank account. So this round treats a
  stress loss as a failure, as every round has.

## Pass requires all of, for each rule separately

1. Base net > 0.
2. The lower bound of the 99% day-bootstrap interval of base net > 0 (10,000 resamples).
3. Stress net > 0.
4. At least 9 of the 12 calendar years positive. That is round 11's 18 of 26 (69%), applied to 12 years.
5. Largest drawdown below 25%, measured as in earlier rounds: peak to trough, as a share of $100k plus the peak.

Also reported, not as criteria:
- each coin's contribution;
- yearly results;
- buy-and-hold of each coin at the same slot;
- trade counts and win rate.

`test` refuses to run if `results.json` exists. Its output is committed as is.

## Limits, stated before the data

- **Not a blind test.** Bitcoin rose from about $250 to tens of thousands of dollars over this window. Published
  studies also report that trend rules did well on it. So the choice of asset was made knowing, in general terms,
  that long-only rules probably gained here. Earlier rounds' data was chosen without that knowledge, so a pass here
  is weaker evidence than theirs. Buy-and-hold is reported alongside so the rules can be compared with simply owning
  the coins.

- **Early prices.** Yahoo's early crypto prices are aggregates across exchanges, which differ from any one
  exchange's prices.
- **Crashes inside a month.** Crypto can fall 30–50% within a month. The trend rule only acts at month-ends, so the
  drawdown limit may decide the result.
- **Venue.** Whether Alpaca offers live crypto trading to Canadian residents is unconfirmed. Alpaca's docs say it's
  open to "select international jurisdictions". A pass would allow a paper test on Alpaca's paper account. Real money
  would need a Canadian exchange, its verified fees, and the owner's explicit approval.
- **Not day trading.** These are a monthly rule and a few-day swing rule.

## Result (2026-12-28): FAIL, both rules

The test ran once ([results.json](results.json)). Each rule is judged on its own.

| Criterion | Trend (monthly) | Swing (RSI(2)) |
|---|---|---|
| Net at base | **+$194,201** | +$10,726 (167 trades, 67% won, held 5.5 days) |
| 99% interval | +$26,184 to +$363,720 | −$32,813 to +$53,698: **fails** |
| Net at stress (0.90% a fill) | +$187,885 | −$11,672: **fails** |
| Positive years (9 of 12 needed) | **8: fails** (lost 2018, 2022, 2025 and 2026) | 8: fails |
| Largest drawdown | 18.2% | 11.0% |
| Pass | **no** | **no** |

**What it means.**
- **Trend misses by one year,** as it did on country ETFs in round 11. Its profit comes from a few huge years:
  2017 +$67k, 2020 +$50k, 2021 +$57k. BTC supplied $154k of it and ETH $41k.
- **Trend lost money in each of the last two years:** −$9.6k in 2025 and −$11.7k in 2026. Its gains came from
  catching Bitcoin's large booms while stepping aside for most of the crashes.
- **The comparison is buy-and-hold.** $20k in Bitcoin held from mid-2015 became about $3.7M, with a 79% drawdown.
  This rule's $194k came with an 18% drawdown. Lower risk, but it doesn't show a repeatable yearly edge.
- **Swing has no edge after costs.** Even Alpaca's fee is a large share of a five-day trade's gain, and at Canadian
  exchange fees it loses money.
- **Not a blind test.** As the plan said, Bitcoin's rise was common knowledge, so even the trend rule's large profit
  is weak evidence.
- **What's used up.** Yahoo's BTC and ETH daily data for 2014–2026 is now used. No paper bot follows.
