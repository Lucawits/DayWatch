# DayWatch Quant — US equity paper trader

Experimental autonomous intraday strategy with a local USD paper ledger. This is a **research tool, not an investment product**. It cannot submit orders to any brokerage, does not use personal savings, and has not established a profitable edge. The original Canadian DayDesk is unchanged.

## Quick start (no credentials or dependencies)

Use Node.js 22 or newer. From the repository root:

```sh
cd DayDesk/quant
npm test
npm run demo
```

The demo uses a **synthetic symbol and invented quotes**, not historical performance. It checks that the entry, risk checks, simulated fills, exit and ledger work. Decision latency measures local synchronous processing only, not feed latency or exchange execution.

## Run a recorded-session simulation

```sh
node cli.mjs --demo --record recordings/demo.ndjson
node cli.mjs --replay recordings/demo.ndjson
```

The NDJSON format records one version-1 session header with exchange open/close timestamps (UTC milliseconds), symbols, feed and strategy config. Each subsequent event has `kind: "event"`, `receivedAt` (UTC milliseconds), and `event` (`type: "bar"` with OHLCV and minute-open `ts`, or `type: "quote"` with bid, ask, sizes in shares or a conservative lower bound, and `ts`). `clock` and `halt` records preserve time and safety transitions. Replay uses receipt order, not future data. The recorded config is reused unless `--config FILE` is passed. A recording ending with open exposure is explicitly reported and returns a nonzero exit code.

Recordings contain market data, not credentials. Keep them out of commits, and only store data as permitted by your provider's license. An existing output file is never overwritten.

## Live data, simulated trading

1. Obtain your own Alpaca paper-account **market-data** credentials and verify that your account is eligible for the feed. This adapter never submits paper or live brokerage orders. Keep secrets outside Git and provide them through your process environment (`DAYWATCH_DATA_KEY`, `DAYWATCH_DATA_SECRET`). Do not paste them into source files or chat.
2. Optionally set `DAYWATCH_FEED` to `iex` (default) or `sip`, subject to your data subscription. IEX represents one exchange, not the consolidated market; use its limitations when evaluating results. Delayed feeds are rejected. The default sample universe is an illustrative set of 12 NYSE/NASDAQ-listed equities, not a recommendation. Up to 30 symbols in IEX mode; SIP can be configured for up to 200, subject to provider limits.
3. Run before the US regular session opens. The program checks the exchange calendar for the current Eastern date, including holidays and early closes. It runs for one session, ending automatically at close. Run separately each session. If started late, any symbol missing opening bars is ineligible. An unexpected disconnect ends the run; it does not resume positions or claim a successful exit.

```sh
node cli.mjs --stream --symbols AAPL,MSFT,AMZN --config config.example.json
```

The command logs periodic paper status as JSON and records incoming events for reproducible replay in `recordings/`. At close it prints the complete simulated trade ledger, realized net P&L, marked equity, drawdown, expectancy, open exposure, and local decision latency. Press Ctrl+C to stop manually. No money or real account is accessed. A nonzero exit code indicates a failure or unresolved simulated exposure.

Reference: [Alpaca real-time stock data](https://docs.alpaca.markets/us/docs/real-time-stock-pricing-data), [WebSocket protocol](https://docs.alpaca.markets/us/docs/streaming-market-data), [exchange calendar](https://docs.alpaca.markets/us/reference/legacycalendar), [IEX vs SIP](https://docs.alpaca.markets/us/docs/market-data-faq).

## Strategy hypothesis

- Long-only, cash-only, no overnight entry. Build a 30-minute opening range and approximate VWAP from completed one-minute bars; require uninterrupted opening data and sufficient opening liquidity.
- After the range is complete, require an upside close crossing the range high, above VWAP, with elevated volume versus the previous six bars and a fresh narrow quote. A signal may fill only on a later, fresh quote after the signal was received, if the price remains above the breakout and does not exceed its maximum chase price.
- Size using the simulated account budget, current executable ask plus adverse price adjustment, estimated fees and stop distance. Entry is limited to observed conservative quote liquidity. Exit on stop, target, time limit or end-of-session. At exit, use a subsequently observed bid with adverse price adjustment, not the target or bar close. Gaps may exceed modeled risk.
- The independent risk engine caps simultaneous positions, trades, trade notional and daily exposure. It halts entries on stale held-position quotes, daily loss threshold, insufficient exit liquidity, operator stop or feed failure. The virtual ledger never reuses same-session sale proceeds. Closing all positions is an objective, not a guaranteed fill: if the necessary quote is unavailable, the position remains explicitly unresolved.

Defaults in `engine.mjs` and `config.example.json` are unvalidated simulation parameters. Changing thresholds to maximize in-sample profit risks overfitting.

## Validation and limitations

- Automated tests cover causal fills, duplicate/out-of-order input, missed opening bars, risk sizing, insufficient liquidity, adverse stops, time exits, stale quote and loss-limit halts, cash accounting, calendar/DST, subscription/error handling and reproducible replay.
- The simulator is intentionally conservative but simplified. It does not model order queue priority, true partial fills, latency-dependent routing, full market depth, auction execution, halts, corporate actions or fees charged by a specific broker. Quote sizes from Alpaca are round lots; the adapter uses their raw count as a lower bound on shares instead of assuming a round-lot size. The IEX feed can miss trades and quotes elsewhere. Same-millisecond duplicate/out-of-order quotes are discarded.
- Do not infer profitability from the demo. Before strategy evaluation, acquire sufficiently long, licensed historical tick/quote data, account for corporate actions and survivorship bias, validate independently held-out dates with realistic costs, and compare with a market benchmark. Then collect forward paper sessions. Replay of a single session is not a statistically meaningful backtest.
- This PR has no live-order implementation. Direct brokerage integration, portfolio reconciliation, durable broker state, verified real-time entitlements, actual historical research and independent live-environment validation are separate milestones. Neither credentials nor a funded account are required to run the offline tests or demo.

Files: `engine.mjs` (strategy, risk and simulated ledger), `feed.mjs` (read-only stream/calendar), `replay.mjs` (causal replay/demo), `cli.mjs` (session runner and durable journal), `*.test.mjs` (offline regression tests).
