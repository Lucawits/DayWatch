# Small-cap momentum bot ("gap and go"), paper only (written 2026-12-20, before the replay)

## What it is

This is the playbook most retail day traders use:
1. Find the morning's biggest movers on news.
2. Buy the first pullback that breaks to a new high while the stock is above VWAP.
3. Keep a tight stop under the pullback and take profit at twice the risk.
4. Be done by 11:30.
5. Stop for the day after two losses.

The rules are in [rules.mjs](rules.mjs). The same code runs the replay and the paper bot.

## Honest background

- **Pieces of this were tested before and lost after costs:**
  - momentum, new high of day and VWAP reclaim on penny stocks: round 1, [search/PLAN.md](../search/PLAN.md);
  - gap-and-go held to the close: round 3, [daily/PLAN.md](../daily/PLAN.md);
  - the opening-range breakout: [orb/PLAN.md](../orb/PLAN.md).
- **The whole playbook has not been run as one rule.**
- **Studies of real day traders find most lose money.** Chague, De-Losso and Giovannetti (2019): 97% of
  Brazilian futures day traders who kept at it for 300+ days lost money. Barber, Lee, Liu and Odean report
  similar results for Taiwan.
- **The 2024–2026 one-minute data used below was read by earlier rounds**, so the replay is a replay, not
  proof. It shows how the bot would have behaved, not whether it will make money.
- **Alpaca does not open live accounts for Canadian residents** ([bot/BROKERS.md](../../bot/BROKERS.md)), so the
  bot trades the Alpaca paper account. Real money stays locked.

## Rules

- **Scanner,** at the close of each 1-minute bar from 09:30 to 11:00 ET. All of these must hold:
  - last price $2–$20;
  - at least 10% above the prior close (split-adjusted);
  - relative volume of at least 5: volume since 09:30 ÷ (20-day average daily volume × minutes elapsed ÷ 390);
  - at least one Alpaca news item (Benzinga) for the symbol in the 24 hours before that minute.

  Float is not used: no free source has it.
- **Setup:**
  - The last price is above session VWAP. VWAP is from 09:30, on (high + low + close) ÷ 3.
  - The high of day was set at least two bars ago, and every bar since has a lower high. This is the pullback.
- **Order** for the next minute only:
  - buy stop at the high of day + $0.01, limit 0.5% above;
  - stop at the pullback low − $0.01;
  - target at trigger + 2 × (trigger − stop);
  - skipped if the stop is more than 10% away.
- **Management:**
  - Once the price reaches +1R, the stop moves to the entry price.
  - Anything still open is sold at 11:30.
- **Size:** risk 1% of equity, capped at 20% of equity in one stock.
- **Limits:**
  - one position at a time; if several stocks set up in the same minute, the biggest gainer goes first;
  - at most 3 trades a day and one per stock;
  - no new trades after 2 losses or a 2% loss on the day.

## Replay (2024-01-02 to 2026-12-18; Alpaca SIP)

- **Universe:** round-3 symbols (exchange-listed common stocks, delisted included; ETFs, funds, warrants, units
  and preferreds excluded).
- **Data:**
  - Daily bars select the symbol-days that could pass the scanner: high ≥ 1.10 × prior close, low ≤ $20,
    high ≥ $2, and day volume ≥ 1.154 × the 20-day average. 1.154 is the least an rvol of 5 needs by 11:00.
  - 1-minute bars cover 09:30–11:31; news from Alpaca's news API.
  - Bars where the stop and target, or the entry and the stop, fall in the same minute are resolved from SIP
    trade prints (excluding conditions that cannot set a bar's high or low) when the prints reproduce the bar.
    Otherwise the worst case applies: stop.
- **Book:** $25,000, no compounding.
- **Costs:**

  | Case | Commission | Slippage per stop or market fill |
  |---|---|---|
  | Base | Alpaca, none (SEC and TAF on sells) | max($0.01, 0.25%) |
  | Stress | same | max($0.02, 0.50%) |
  | Optimistic | same | max($0.01, 0.05%) |
  | IBKR | $0.0035 a share (min $0.35, max 1%) | base |

  - Base: about half the median quoted spread of 0.53% that round 3 measured on penny gappers at 09:31.
  - Stress: the full spread.
  - Optimistic: the ORB study's figure.
  - Take-profit fills are limit orders, with no slippage.
  - Change from the plan, made before any replay: the plan said 0.05%. Round 3's spread measurements show that
    would flatter small caps, so it is reported only as the optimistic case.
- **Report:** net; win rate; average win and loss; trades; days and weeks positive; worst drawdown; by year.
  - Also: a no-news variant, to see what the news filter does.
  - Ambiguous bars: how many were resolved and how many fell back to the worst case.

## Paper bot

[momentum-paper.mjs](momentum-paper.mjs) runs the same rules on the Alpaca paper account each morning.
- Candidates: IEX snapshots of the small-cap pool and Yahoo's small-cap gainers.
- Bars: Yahoo 1-minute charts.
- Average volume: Alpaca SIP daily bars from earlier days. News: Alpaca's news API.
- Orders: a stop-limit buy with a bracket (take-profit limit, stop-loss stop), replaced each minute while the
  setup holds. The stop is moved to breakeven at +1R. Positions are closed at 11:30.
- After the close, `reconcile` replays the same day on SIP bars and compares it with the paper fills.
- It never sends an order to a non-paper host.
