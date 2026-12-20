# DayWatch US
US equities dashboard with Buy Ideas, Under US$10, chart ranges and paper replay.
Install Node.js 22 or newer. Run `node desk.mjs` in DayDesk and open http://127.0.0.1:8768/. On Windows use Start-DayDesk.cmd. Stop any earlier server on port 8768 first.
Listings come from Nasdaq Trader symbol directories. ETFs and test issues are excluded. Prices are USD Yahoo Finance data. Saved data works offline. Online updates can be delayed or unavailable.
Buy Ideas uses saved five-minute bars. Under US$10 includes qualifying setups and watch candidates, with a Setups only filter. Scan 100 more stocks expands coverage. Review the date of every result. No profitability has been established.
Practice costs remain an illustrative US$9.95 plus 0.10% each way. USD cash accounting does not model CAD conversion or taxes. Browser session cutoffs are heuristic and require checking early closes against an exchange calendar.
The quant folder contains the separately configured US paper trading CLI.


## Penny, the paper bot

Open **Penny bot** in the top navigation (or http://127.0.0.1:8768/bot). Paste your Alpaca **paper** keys once; they are
stored in the git-ignored `.automation/broker.json` (mode 600) and never shown again. **Wake Penny up** during a
regular session starts both paper tests (gapfade-40 at 09:31 with market-on-close covers, and fade-15-60 all day);
**Stop and cover everything** ends them and closes paper positions. The page shows today's paper P&L, the 20-session
report card, each research round's verdict, and which brokers work from Canada ([bot/BROKERS.md](bot/BROKERS.md)).
Penny can only reach `paper-api.alpaca.markets`. Real money is locked: no strategy has passed its holdout.

After each close, reconcile with `node research/paper/short-paper.mjs reconcile` and
`node research/paper/gap-paper.mjs reconcile` (keys in `DAYWATCH_DATA_KEY` / `DAYWATCH_DATA_SECRET`).

## Market workspace

The separate [Quant research and paper-trading system](quant/README.md) adds a multi-strategy, event-driven US equities engine, a realistic execution simulator, walk-forward research with a lockbox holdout, independent risk controls and a read-only monitoring dashboard. The browser workspace covers US equities. Quant cannot place real or brokerage orders; all positions and P&L are simulated locally. **No strategy has demonstrated an edge; by default the paper system stays flat.**
For full Motion animations, run `npm install` once from `DayDesk` (the dependency is pinned in `package.json`), then start the existing Node server. No frontend build is required. The animation bundle is served locally, never from a third-party CDN. Without the dependency, the interface remains usable with native browser transitions; saved data still works offline. Reduced-motion preferences suppress entrance and state-change animations.

Run `npm test` for the frontend, automation and [historical research](research/README.md) tests. The frontend suite uses synthetic market fixtures and a DOM/canvas test double to exercise scanner selection, chart ranges, replay, and motion integration without network access. Browser visual and live-feed validation are separate checks.

## Automation

Open **Automation** in the top navigation of the local workspace. Set allocated USD capital, position and daily trade caps, share price range, per-trade risk, daily loss limit, run drawdown limit, and maximum holding period. The stock universe is determined automatically.

- **Continuous historical replay** evaluates all stocks with saved data and advances through every available session (or from a chosen date). Prices are filtered at the time of each historical bar. Cash and profit/loss carry forward, while daily risk and trade limits reset at each regular session. Replay finishes when the available history is exhausted.
- **Continuous forward paper** remains active across regular market sessions. It automatically rotates requests through the full listing directory, prioritizing held positions, pending orders, and in-range stocks. It reserves refresh capacity for other listings to expand data coverage. Actual coverage depends on source availability and rate limits. A signal generated after receipt of a completed bar can fill only at a later eligible bar. Bars older than 20 minutes after completion cannot produce orders or fills. The published NYSE calendar currently covers 2024–2027.
- **Pause entries** cancels pending purchases and continues monitoring held positions. **Stop & close** cancels entries and requests simulated exits using future eligible observations, then ends the run. Missing closing data leaves positions explicitly unresolved and ends the run. A server restart marks the prior run interrupted. The default paper buying-power model makes simulated sale proceeds available for another trade immediately, with no borrowing. Select **Wait until next session** to model a settlement restriction. A future brokerage adapter must use the actual broker's available buying power.

The default continuous breakout strategy uses the 30-minute opening range and rolling 30-minute price highs throughout the session, estimated VWAP, relative volume, and independent sizing checks. The original opening-range strategy remains selectable. The simulated broker applies the existing quant transaction-cost model, whole-share cash limits, next-bar execution, protective stops, a 2× price-risk target, maximum holding time, daily loss and run-wide drawdown limits, and a session exit window. The underlying market bars are recorded observations. Simulated fills and fees are approximations, and the strategies have no demonstrated reliable edge.

### Integrating a different API

`automation/service.mjs` accepts any provider with a symbol set (`allowed`), source name, `session(date)`, `availability()`, `savedSymbols()` and asynchronous `bars(symbols, { refresh, priority, minPrice, maxPrice })`. The last method returns `{ receivedAt, source, bars }` where each completed bar is `{ symbol, ts, open, high, low, close, volume }` with UTC millisecond timestamps. The included adapter reuses DayWatch's existing real market-data source and local cache, and refreshes a rotating batch of listings.

`automation/engine.mjs` accepts a broker adapter. The included `PaperBroker` exposes the order methods `submitOrder`, `cancelOrder`, `cancelEntries`, `requestExit`, `flatten`, `processBar`, `beginSession` and `snapshot`, plus its synchronized positions, pending orders, fills, cash availability, equity and cost model. A provider-specific implementation could implement this contract and reconcile order acknowledgements, fills and balances while leaving the strategy and frontend independent of the brokerage. The included application uses only the local paper adapter. Runtime snapshots are saved to the ignored `.automation/` directory, and completed trades can be exported from the UI.
