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

### Change made before the replay was run: news history starts 2026-04-29

While the data was being downloaded (2026-12-20), Alpaca's news API returned no items for any date before
2026-04-29. The oldest item in the whole archive is dated 2026-04-29 02:31 UTC; the source is now fiscal.ai,
where it used to be Benzinga. "A missing headline drops the trade" would therefore drop every trade before May
2026 for lack of data, not for lack of news. The replay is reported in two parts instead:

- **2024-01-02 to 2026-12-18, without the news filter:** every other rule unchanged.
- **2026-05-01 to 2026-12-18, the full rules (with news) and the same rules without news,** on the same days.

No replay result had been seen when this was decided. The paper bot keeps the news filter; live news works.

## Paper bot

[momentum-paper.mjs](momentum-paper.mjs) runs the same rules on the Alpaca paper account each morning.
- **Pool,** before the open: listed common stocks whose prior close is at most $18.18 (the highest price that
  can be up 10% and still be at most $20). Prior close and 20-day average volume come from SIP daily bars of
  earlier days, in today's shares.
- **Watch list,** refreshed each minute: Alpaca IEX snapshots of the pool; anything ≥ 8% above its prior close
  and within 5% of the $2–$20 band, the 20 biggest gainers. This is a loose pre-filter; the exact scanner runs
  on Yahoo's consolidated 1-minute bars. Change from the plan: Yahoo's small-cap gainers list is not used, because
  the snapshots already cover every stock in the pool.
- **Each minute** after a bar closes (plus 2 seconds), the rules run on that bar. A symbol whose newest bar Yahoo
  has not published yet is skipped for that minute. News: Alpaca's news API, last 24 hours.
- **Orders,** checked against Alpaca's order documentation on 2026-12-20:
  - Entry: a day stop-limit buy at the trigger, limit +0.5%, for one bar. Unfilled, it is cancelled and re-armed
    if the setup still holds. If Alpaca rejects the stop because the price is already above it, a marketable
    limit buy at the same cap is sent, as the replay fills at the open in that case.
  - Exit: on a fill, an OCO sell (take-profit limit at 2R, stop at the pullback low) for the shares filled. A
    bracket is not used because its exit legs only go live once the entry has filled completely; a partial fill
    would be left without a stop. The position is unprotected for the seconds between the fill and the OCO.
  - At +1R the stop leg is replaced (PATCH) with a stop at the entry price. At 11:30 the OCO is cancelled and
    whatever is still held is sold at market.
  - Size: the replay's formula at the limit price (the worst fill), on a $25,000 book.
  - Daily limits as in the rules. New entries stop if the paper result falls $2,500 below its peak.
- **Journal:** `.automation/momentum-paper/DATE.ndjson` (git-ignored). After the close, `reconcile` replays the
  same day on SIP bars for the same pool and writes `results/live/DATE.json`.
- **Scorecard after 20 sessions** (`report`): PASS (paper only) if the paper result after costs is positive, the
  SIP replay of the same days is positive, the bot took at least 60% of the replay's trades (with at least 10),
  and the result never fell $2,500 below its peak. Otherwise FAIL. A pass does not unlock real money.
- It never sends an order to a non-paper host.

## Replay result (run once, 2026-12-20)

A replay on data that earlier rounds read, so it is not evidence either way. It says what this playbook would
have done with these exact rules. Numbers are from [results/replay.json](results/replay.json): $25,000 book, no
compounding, 54,684 candidate symbol-days.

**Without the news filter, 2024-01-02 to 2026-12-18** (1,409 trades on 736 days):

| Case | Net | 95% CI (day bootstrap) | Win rate | Avg win / loss | Avg R | Days up | Weeks up | Worst drawdown |
|---|---|---|---|---|---|---|---|---|
| Base | **−$7,607** | −$25,975 to +$10,514 | 29.8% | +$324 / −$145 | −0.02 | 38.6% | 47.1% | 51% of book + peak |
| Stress | −$32,414 | −$50,361 to −$14,956 | 28.5% | +$312 / −$157 | −0.13 | 36.7% | 38.7% | more than the book |
| Optimistic | +$785 | −$17,897 to +$19,057 | 30.3% | +$328 / −$142 | +0.02 | 39.1% | 49.0% | 37% |
| IBKR | −$15,689 | −$34,056 to +$2,273 | 29.7% | +$320 / −$151 | −0.02 | 38.3% | 43.2% | 72% |

- **By year at base costs:** 2024 +$8,940, 2025 −$890, 2026 −$15,657. It worked in 2024 and stopped working.
- **Exits at base costs:** 816 stops, 285 targets, 205 time exits at 11:30, 48 stops through a gap, 21 stops in
  the entry minute, 20 targets through a gap, 7 targets in the entry minute, and 7 at the end of the data.
- **Ambiguous minutes:** 41. All 41 were resolved from SIP trade prints.

**May to December 2026, the only months with news history:**

| Case | With the news filter | Without it, same days |
|---|---|---|
| Base | −$4,809 (200 trades, CI −$10,473 to +$1,285) | −$13,415 (288 trades) |
| Stress | −$8,728 | −$18,252 |
| Optimistic | −$3,492 | −$11,821 |
| IBKR | −$5,913 | −$15,087 |

- **The news filter helps, but the rule still loses.** With news: win rate 27.5%, average R −0.14, 31% of days up.

**Spot check:** three trades were recomputed by hand from the 1-minute bars (NTRP 2024-01-03, AIFF 2025-06-20,
IMSR 2026-01-06). Trigger, stop, fill, size, breakeven move and exit all matched.

**Reading:**
- The textbook playbook (scanner, pullback break above VWAP, 2:1 bracket, daily limits) loses after realistic
  costs in this replay.
  - The average trade is close to zero R before slippage.
  - Even at the 0.05% slippage case it only breaks even over three years.
  - It is down in 2025 and 2026 at every cost level but the optimistic one in 2025.
- This matches round 1, round 3 and the ORB study: momentum entries on small caps move about enough to pay the
  spread, not more.
- Days up are 31–39%. A trader running this would have had far more losing days than winning ones.

**What happens next:**
- The paper bot runs these rules from 2026-12-21. Its scorecard after 20 sessions is the only new evidence it can
  produce.
- Given this replay, a pass is unlikely. If it fails, it will be reported as a fail.
- Real money stays locked either way.

