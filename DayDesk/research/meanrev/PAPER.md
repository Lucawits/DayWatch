# Round 10 paper test: the RSI(2) swing rule on Alpaca paper (pre-registered 2026-12-21)

Written and committed before the first paper order. The rule passed its 2009–2026 test (PLAN.md). This test asks
whether the bot can trade it as specified:
- signals from each official close;
- orders in the next opening auction;
- no missed signals.

Profit is not a criterion. At about 6 trades a month, a month of trades says nothing about a rule judged on 1,208.

## The rule as the bot trades it (frozen)

- **Rule.** `r10-rsi70` on XLB, XLE, XLF, XLI, XLK, XLP, XLU, XLV and XLY, one position per ETF.
  - **Entry:** after a close above the 200-session average with Wilder RSI(2) < 10, buy at the next open.
  - **Exit:** after a close with RSI(2) > 70, sell at the next open.
- **Data.** Yahoo daily closes, the source of the test, using sessions before today only. Alpaca SIP daily closes
  are a cross-check: disagreements are journaled, and Yahoo decides.
- **Size.** floor($11,111 / the last close) shares.
- **Orders.**
  - Market-on-open (`time_in_force: opg`), sent by Penny when woken before 09:27 ET. Alpaca rejects `opg` orders
    from 09:28 to 19:00 ET.
  - Client order IDs are `mr-DATE-SYMBOL`, and a second start the same day sends nothing.
- **Missed mornings.**
  - An entry signal is used only for the next open.
  - An exit that fired on any close since entry and was not acted on is sent the next morning the bot runs.
- **Venue.** Alpaca paper; `paper()` refuses any other host. Costs are reported at IBKR Canada's rates, the
  real-money venue funded from a Canadian bank account (bot/BROKERS.md). Dividends count at 85%.

## Procedure

- Penny starts `meanrev-paper.mjs run` when woken before 09:27 ET on a market day.
- After 16:20 ET on **every** session in the window, including mornings Penny was not woken, run
  `node research/meanrev/meanrev-paper.mjs reconcile` and commit `results/live/DATE.json`. It records:
  - the model's orders for that open, replayed on final Yahoo closes;
  - the orders sent;
  - each fill against the official opening-auction print (Alpaca SIP auctions, condition O);
  - holdings against the model;
  - paper P&L since the start.

## Window

The window is 20 sessions from the first run. It is extended until at least 2 orders have filled, and ends after 60
sessions at most.

## Pass requires all of (`report`)

1. **Every signal traded.** Every model order in the window was sent for that open.
2. **Signals match the model.** The orders sent equal the replay's orders.
3. **Holdings match the model** after every session.
4. **Fills match the opening print.** The median |fill − official opening print| is ≤ 5 bp, the stress assumption of
   the test, and no fill is more than 20 bp from the print.

**Afterwards:**
- **PASS:** the mechanics work on paper. Real money is still locked. It needs a broker funded from a Canadian bank
  account that takes opening-auction orders (IBKR Canada, to be confirmed), a live check there, and the owner's
  explicit approval.
- **FAIL:** it is reported with its cause, and the rule is not re-selected.

Caveat: Alpaca paper simulates fills, and a paper fill at the opening print does not prove a live one.

## Operations (added 2026-12-21, before the first order; the rule and the criteria are unchanged)

The runs are scheduled from a Claude Code cloud session on the owner's Alpaca paper account, so the
owner's local Penny should leave this bot off. The journal is committed with the results
(`results/live/journal/`), so a run on one machine can be reconciled on another. Before it sends an order,
the bot asks Alpaca for its client ID, and it doesn't send an order that already exists. When a day's
journal is missing, reconcile reads that day's orders back from Alpaca by client ID and marks the file
`recovered`.

## Amendment, 2026-12-21 after the close: paper orders change from opening-auction orders to day orders sent before the open

**What happened.** On 2026-12-21 the trend bot's market-on-close orders on this same Alpaca paper account expired
unfilled (research/trend/PAPER.md, amendment of the same date). Users on Alpaca's forum report the same for
opening-auction orders on paper: they go unfilled, or partly fill and then expire.
[Source](https://www.quantconnect.com/forum/discussion/9463/paper-trading-alpaca-market-order-opg-not-executing/);
see also the sources in the trend amendment.

This bot has sent no orders yet. On 2026-12-21 the run came after 09:27 ET, logged a skip, and had no signal.
That day is kept in `results/live/2026-12-21.json` and listed under `original` in `report`.

**Amended paper method, from 2026-12-22.** Settled before any order:
- Same rule, signals, sizes, client IDs and criteria.
- Orders are plain market orders (`time_in_force: day`), still sent by 09:27 ET. Alpaca holds an order sent
  before the open and fills it once the market opens.
- Fills are still measured against the official opening auction print: median ≤ 5 bp and none worse than 20 bp.
- The 20-session window starts at the first run from 2026-12-22.
- With real money at IBKR, the bot would use real market-on-open orders, which this paper test can't check.

## Data note, 2026-12-23 (the rule and the criteria are unchanged)

At 08:14 ET on 2026-12-23, Yahoo still showed 2026-12-22 with a null close, so the 08:13 swing run planned from
the 2026-12-21 close. Planning from the real 2026-12-22 closes gives the same result: no signal. When Yahoo lacks
the close a signal needs, both bots now take that session's official closing auction price from Alpaca and journal
it as `filledFromAuction`. If that price isn't available either, they send nothing and journal a skip. As before,
the evening reconcile replays the signals on Yahoo's final closes.
