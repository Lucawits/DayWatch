# Paper test of gapfade-40 (pre-registered 2026-12-20, before any live session)

gapfade-40 failed its 2023–2026 holdout (research/daily/PLAN.md): +$18,859 at base costs, −$2,347 with doubled
slippage, bootstrap CI including zero, 39% drawdown. Quoted spreads at 09:31 (median 0.53%) suggest the base
costs may be realistic, but quotes do not show fills or borrow. This test measures exactly that. **It cannot
show the rule is profitable**: about one trade a day for 20 sessions is far too few. It can only show whether
live execution matches the backtest's base-cost assumptions, or kill the rule if it does not.

## Rule (frozen; `research/daily/daily.mjs` SHA in `research/daily/results/selection.json`)

Penny universe: active listed stocks (same name filter as round 3), raw open $0.50–$10, ≥20 prior daily bars,
20-day mean raw dollar volume ≥ $1M. Signal: official open ≥ 40% above the prior split-adjusted close.
Up to five per day, largest gap first. Short $1,000 (whole shares) right after 09:31 ET, cover with a
market-on-close order. No stop.

## Live mechanics (Alpaca paper only)

- Before the open: SIP daily bars of the previous 40 calendar days build the pool (pool prior close ≤ $7.15).
- From 09:31:05 ET: IEX snapshots for the pool flag any stock trading ≥30% above its prior close; Yahoo
  one-minute bars confirm the official open and the 40% gap. Shortable/easy-to-borrow flags are logged.
- Entry: market sell, client order id `g40-DATE-SYMBOL`; once filled, a `cls` (market-on-close) buy,
  `g40c-DATE-SYMBOL`. Entries stop for good once realized realistic P&L is 20% of $10,000 below its peak.
- Runs beside the fade-15-60 test on the same paper account; a symbol already held is skipped.

## Reconcile after 16:20 ET (SIP)

The exact backtest (`daily.mjs` `triggers` and `trade`) runs on that day's SIP data and is compared with the
live journal: signals found, entry price against the model's 09:30-bar close, cover against the official
close, and realistic net (round-3 costs on live fill prices).

## After 20 sessions: GO for continued paper trading only if all hold

1. ≥ 80% of model signals were detected live (and ≥ 10 model signals in total).
2. ≥ 50% of model signals were shortable at Alpaca.
3. Median adverse entry versus the model base ≤ 0.75% (the base-case assumption).
4. Median cover versus the official close within 0.5%.
5. No 20% drawdown halt.

Profit or loss over 20 sessions is reported but is not a criterion. A GO is not a go for real money: that
still needs a strategy whose untouched holdout passed, a broker usable from Canada (Interactive Brokers
Canada, to be confirmed), its borrow availability, and the owner's explicit approval at that time.
