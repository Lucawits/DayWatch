# 5-minute opening-range breakout on Stocks in Play (pre-registered 2026-12-20, before any data is read)

A published day-trading strategy, tested as published on data after its sample. Nothing is tuned.

Source: Zarattini, Barbon and Aziz, "A Profitable Day Trading Strategy For The U.S. Equity Market", Swiss Finance
Institute Research Paper 24-98 (SSRN 4729284, February 2024); sample January 2016 – December 2023, reported about
41.6% a year for the top-20 Stocks in Play. The paper itself could not be fetched from this environment; the rules
below follow consistent secondary summaries (CXO Advisory, QuantifiedStrategies, Tradoki, two GitHub replications).
Two replications report the strategy failing after costs.

## Rules

- Universe on day t (known before the open): raw official open > $5; mean daily volume over the prior 14 sessions
  ≥ 1,000,000 shares; ATR(14) (mean true range of the prior 14 sessions) > $0.50. Listed common stocks, delisted
  ones included (round-3 symbol list and name filter).
- Relative volume (RV) = volume of the 09:30–09:35 bar ÷ mean 09:30–09:35 volume over the prior 14 sessions
  (at least 10 available). Stocks in Play: RV ≥ 1.00; the 20 highest RV each day.
- Opening range = high and low of 09:30–09:35 (from one-minute bars). Opening candle up (09:35 price > 09:30 open):
  buy stop at the range high; down: sell-short stop at the range low; unchanged: no trade. Orders live from 09:35.
- Stop loss at 10% of ATR(14) from the entry price. Otherwise exit at the official close (market-on-close).
- Sizing: $100,000 book (fixed, no compounding); shares = min(1% of book ÷ stop distance, 20% of book ÷ entry
  price), so at most 4× total exposure across 20 positions.

## Fills and costs

- Stop entries fill at the stop price, or at the bar's open if it gaps through, plus slippage of max($0.01, 0.05%).
  Stop exits likewise. If the entry bar's range also reaches the stop, the trade counts as stopped in that bar.
  Market-on-close exits fill at the official close with no slippage.
- Commission $0.005/share ($1 minimum, ≤ 1% of notional), SEC/FINRA fees on sells, borrow 1%/yr on shorts.
- Stress: slippage ×3.

## Periods

- Implementation check (in the paper's sample): 2023. If 2023 is not clearly positive before costs, the
  implementation is suspect and that is reported.
- **Out-of-sample test: 2024-01-02 to 2026-12-18**, after the paper's sample and its publication.

## Pass (all required, out-of-sample only)

Net > 0 at base costs; net > 0 under stress; day-clustered bootstrap 95% CI of net above 0; at least 2 of the
years 2024, 2025, 2026 positive; worst peak-to-trough drawdown < 25% of the book. Run once; a failure is reported.

## Result as pre-registered (run once, 2026-12-20): FAIL, and the implementation check failed too

`results-v1.json`. 2023 (in the paper's sample) lost $92,915 **before costs** over 4,065 trades, so by the rule
above the implementation is suspect. Out of sample 2024–2026: gross −$424,352, base −$798,739 (CI −$865,834 to
−$728,251), stressed −$1,297,438, every year negative. All five pass conditions fail.

Diagnosis (gross, 2023): 2,074 of 4,065 trades hit the stop level somewhere inside their one-minute entry bar and were
counted as stopped there (−$161,833). The other 1,991 trades made +$68,918. A stop at 10% of daily ATR is narrower
than many one-minute ranges of a stock in play, and a bar does not say whether its low came before or after the
breakout, so the pre-registered convention treats every such bar as the worst case. That choice, not the signal,
decides the result. Dropping those trades would be cherry-picking; they have to be resolved.

## Amendment 1 (written 2026-12-20 after the v1 result above, before any trade print is fetched)

Post hoc: it follows a failed result and is labelled as such. It changes no parameter, filter or period; it replaces the
worst-case guess about the entry minute with what the consolidated tape recorded.

- For every trade whose entry minute's range reaches its stop (taken at stress ×3, the widest set), fetch the SIP
  trades of that minute (`/v2/stocks/trades`, feed=sip). Drop prints with a condition that cannot set a bar's
  high/low (B C G H I M N P Q R T U V W Z 4 7 9: odd lots, average-price, out-of-sequence, extended-hours, official
  open/close reports and the like).
- Check: the remaining prints must reproduce that minute bar's high and low exactly. If they do not, or there are
  none, the minute stays **unresolved** and keeps the v1 worst case.
- Otherwise: the entry is the first print at or beyond the trigger; if any later print in that minute reaches the
  stop, the trade is stopped there (as in v1), else it carries on and later bars are checked as before.
- Fills, sizes, costs, the 2023 implementation check and the five pass conditions are unchanged. Reported in
  `results-ticks.json` with counts of clear / stopped / unresolved minutes. Run once.

What this cannot fix: stops and entries are still assumed to fill at their level plus slippage, and one print's order
among many in the same millisecond is taken as reported.

## Result with amendment 1 (run once, 2026-12-20): FAIL after costs; the edge before costs is real but too thin

`results-ticks.json`. The prints matched the minute bar's high and low in every fetched minute but one (left
unresolved, worst case). Of 2,074 ambiguous 2023 entry minutes (gross), 1,181 were clear and 892 really stopped.

| | Trades | Gross | Base costs | Stress ×3 |
|---|---|---|---|---|
| 2023 (implementation check) | 4,065 | **+$22,385** | −$87,251 | — |
| 2024–2026 out of sample | 11,775 | **+$127,046** (2024 +$89,688, 2025 +$15,239, 2026 +$22,119; drawdown 14%) | −$237,601 (CI −$337,398 to −$131,140; drawdown 215%) | −$840,092 |

All five pass conditions fail. Before costs the published signal holds up out of sample, in every year, on a
$100,000 book. After costs it loses heavily: the average trade is $19,952 of stock (735 shares) and makes $10.79
gross, so break-even is **2.7 bp, about $0.0073 a share, per side, all-in**. Commission alone is assumed at
$0.005 a share, and a stop order on a stock in play at the open slips more than the remaining fraction of a cent.
The paper's figure rests on a commission of about $0.0035 a share and no slippage, which is where the difference
lies. Base slippage also raises the stop-out count (3,520 vs 2,988 gross), because a worse entry puts the stop closer.

Not done, on purpose: no cheaper execution model, smaller universe or other variant is tried on 2024–2026, because
it has now been seen; a variant judged on it would be selected on its own test.
