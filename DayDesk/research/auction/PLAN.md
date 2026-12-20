# Round 4: short yesterday's high-attention stocks in the opening auction (pre-registered 2026-12-20)

Why this round: the ORB study showed a real edge before costs that the spread then ate (break-even 2.7 bp a side).
Orders filled in the opening and closing auctions do not cross a spread. A day trade decided before 09:28 ET from
yesterday's data, entered market-on-open and exited market-on-close, costs only commission and regulatory fees.

Published basis: Berkman, Koch, Tuttle and Zhang (2012), "Paying Attention: Overnight Returns and the Hidden Cost
of Buying at the Open", JFQA 47(4): stocks that drew attention the day before open high (retail buying at the open)
and fall back during the day. Related: Lou, Polk and Skouras (2019), "A tug of war: overnight versus intraday
expected returns", JFE.

## What has been looked at before this plan

Only 2016–2020 (development): decile and cell tables of open-to-close returns (`explore.mjs`; excess over the
day's universe mean: prior-day volume 2–3× normal −7.8 bp, t −3.4; 3–5× −19.9 bp, t −3.1; prior-day gain over 10%
−53 bp, t −3.6), and 200 random development-period candidate days comparing the opening-auction print with
Alpaca's daily open: the auction averaged 4.4 bp lower (t −1.6; median 0; 127 of 199 identical). The ORB study
read 2023–2026 one-minute bars of its own picks; no open-to-close return of this universe from 2021 on has been read.

## Data and universe

Round-3 SIP daily bars (raw and split-adjusted, delisted stocks included, ETFs/funds/warrants/units/preferreds
excluded). Day t row (`data.mjs`), all known before the open: prior raw close > $5; 20-day mean dollar volume
≥ $20M; prior-day return r1; prior-day volume ÷ 20-day mean (vr); target = day-t open to close.

## Rules

- Each day, candidates: vr ≥ V, r1 ≥ X, prior close ≥ minPx. Rank by `rank` (highest first), keep the first N.
- Short $10,000 of each at the opening auction; buy back at the closing auction. Buy SPY for the total short
  notional at the open and sell it at the close (market hedge). $100,000 book, no compounding.
- Grid (32 rules): V ∈ {2, 3}; X ∈ {0, 0.05}; rank ∈ {r1, vr}; N ∈ {5, 10}; minPx ∈ {5, 20}.
- Costs: commission $0.005/share ($1 minimum, ≤1% of notional) on every order; SEC and FINRA fees on sells;
  borrow 1%/yr for the day. Stress: short entry 5 bp lower and exit 5 bp higher, SPY 1 bp worse each side.

## Selection (development 2016–2020 only)

Entry at Alpaca's daily open less 5 bp (the calibration above), exit at the daily close (the official closing
auction in all 8 checked cases). The rule with the highest daily Sharpe among those with ≥ 500 shorts is chosen
and frozen in `results/dev.json`. Rule 201 cannot be checked here (no daily lows in this store).

## Validation 2021-01-04 – 2022-12-30 and holdout 2023-01-03 – 2026-12-18 (chosen rule only, run once)

- Names under Rule 201 (prior day traded ≥10% below the close before it) are removed before ranking.
- Entry: the real opening-auction print, i.e. the largest print with condition O or Q between 09:30:00 and 09:35:00
  (09:30:00–09:30:05 first; widened if none of ≥1,000 shares). If none is found, daily open less 5 bp (counted).
  (Changed from 09:30–09:31 / ≥100 shares for download speed after the development run, before any validation or
  holdout print or return was read.)
- Pass (all): validation net > 0 at base costs; holdout net > 0 at base costs; holdout net > 0 under stress;
  day-clustered bootstrap 95% CI of holdout net above 0; at least 3 of the 4 holdout years positive; worst
  drawdown < 25% of the book. Also reported: positive days and weeks, the net without the best 1% of shorts.

## Known gaps

Historical borrow availability and locate fees for each name cannot be checked; a short that could not be
located would have been skipped. Auction size: $10,000 is small against a $20M-a-day stock. Commission-free
brokers would cut costs; the $0.005/share assumption is kept. No order is placed by any of this.

## Development result (2016–2020, in sample)

All 32 rules were positive after costs. Chosen: **v2-x0-vr-n10-p5** (prior-day volume ≥ 2× its 20-day mean, prior
day up, price ≥ $5, the 10 highest volume ratios): +$143,972 over five years, daily Sharpe 1.13, worst drawdown
18%. This is a selection on the data it is measured on; only the validation and holdout below count.
