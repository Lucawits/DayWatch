# First prompt for the next DayWatch research session

> Keep experimenting with the most promising configuration. Figure out why it failed in the fourth group and over longer periods, then improve it until it consistently makes money after fees on penny stocks it’s never seen before.

When the user resumes the research, begin with the prompt above. This handoff is specific to that investigation. Follow the user's current request for other work.

Status on 2026-12-20: config 88 and three pre-registered search rounds failed their holdouts; all Alpaca SIP
history (2016–2026) has been used. Two published strategies were also tested out of sample: intraday momentum
fails before costs; 5-minute ORB on Stocks in Play makes +$127k gross on 2024–2026 but loses after costs
(break-even 2.7 bp a side). Round 4 (short attention stocks in the opening auction, cover in the closing auction)
failed validation (−$7k) and made +$253k in its 2023–2026 holdout, but all of that profit is in stocks Alpaca
does not let you short; easy-to-borrow shorts lost money. Round 5 (market-neutral long/short in the 500 largest
stocks, auction to auction, at Alpaca's real costs) failed both its tests: −$57k on SIP 2021–2026 and −$24k on
Yahoo 2000–2015, which is now used too. See the results table in [DayDesk/research/README.md](DayDesk/research/README.md).
The next evidence is the live paper tests in DayDesk/research/paper (fade-15-60 per PLAN.md, gapfade-40 per
GAP-PLAN.md), 20 sessions from 2026-12-21: reconcile each session after the close and commit the results. Do not
re-select rules on data that has already been used. Report failed tests and uncertainty.

Keep research paper-only. Never commit local account data, credentials, personal settings or private trading records.
