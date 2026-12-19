# DayWatch US
US equities dashboard with Buy Ideas, Under US$10, chart ranges and paper replay.
Install Node.js 22 or newer. Run `node desk.mjs` in DayDesk and open http://127.0.0.1:8768/. On Windows use Start-DayDesk.cmd. Stop any earlier server on port 8768 first.
Listings come from Nasdaq Trader symbol directories. ETFs and test issues are excluded. Prices are USD Yahoo Finance data. Saved data works offline. Online updates can be delayed or unavailable.
Buy Ideas uses saved five-minute bars. Under US$10 includes qualifying setups and watch candidates, with a Setups only filter. Scan 100 more stocks expands coverage. Review the date of every result. No profitability has been established.
Practice costs remain an illustrative US$9.95 plus 0.10% each way. USD cash accounting does not model CAD conversion or taxes. Browser session cutoffs are heuristic and require checking early closes against an exchange calendar.
The quant folder contains the separately configured US paper trading CLI.


## Market workspace

For full Motion animations, run `npm install` once from `DayDesk` (the dependency is pinned in `package.json`), then start the existing Node server. No frontend build is required. The animation bundle is served locally, never from a third-party CDN. Without the dependency, the interface remains usable with native browser transitions; saved data still works offline. Reduced-motion preferences suppress entrance and state-change animations.

Run `npm test` for the frontend regression suite. It uses synthetic market fixtures and a DOM/canvas test double to exercise scanner selection, chart ranges, replay, and motion integration without network access. Browser visual and live-feed validation are separate checks.
