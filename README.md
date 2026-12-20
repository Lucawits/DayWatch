# DayWatch

DayWatch is a local US-equity market dashboard and paper-trading research workspace. It includes a stock screener, charts, simulated execution, and historical strategy comparisons. It does not send orders to a broker.

## Run locally

With Node.js 24.2 or later, open a terminal in the repository and run

```sh
cd DayDesk
node desk.mjs
```

Open [DayWatch](http://127.0.0.1:8768/) and select **Automation → View strategy tests on unseen stocks**. The [research page](http://127.0.0.1:8768/research#logistic) uses the included snapshot unless a new local report is available. The snapshot also opens directly as [a standalone HTML file](DayDesk/research/snapshot/research.html) after download. Market refreshes require internet access.

## Research snapshot

The studies use historical data through December 18, 2026 and simulated fills. None of the 192 timing configurations passed across all four stock groups. The report includes costs, losing tests and limitations.

- [Entry and exit comparisons](DayDesk/research/snapshot/all-penny/logistic-configurations.csv)
- [Featured simulated trades](DayDesk/research/snapshot/all-penny/logistic-ledgers.csv)
- [Stock-level forecast coverage](DayDesk/research/snapshot/all-penny/stock-results.csv)
- [Market-wide simulated trades](DayDesk/research/snapshot/all-penny/paper-trades.csv)
- [Research methods and commands](DayDesk/research/README.md)
- [Application documentation](DayDesk/README.md)

The public snapshot contains research outputs, fitted models and group definitions. It excludes local user state and bulk market caches. Reproducing historical runs requires the original data. Provider windows move over time.

## Tests

From DayDesk, run the application, research and quantitative tests with

```sh
node --test workspace.test.cjs automation/automation.test.mjs research/*.test.mjs quant/engine.test.mjs quant/feed.test.mjs quant/test/*.test.mjs
```
