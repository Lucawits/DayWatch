# Brokers for a Canadian resident (checked 2026-12-20)

| Broker | What it can do here | Evidence |
|---|---|---|
| Alpaca | Paper trading only. Live accounts and paid market data are not offered to Canadian residents; Alpaca is not registered in Canada. | Alpaca staff on [the Alpaca forum](https://forum.alpaca.markets/t/live-trading-availability-for-canadian-residents/7027) and [here](https://forum.alpaca.markets/t/is-the-market-data-subscription-available-in-canada/19519); non-US live trading is an [invite-only beta](https://alpaca.markets/blog/non-us-live-trading-beta). Forum posts, not a policy page. |
| Interactive Brokers Canada | IBKR's documentation restricts **Canadian-listed** products from API order entry. It does not state the same for US-listed stocks. | [TWS API notice](https://www.interactivebrokers.com/docs/tws-api/doc/notes-limitations/limitations/canadian-residents-restricted-from-programmatically-trading-canadian-products), [Web API notice](https://www.interactivebrokers.com/docs/web-api/v1/requirements-limitations/canadian-residents-restricted-from-programmatically-trading-canadian-products), [IBKR FAQ](https://www.interactivebrokers.com/support/faq/content/use-api-canada-73525898). US-stock API trading is inferred, not stated: confirm with IBKR Canada first. |
| Questrade | Unverified. Order placement through the API is reported as partner-only. | [Order call docs](https://www.questrade.com/api/documentation/rest-operations/order-calls/accounts-id-orders) could not be fetched from this environment. |
| Wealthsimple | No public trading API. | — |

Real-money trading stays locked in DayWatch: it needs a strategy that passes its untouched holdout and its live
paper test, a live borrow check at the broker, and the owner's explicit approval at that time.
