# Round 5: market-neutral long/short in large caps, auction to auction (pre-registered 2026-12-20)

## Why this round

Every earlier study charged $0.005 a share in commission and 1%/yr to borrow. The two real effects found so far
lost to costs: the ORB gross edge to the spread, round 4's attention shorts to stocks that cannot be borrowed.
Alpaca's actual terms are much cheaper for one kind of trade. A position opened in the opening auction and
closed in the closing auction:
- crosses no spread;
- pays no commission;
- if short and easy to borrow, pays no borrow or locate fee.

What is left is the SEC fee and FINRA TAF on sells, and a CAT fee of about a millionth of a dollar a share. This
round tests published intraday effects that were too small to survive the old costs, in stocks large enough to
be borrowable.

## Alpaca mechanics (checked 2026-12-20)

- `opg` orders, market or limit, run only in the opening auction. They are rejected after 09:28 ET and routed
  to the primary exchange.
- `cls` orders run only in the closing auction. They are rejected after 15:50 ET.
- Source: docs.alpaca.markets "Orders at Alpaca", updated 2026-11-24.
- Easy-to-borrow shares: $0 locate and $0 borrow fees for Trading API users. Hard-to-borrow shorts are charged
  if held at any time during the day.
- Margin and shorting need $2,000 of equity. Source: "Margin and Short Selling", updated 2026-12-09.
- The Intraday Margin Rule has replaced the pattern-day-trader designation and its $25,000 minimum at Alpaca.
  Source: "The Intraday Margin Rule".
- Equity regulatory fees: FINRA TAF on sells, CAT on buys and sells. Source: "Regulatory Fees". Our cost model
  also charges the SEC Section 31 fee on sells, as dated in `quant/src/costs.mjs`.
- No commission for self-directed accounts trading US-listed securities through the API, per Alpaca's trading
  fees page as quoted by search. The fee schedule PDF (files.alpaca.markets) was not reachable from here, so
  results are also reported at the old $0.005/share.
- CAT fee: exchange filings set CAT Fee 2026-1 at $0.000001 and Historical CAT Assessment 2 at $0.000021 per
  executed equivalent share. $0.00003 a share is charged on every fill.

## What has been looked at before this plan

- **2016–2020 development data of these signals.** Round 4's decile tables (`research/auction/explore.mjs`)
  covered prior-day return, 5- and 20-day returns and the volume ratio, in stocks over $5 with at least $20M a
  day. They were measured as excess returns over that universe's mean, not as this rule.
- **Round 4's result.** Attention shorts lost in 2021–2022 and made money in 2023–2026, but only in stocks that
  cannot be borrowed. This colours the attention signal in test A.
- **Checks that read no returns** ([results/check.json](results/check.json)):
  - The rebuilt SIP rows have at least 1,732 names with prior close ≥ $10 on every day, so a 1,000-name universe
    is never truncated.
  - Of development-period shorts, 70–91% are in stocks Alpaca flags easy to borrow today. The rest are mostly
    now delisted or acquired; today's flags are not the flags on the day.
  - In 200 random development picks, the daily open (the first trade on any venue) differed from the
    opening-auction print by 9.7 bp on average in absolute terms (mean −3.5 bp, median 0, identical in 127).
    That is why development and test A use the auction prints themselves.
- **Never read:** test-period returns of any rule below, and any Yahoo price or return.

## Data

- **SIP, 2016–2026:** round-3 daily bars (raw and split-adjusted, delisted stocks included, ETFs, funds,
  warrants, units and preferreds excluded), rebuilt into rows with a $2M dollar-volume floor (`sip-rows`).
  - Entry and exit prices are the opening- and closing-auction prints from Alpaca's `/v2/stocks/auctions` (SIP),
    the largest print in each auction.
  - If a pick has no auction pair, the daily open and close are used, and these are counted.
- **Yahoo, 2000–2015 (test B):** daily bars for every symbol that had a SIP row with at least $20M a day in
  2016–2026 (`yahoo.mjs`).
  - Raw prices are rebuilt from split events.
  - Quality filter: a day is dropped if any price is missing or not positive, if open or close lies outside
    [low, high], or if volume is missing.
  - Entry and exit are Yahoo's daily open and close.
  - Before test B is run, the 2016 overlap measures how far Yahoo's open-to-close return is from the SIP
    auction-to-auction return.
- **Rows** (`research/auction/data.mjs` format): each day uses only data from earlier days, except the target.

## Rules

- **Universe:** each day, the U names with the largest 20-day mean dollar volume and a prior close of at least
  $10.
- **Reversal** (Lou, Polk & Skouras 2019, short-term reversal profits accrue intraday), on r1, r5 or r20: long
  the N lowest and short the N highest past returns.
- **Attention** (Berkman, Koch, Tuttle & Zhang 2012): short the N highest prior-day volume ratios among stocks
  that rose the prior day; long the N lowest volume ratios.
- **Grid:** signal ∈ {r1, r5, r20, att} × N ∈ {10, 25} × U ∈ {500, 1000}: 16 rules.
- **Positions:** $100,000 a side, $100,000/N per name, whole shares. Entry in the opening auction, exit in the
  closing auction. No compounding. A day trades only if both legs have names.
