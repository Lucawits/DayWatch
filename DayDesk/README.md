# DayDesk

Canadian stock scanner and paper-trading replay. No brokerage account or API key required. No orders are submitted.

## Run locally

1. Install Node.js 22 or newer from https://nodejs.org/.
2. Extract the entire ZIP. On Windows, open the folder containing desk.mjs and double-click Start-DayDesk.cmd. Keep the server window open.
3. On macOS or Linux, open a terminal in the folder containing desk.mjs and run `node desk.mjs`, then open http://127.0.0.1:8768/ on that computer.

The address works only on the computer running DayDesk. Each person runs their own copy.

## Explore

Open Buy ideas → Under C$10. Setups only hides watch candidates. Scan 100 more stocks requests additional symbols online. Saved prices work offline. Check the date on every signal. Data from Yahoo Finance can be delayed, missing or stale. The directory and saved prices are snapshots. See the app for listing sources.

Watchlists stay in the local browser. Price downloads update bars.json and history locally. To check the price filter, run `node check-prices.cjs` inside DayDesk.


## US equities: DayWatch Quant (experimental)

The separate [Quant paper trader](quant/README.md) adds an autonomous, USD-denominated opening-range strategy, a real-time US market-data adapter, recorded-session replay and independent risk limits. The Canadian scanner remains unchanged. Quant cannot place real or brokerage orders; all positions and P&L are simulated locally. The strategy is unproven.
