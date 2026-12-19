# DayWatch US
US equities dashboard with Buy Ideas, Under US$10, chart ranges and paper replay.
Install Node.js 22 or newer. Run `node desk.mjs` in DayDesk and open http://127.0.0.1:8768/. On Windows use Start-DayDesk.cmd. Stop any earlier server on port 8768 first.
Listings come from Nasdaq Trader symbol directories. ETFs and test issues are excluded. Prices are USD Yahoo Finance data. Saved data works offline. Online updates can be delayed or unavailable.
Buy Ideas uses saved five-minute bars. Under US$10 includes qualifying setups and watch candidates, with a Setups only filter. Scan 100 more stocks expands coverage. Review the date of every result. No profitability has been established.
Practice costs remain an illustrative US$9.95 plus 0.10% each way. USD cash accounting does not model CAD conversion or taxes. Browser session cutoffs are heuristic and require checking early closes against an exchange calendar.
The quant folder contains the separately configured US paper trading CLI.