- **Costs (base):** no commission, no borrow fee, and these fees:

  | Fee | Charged on | Rate |
  |---|---|---|
  | SEC Section 31 | sells, dated | $27.80 per $1M before 2025-05-14; $0 to 2026-04-03; $20.60 per $1M after |
  | FINRA TAF | sells, dated | per share, as in `quant/src/costs.mjs` |
  | CAT | every fill | $0.00003 a share |

  Pre-2016 SEC rates are charged at the $27.80 figure, not the historical rate.
- **Stress:** every fill 3 bp worse. Also reported: the result at $0.005/share commission with a $1 minimum.

## Selection (development 2016-02-03 to 2020-12-31 only)

The rule with the highest daily Sharpe among those trading at least 500 days is chosen and frozen in
`results/dev.json`. The chosen rule's development net using daily open and close instead of auction prints is
also recorded, to show how much the price source alone moves the result before test B.

## Tests (chosen rule only, each run once)

- **Test A:** SIP 2021-01-04 to 2026-12-18. These rows were read by earlier studies, never for this rule.
- **Test B:** Yahoo 2000-01-03 to 2015-12-31. Never used.

Pass requires all of these, in both A and B:
- net > 0 at base costs;
- net > 0 under stress;
- day-clustered bootstrap 95% CI of net above 0;
- at least 70% of calendar years positive;
- worst drawdown < 15% of the book.

Also reported: Sharpe, positive weeks, net without the best 1% of positions, the short leg and the long leg
alone, and the long leg's own CI and years (for an account that cannot short).

## Known gaps

- Test B includes only stocks still listed in 2016 or later (survivorship). Stocks that later failed are
  missing, which tends to favour longs and hurt shorts.
- Yahoo's daily open is not always the auction price.
- Historical borrow availability cannot be checked; large caps are usually but not always easy to borrow.
- Market impact of $4,000–$10,000 orders in the auction is assumed to be nil.
- Results are on a $100,000 book with $200,000 gross. Alpaca's intraday margin allows this for a margin
  account; a smaller account scales down.
- No order is placed by any of this.

## Development result (2016-02-03 to 2020-12-31, in sample) and checks before the tests

Measured auction prints were used for 99.9% of development positions (600,672 of 601,271 needed pairs were
found). All 16 rules were positive at Alpaca's costs ([results/dev.json](results/dev.json)).

**Chosen and frozen: `att-n25-u500`.** Among the 500 largest stocks, short the 25 with the highest prior-day volume
ratio that rose the day before, and buy the 25 with the lowest volume ratio:
- Net +$118,760 over five years. Daily Sharpe 1.89; worst drawdown 12%.
- By year: 2016 −$2,283; 2017 +$25,369; 2018 +$22,669; 2019 −$13,777; 2020 +$86,782.
- As in round 4, 2020 carries much of it.
- With daily open and close instead of auction prints: +$116,102 (Sharpe 1.83). The price source barely moves
  this rule.

Checks on data other than test-period returns:
- **2016 overlap** ([results/overlap.json](results/overlap.json)), 43,621 picked symbol-days. Yahoo's
  open-to-close return:
  - against the SIP daily bars: within 1 bp 90% of the time; mean difference −0.3 bp;
  - against the auction-to-auction return: within 1 bp 75% of the time; mean −0.6 bp; mean absolute 8.4 bp.
- **Test-B universe:** at least 556 names with prior close ≥ $10 on every day of 2000–2015, so the 500-name
  universe is never truncated.

## Result as pre-registered (run once, 2026-12-20): FAIL in both tests

`att-n25-u500`, $100,000 a side, Alpaca's costs ([results/test.json](results/test.json)):

| | Test A: SIP 2021–2026, auction prints | Test B: Yahoo 2000–2015, never used |
|---|---|---|
| Net at base costs | **−$57,425** | **−$24,011** |
| Day-clustered 95% CI | −$150,946 to +$34,283 | −$123,271 to +$77,744 |
| Stress (3 bp worse per fill) | −$233,238 | −$499,925 |
| At $0.005/share commission | −$211,637 | −$445,185 |
| Years positive | 3 of 6 (2026 −$48,721) | 9 of 16 |
| Worst drawdown | 70% | 69% |
| Daily Sharpe / weeks positive | −0.49 / 47% | −0.12 / 52% |
| Short leg alone / long leg alone | +$18,731 / −$76,155 | −$28,507 / +$4,497 |
| Net without the best 1% of positions | −$482,131 | −$843,824 |

Every pass condition failed in both tests. Test A used auction prints for all but 80 of 74,742 positions. Two
positions were checked by hand against the auction prints and fee schedule (GTM long and ADSK short on
2024-03-04; agreement within 2 cents).

What this says:
- The rule's development Sharpe of 1.89 did not carry over. Development profits leaned on 2020.
- Out of sample, the gross edge is about zero: base costs are under 1 bp a day on the book, and the result still
  lost.
- Cutting costs to Alpaca's levels removes the cost problem. It does not create an edge where there is none.
- The 3 bp stress (6 bp a round trip on $200,000 gross every day) shows the margin is far too thin for any
  execution slippage.

No paper bot was built for this rule, as the plan required a pass first.
