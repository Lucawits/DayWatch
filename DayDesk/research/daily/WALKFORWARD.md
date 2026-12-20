# Walk-forward on past data (pre-registered 2026-12-20, before running)

The owner asked for a result from past data only, with no forward test. A walk-forward test is the honest way to do
that: every year is traded by a rule chosen only from the years before it.

## Method (no new parameters)

- Rules, universe, entry, exit, stops and costs: exactly round 3 (`daily.mjs` with amendment 1), 38 rules.
- Each year Y from 2017 to 2026, using only trades dated before Y-01-01, a rule is eligible if it has ≥ 150 trades,
  net > 0, stressed net > 0, at least 60% of its past calendar years positive, and net per trade above the
  same-side random benchmark. The eligible rule with the highest stressed net per trade trades year Y.
  If none is eligible, the bot stays flat that year.
- $1,000 per trade, $10,000 book, as before.

## Reported

Net per year and in total, at base costs and with doubled slippage; the rule chosen each year; day-clustered
bootstrap 95% CI; drawdown; total without the five best trades. Drawdown scales with trade size; the size is not
tuned here.

## Caveat

The rule family and cost model were designed before any of this was run, but the author has already seen round 3
(including the 2023–2026 holdout). The walk-forward removes look-ahead from the *selection*, not from the design.
It is the best evidence past data can still give, not a guarantee of future profit.

## Result (run once, 2026-12-20)

958 trades over 2017–2026: **+$5,782.53 at base costs (+$6.04/trade), −$15,440.08 with doubled slippage**;
bootstrap 95% CI [−$14,204, +$24,777]; worst drawdown 52% of the $10,000 book; +$2,082 without the five best trades.
Chosen rules: none in 2017–2018, runnerfade-60 (2019 +$2,839, 2020 −$3,432), runnerfade-100 (2021 +$1,662,
2022 −$1,338), gapfade-40 (2023 +$191, 2024 +$4,230, 2025 +$1,630), none in 2026.

Verdict: no reliable edge. The base-cost total is positive but within noise, depends on optimistic costs, and
carries drawdowns a small account cannot survive. Past data does not support trading this with real money.

## Addendum: measured costs (pre-registered 2026-12-20, before fetching quotes)

The walk-forward's selections and trades stay exactly as above. Only the cost of each trade is recomputed from
past market data instead of assumptions:

- Entry: the short sells at the 09:30-bar close minus the **measured half spread** (median of the first 50 SIP
  NBBO quotes after 09:31 that day) plus 0.10% impact.
- Exit: market-on-close fills at the official close; no slippage.
- Commission, SEC/TAF fees and borrow as before; locate $0.02/share, and a second case with $0.05/share.

Reported: walk-forward total, per year, bootstrap CI, drawdown and without the top five, for both locate cases.
The result stands whichever way it goes.

### Measured-cost result (run once, 2026-12-20; all 958 trades had quotes)

- Locate $0.02/share: **+$13,252.37** (+$13.83/trade), bootstrap 95% CI [−$6,658, +$32,147], drawdown 38%,
  +$9,550 without the top five; 2019 +$3,345, 2020 −$1,672, 2021 +$2,035, 2022 −$992, 2023 +$705,
  2024 +$5,600, 2025 +$4,232.
- Locate $0.05/share: **−$407.83**, CI [−$20,308, +$18,595], drawdown 66%.

Verdict: measured spreads and market-on-close exits roughly double the base-cost result, but the edge is about
$0.03 per share, so it is erased by a $0.05 locate, and the CI still includes losses at $0.02. Historical locate
fees for these stocks are unknown, and hard-to-borrow gappers often cost more than $0.05 or cannot be borrowed.
Still no reliable edge.
