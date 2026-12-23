# Round 9 paper test: the monthly trend rule on Alpaca paper (pre-registered 2026-12-21)

Written and committed before the first paper order. The rule passed its 2007–2026 test (PLAN.md). This test asks
a different question: can the bot trade it as specified, month after month, without missing a rebalance? Profit is
not a criterion. One or two months say nothing about a rule judged over 20 years.

## The rule as the bot trades it (frozen)

- **Assets:** VTI, EFA, IEF, VNQ and GSG, with a $20,000 slot each on a $100,000 book.
- **Decision.** On the last session of each month, an asset is held for the next month if the close of the
  session before is above the mean of that close and the 9 previous month-end closes. This is the schedule a bot
  can trade (`simulate` with `delay:-1`). On 2007–2026 it made +$85,438, with a 95% CI of +$18,303 to +$151,415
  (`results-delay.json`).
- **Data.** Yahoo daily closes, the source of the test. Alpaca SIP daily closes are a cross-check: a disagreement is
  journaled, and Yahoo decides. An asset with too little data gets no signal and is left as it is.
- **Size.** floor($20,000 / that close) shares if held, otherwise 0.
- **Orders.** Each order is the target minus the current position, sent as a market-on-close order (`cls`) at least
  15 minutes before the close. Alpaca rejects `cls` orders after 15:50 ET. Client order IDs are `tr-DATE-SYMBOL`.
- **Catch-up.** A run on any other session brings the holdings to the targets of the decision that governs the
  month, at that day's close. Those targets are stored when first used. This covers:
  - the first entry;
  - a missed month end, traded at the next started session (the late schedule made +$79,052 on 2007–2026);
  - a partly filled order.
- **Venue.** Alpaca paper; `paper()` refuses any other host. Costs are reported at IBKR Canada's rates, the
  real-money venue that takes deposits and withdrawals from a Canadian bank account (bot/BROKERS.md): $0.005 a
  share, $1 minimum, plus SEC, FINRA TAF and CAT fees. Dividends are counted at 85% for US withholding.

## Procedure

- Penny starts `trend-paper.mjs run` whenever it is woken on a market day before 15:45 ET.
- After 16:20 ET on each day orders were sent, run `node research/trend/trend-paper.mjs reconcile` and commit
  `results/live/DATE.json`. The reconcile records:
  - each fill against the official closing-auction price (Alpaca SIP auctions);
  - the signals recomputed from final Yahoo data;
  - the holdings against the targets;
  - paper P&L since the start, marked at the close.

## Executions in the test

- The catch-up entry. In December 2026 the 2026-11-30 decision (closes of 2026-11-27) holds VNQ and GSG; VTI, EFA
  and IEF are in cash.
- The rebalance of 2026-12-31.
- The rebalance of 2027-01-29.

## Pass requires all of (`report`)

1. **No missed rebalance.** Both month ends were executed on the day.
2. **Signals match the model.** Every signal used equals the after-close replay.
3. **Holdings match the targets** after every execution.
4. **Fills match the close.** The median |fill − official close| is ≤ 5 bp, the stress assumption of the test, and
   no fill is more than 20 bp from the close.

The decision is IN PROGRESS until the 2027-01-29 rebalance is reconciled.

**Afterwards:**
- **PASS:** the mechanics work on paper. Real money is still locked. It needs an IBKR Canada account funded from
  a Canadian bank account, a live check of the same steps there, and the owner's explicit approval at that time.
- **FAIL:** it is reported with its cause. The rule is not re-selected.

Caveat: Alpaca paper simulates fills. A fill that matches the official close on paper may not match at IBKR.

## Operations (added 2026-12-21, before the first order; the rule and the criteria are unchanged)

The runs are scheduled from a Claude Code cloud session on the owner's Alpaca paper account, so the
owner's local Penny should leave this bot off. The journal is committed with the results
(`results/live/journal/`), so a run on one machine can be reconciled on another. Before it sends an order,
the bot asks Alpaca for its client ID, and it doesn't send an order that already exists. When a day's
journal is missing, reconcile reads that day's orders back from Alpaca by client ID and marks the file
`recovered`.

## Amendment, 2026-12-21 after the close: paper orders change from market-on-close to near-close market orders

**What happened.** The first execution, a catch-up on 2026-12-21, sent two market-on-close (`cls`) orders at
12:31 ET: buy 207 VNQ and buy 614 GSG. Alpaca's paper account accepted both, then **expired both unfilled at
16:01 ET**. The official closing prints were VNQ $95.44 and GSG $32.21. The account ended the day with no
positions.

**Under the original method, that execution fails** the "holdings match the targets" check. It is kept in
`results/live/2026-12-21.json`, and `report` lists it under `original`.

**Why.** Users on Alpaca's forum report that paper accounts don't fill auction orders reliably. Market-on-close
orders go unfilled or partly filled and then expire, or fill at the quote instead of the auction price; the same
orders fill in live trading. Alpaca's documentation describes `cls` without paper-specific rules. Sources:
- [Paper MOC orders partially fill, remainder expires](https://forum.alpaca.markets/t/paper-moc-orders-partially-fill-remainder-expires-same-setup-on-live-works/19155)
- [MOC orders getting cancelled](https://forum.alpaca.markets/t/moc-orders-getting-cancelled/1693)
- [Opening and closing market prices in paper trading](https://forum.alpaca.markets/t/opening-and-closing-market-prices-in-paper-trading/11664)
- [Alpaca: time in force](https://docs.alpaca.markets/us/docs/orders-at-alpaca.md)

So the original paper method can't test this rule on this venue.

**Amended paper method, from 2026-12-22.** Settled before any order under it:
- Same rule, signals, targets, client IDs and criteria.
- Orders are plain market orders (`time_in_force: day`), sent only from 8 to 2 minutes before the close
  (15:52–15:58 ET on full days), from a scheduled cloud task at 15:52 ET.
- Fills are still measured against the official closing auction print: median ≤ 5 bp and none worse than 20 bp.
  If near-close market orders miss that, the test fails.
- `report` counts days from 2026-12-22 and lists the earlier ones under `original`.
- With real money at IBKR, the bot would use real market-on-close orders, which IBKR supports. This paper test
  can't check those fills.

**A fix in reconcile.** The auction query used `end=DATE`, which the free data plan refuses within 15 minutes of
now ("subscription does not permit querying recent SIP data"). It now ends 20 minutes before the current time.

## Data note, 2026-12-23 (the rule and the criteria are unchanged)

At 08:14 ET on 2026-12-23, Yahoo still showed 2026-12-22 with a null close, so the 08:13 swing run planned from
the 2026-12-21 close. Planning from the real 2026-12-22 closes gives the same result: no signal. When Yahoo lacks
the close a signal needs, both bots now take that session's official closing auction price from Alpaca and journal
it as `filledFromAuction`. If that price isn't available either, they send nothing and journal a skip. As before,
the evening reconcile replays the signals on Yahoo's final closes.
