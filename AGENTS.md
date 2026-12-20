# First prompt for the next DayWatch research session

> Keep experimenting with the most promising configuration. Figure out why it failed in the fourth group and over longer periods, then improve it until it consistently makes money after fees on penny stocks it’s never seen before.

When the user resumes the research, begin with the prompt above. This handoff is specific to that investigation. Follow the user's current request for other work.

Start with configuration 88 (one-based) in [the timing results](DayDesk/research/snapshot/all-penny/logistic-configurations.csv). It uses the profit-after-fees logistic model, a 60-minute exit, a 5% entry cap, a liquidity guard and the upper 30% of validation scores. Its four simulated net results were +$501.00, +$262.84, +$346.86 and −$70.22. The rule was selected in hindsight. The [hourly adaptation](DayDesk/research/snapshot/all-penny/logistic-long.json) used different features and had one profitable group out of four.

Begin with the [paper trade ledger](DayDesk/research/snapshot/all-penny/logistic-ledgers.csv), where the rule is labeled highlight and the earlier follow-up is labeled hourly. Reconcile group D against the other groups, including missed orders, price movement, liquidity, position sizes, fees, fill assumptions, large winners and losses. Keep the original evidence separate from new trials. Use genuinely held-out tickers and later dates to evaluate frozen changes. Report failed tests and uncertainty. Do not interpret repeated passes over the same data as independent evidence.

Keep research paper-only. Never commit local account data, credentials, personal settings or private trading records.
