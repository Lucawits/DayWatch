# DayWatch US
US equities dashboard with Buy Ideas, Under US$10, chart ranges and paper replay.
Install Node.js 22 or newer. Run `node desk.mjs` in DayDesk and open http://127.0.0.1:8768/. On Windows use Start-DayDesk.cmd. Stop any earlier server on port 8768 first.
Listings come from Nasdaq Trader symbol directories. ETFs and test issues are excluded. Prices are USD Yahoo Finance data. Saved data works offline. Online updates can be delayed or unavailable.
Buy Ideas uses saved five-minute bars. Under US$10 includes qualifying setups and watch candidates, with a Setups only filter. Scan 100 more stocks expands coverage. Review the date of every result. No profitability has been established.
Practice costs remain an illustrative US$9.95 plus 0.10% each way. USD cash accounting does not model CAD conversion or taxes. Browser session cutoffs are heuristic and require checking early closes against an exchange calendar.
The quant folder contains the separately configured US paper trading CLI.


## Market workspace

The separate [Quant research and paper-trading system](quant/README.md) adds a multi-strategy, event-driven US equities engine, a realistic execution simulator, walk-forward research with a lockbox holdout, independent risk controls and a read-only monitoring dashboard. The browser workspace covers US equities. Quant cannot place real or brokerage orders; all positions and P&L are simulated locally. **No strategy has demonstrated an edge; by default the paper system stays flat.**
For full Motion animations, run `npm install` once from `DayDesk` (the dependency is pinned in `package.json`), then start the existing Node server. No frontend build is required. The animation bundle is served locally, never from a third-party CDN. Without the dependency, the interface remains usable with native browser transitions; saved data still works offline. Reduced-motion preferences suppress entrance and state-change animations.

Run `npm test` for the frontend regression suite. It uses synthetic market fixtures and a DOM/canvas test double to exercise scanner selection, chart ranges, replay, and motion integration without network access. Browser visual and live-feed validation are separate checks.

## Automation

Open **Automation** in the top navigation of the local workspace. Set the symbol universe, allocated USD capital, position and trade caps, share price range, per-trade risk, daily loss limit, and maximum holding period.

- **Historical replay** runs the strategy on a selected saved market session in chronological order. Playback advances automatically and shows paper orders, fills, completed trades, positions and profit/loss.
- **Forward paper** runs one regular market session. Before the open it waits; during the session it polls the existing DayWatch market-data source. A signal generated after receipt of a completed bar can fill only at an eligible later bar. Bars older than 20 minutes after completion cannot produce orders or fills. Allow for delayed market data. The published NYSE calendar currently covers 2024–2027.
- **Pause entries** cancels pending purchases and continues monitoring held positions. **Stop & close** cancels entries and requests simulated exits using future eligible observations. Missing closing data leaves positions explicitly unresolved. A server restart marks the prior run interrupted. New runs start with their configured allocation; same-session sale proceeds are excluded from available spending cash.

The initial strategy uses a 30-minute opening range, estimated VWAP, relative volume and an independent sizing check. The simulated broker applies the existing quant transaction-cost model, whole-share cash limits, next-bar execution, protective stops, a 2× price-risk target, maximum holding time, loss/drawdown limits and a session exit window. The underlying market bars are recorded observations. Simulated fills and fees are approximations, and the strategy has no demonstrated reliable edge.

### Integrating a different API

`automation/service.mjs` accepts any provider with a symbol set (`allowed`), source name, `session(date)`, `availability()`, `savedSymbols()` and asynchronous `bars(symbols, { refresh })`. The last method returns `{ receivedAt, source, bars }` where each completed bar is `{ symbol, ts, open, high, low, close, volume }` with UTC millisecond timestamps. The included adapter reuses DayWatch's existing real market-data source and local cache.

`automation/engine.mjs` accepts a broker adapter. The included `PaperBroker` exposes the order methods `submitOrder`, `cancelOrder`, `cancelEntries`, `requestExit`, `flatten`, `processBar` and `snapshot`, plus its synchronized positions, pending orders, fills, cash availability, equity and cost model. A provider-specific implementation could implement this contract and reconcile order acknowledgements, fills and balances while leaving the strategy and frontend independent of the brokerage. The included application uses only the local paper adapter. Runtime snapshots are saved to the ignored `.automation/` directory, and completed trades can be exported from the UI.
