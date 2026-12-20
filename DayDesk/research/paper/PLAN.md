# Paper test of `fade-15-60` (pre-registered)

Written on December 20, 2026, before the first live session. Paper account only: the runner refuses any trading host other than `paper-api.alpaca.markets`.

## Why, given that the rule failed its holdout

`fade-15-60` failed its pre-registered 2026 holdout ([search plan](../search/PLAN.md)). Before shorting frictions its signals still made about +$8 per $1,000 trade in 2026. A backtest cannot show whether those shares could be borrowed, or how fills compare with the bar-open model. This test measures those things on live sessions. **It cannot reverse the failed holdout.** At best it shows whether the trade is feasible at all.

## Rule (frozen)

Identical to `fade-15-60` in `research/search/search.mjs`:
- **Signal:** a completed 5-minute bar where the 30-minute return is ≥ +15%, `rvol` ≥ 3, and the close is $1–$4.9999.
- **Liquidity:** at least $250,000 traded in the past 30 minutes.
- **Timing:** no entry in the first 15 or last 30 minutes, and the first signal only per stock per day.
- **Trade:** short at once, buy back 60 minutes after the entry bar opens.
- **Size and limits:**
  - $1,000 or 1% of the past 30 minutes' volume, whichever is smaller
  - at most 5 open positions
  - stop trading after a 5% drawdown on a $10,000 book
  - flatten by 15:55 ET

## How it runs

- **Detection:** every 5 minutes, Alpaca's real-time IEX 5-minute bars screen all 1,505 frozen stocks for an IEX 30-minute return of at least 10%. Candidates are confirmed on Yahoo's consolidated 5-minute bars, using `rvol` history from Alpaca's consolidated (SIP) bars.
- **Orders:** market short through the Alpaca paper API. The asset's `shortable` and `easy_to_borrow` flags are logged at every signal.
- **Daily reconciliation:** after each close, the exact rule is re-run on Alpaca SIP bars for the day. Signals the live runner missed are counted, not hidden.

## Measured (20 sessions from the first live session)

1. Signals found by the exact rule (reconciliation), and the share detected live.
2. The share of signals Alpaca would let us short.
3. The gap between each paper fill and the model price (the entry bar's open), in %.
4. Paper P&L as filled, and the same fills with Interactive Brokers-style fees plus a $0.02-per-share locate charge (**realistic net**).
5. Model P&L of every reconciled signal, as a forward continuation of the backtest.

## Go / no-go for even discussing real money (all must hold after 20 sessions)

- At least 40 reconciled signals.
- At least 50% of them shortable at Alpaca at signal time.
- Median entry gap no worse than −0.5% against the model.
- Realistic net > 0.
- No drawdown halt.

Real money would additionally need Interactive Brokers, a separate check that shares are borrowable there, small size, and the user's explicit approval at that time. A NO-GO ends the work on this rule.

## Deviations

- None.
