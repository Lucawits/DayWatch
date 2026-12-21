# Brokers for a Canadian resident (checked 2026-12-20)

| Broker | What it can do here | Evidence |
|---|---|---|
| Alpaca | Paper trading only. Live accounts and paid market data are not offered to Canadian residents; Alpaca is not registered in Canada. | Alpaca staff on [the Alpaca forum](https://forum.alpaca.markets/t/live-trading-availability-for-canadian-residents/7027) and [here](https://forum.alpaca.markets/t/is-the-market-data-subscription-available-in-canada/19519); non-US live trading is an [invite-only beta](https://alpaca.markets/blog/non-us-live-trading-beta). Forum posts, not a policy page. |
| Interactive Brokers Canada | IBKR's documentation restricts **Canadian-listed** products from API order entry. It does not state the same for US-listed stocks. | [TWS API notice](https://www.interactivebrokers.com/docs/tws-api/doc/notes-limitations/limitations/canadian-residents-restricted-from-programmatically-trading-canadian-products), [Web API notice](https://www.interactivebrokers.com/docs/web-api/v1/requirements-limitations/canadian-residents-restricted-from-programmatically-trading-canadian-products), [IBKR FAQ](https://www.interactivebrokers.com/support/faq/content/use-api-canada-73525898). US-stock API trading is inferred, not stated: confirm with IBKR Canada first. Funding (2026-12-21): CAD deposits from a Canadian bank by EFT, online bill payment or wire ([CAD deposits](https://www.interactivebrokers.com/support/faq/content/cad-deposits-withdrawals-1146098497), [bill payment](https://www.interactivebrokers.com/support/faq/content/deposit-funds-via-canadian-bill-38441528)). US stocks, IBKR Pro Fixed: $0.005/share, $1 minimum, max 1% of trade value ([commissions](https://www.interactivebrokers.ca/en/index.php?f=49637)). Seen through search results; the pages are not reachable from here. |
| Questrade | No automated trading for a personal app: API order placement is for partner developers only; personal apps get read-only account and market data. | Search results quoting [questrade.com/api](https://www.questrade.com/api/home) and the [API access agreement](https://www.questrade.com/disclosure/legal-notice-and-disclosures/api-access-agreement) (2026-12-21); pages not reachable from here. |
| Wealthsimple | No public trading API. | — |

PayPal: no PayPal funding route was found at any of these brokers. The broker that fits the owner's requirement (a
Canadian bank account, an API that places orders) is Interactive Brokers Canada, so round 6 ([../research/orb/ROUND6.md](../research/orb/ROUND6.md))
is judged at IBKR's commission.

The monthly trend rule (round 9, [../research/trend/PAPER.md](../research/trend/PAPER.md)) sends five orders on
one day a month, so it does not need a broker API:
- **With an API:** at IBKR Canada through IB Gateway on the owner's computer. That is not built here, and it would
  be built only after approval.
- **By hand:** at any Canadian broker that sells US-listed ETFs and takes deposits and withdrawals from a Canadian
  bank account, for example IBKR Canada, Questrade or Wealthsimple.

The swing rule (round 10, [../research/meanrev/PAPER.md](../research/meanrev/PAPER.md)) needs orders in the
opening auction on the mornings after a signal, about six a month. IBKR's order types include opening-auction
(market-on-open) orders. Confirm that with IBKR Canada before live use; it was not checked from here. By hand at
another broker, a market order placed at the open is close to that price but is not the auction.

On Alpaca paper, auction orders don't fill reliably: the first market-on-close orders, on 2026-12-21, expired
unfilled. So the paper tests use plain market orders. Trend orders go 8 to 2 minutes before the close. Swing orders
are day orders sent before the open. Both are measured against the official auction price. With real money, the
bots would use real auction orders at IBKR, which this paper test can't check.

Each needs Canadian dollars converted to US dollars. The conversion fee differs a lot between brokers, so check it
before choosing one. The test's costs assume IBKR's commission.

Real-money trading stays locked in DayWatch: it needs a strategy that passes its untouched holdout and its live
paper test, a live borrow check at the broker, and the owner's explicit approval at that time.
