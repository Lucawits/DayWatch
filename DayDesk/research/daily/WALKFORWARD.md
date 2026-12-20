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
