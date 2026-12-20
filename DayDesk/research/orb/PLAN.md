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
