# DayWatch historical experiments

The report is a local, offline paper study. It never submits an order or changes the running account. Use Node 24.2 or later from DayDesk. The study ends on December 18, 2026. Preserve the original price cache and group manifests for reproducibility. Yahoo's rolling windows change, and fetching years later cannot reproduce this snapshot.

## Included results

Open [the standalone report](snapshot/research.html) offline or select **Automation → View strategy tests on unseen stocks** in DayWatch. The server prefers a report generated locally under `.automation/` when one exists. The [included snapshot](snapshot/) contains historical simulations, summary tables, model files and stock group definitions. The [trade ledgers](snapshot/all-penny/logistic-ledgers.csv) record simulated orders only. No personal sessions or brokerage records are required to view the results.

## Data

The network commands below populate ignored files in .automation. Existing files are reused. The first collection draws from list.json and uses local five-minute research caches to exclude previously observed tickers from the validation and test groups. A clean checkout needs the earlier research universe to reproduce these groups. Saved manifests take precedence. New experiments need fresh reserved tickers and dates.

```sh
node research/collect.mjs
node research/collect.mjs --social
node research/collect.mjs --daily
node research/attention.mjs
```

Prices come from Yahoo Finance. The hourly calendar uses the local exchange schedule and skips short days. The daily branch uses SPY sessions as its calendar and prior prices for market conditions. Historical nominal prices and volume are reconstructed from split events. No overnight holdings. Present-day listing selection, ticker changes, revised vendor history, missing bars, splits and survivorship can bias these tests. The social experiments are retrospective comparisons with delayed counts, separate from selection.

Reddit comes from [YoloStocks](https://github.com/youyanggu/yolostocks-data), CC BY 4.0, aggregated across seven 2025 subreddit tables. Annual rankings are selected with hindsight. [NYU StockTwits](https://github.com/Jaxingjili/StockTwits-from-2008-to-2022/blob/main/dataset_access.md) public symbol sentiment partitions 02 and 03 are streamed into daily counts for individual ticker tags. No account information or message text is retained. The sample covers August 2018 through March 2019 and may be incomplete.

## Run locally from the cache

```sh
node --test research/research.test.mjs
node research/run.mjs develop
node research/daily.mjs develop
node research/run.mjs test
node research/daily.mjs test
node research/run.mjs social
node research/daily.mjs sentiment
node research/report.mjs
```

The development commands overwrite selection files, and the test commands rerun the selections on the fixed historical holdouts. Replaying the same tests is a reproducibility check. It provides no new evidence. The generated .automation/research.html is available under Automation while the local server is running.

## Interpretation

Each portfolio starts with US$10,000, sizes positions up to US$1,000 and checks a 5% drawdown limit at day end. Intraday losses may be larger. Fees are assumptions. Bar-based execution can miss halts, spreads, partial fills, queue priority and stop gaps. The top rank in development can still have a negative result. The repeated selection process introduces multiple testing bias. A rule must survive a fresh evaluation before considering it for forward paper trading. No strategy here was enabled for live trading.

## Short comparisons

Run the following from DayDesk after the earlier selections and reports. Public historical prices, group manifests and derived outputs stay under .automation. The two new universes exclude all earlier research lists. Do not treat another run of the same groups as new evidence.

```sh
node research/collect.mjs --shorts
node research/collect.mjs --shorts --daily
node research/shorts.mjs
node research/shorts.mjs --daily
node research/report.mjs
node --test research/shorts.test.mjs
```

An absent scheduled hourly exit can use a separately cached, positive-volume daily closing record named fallback-TICKER.json in short-hourly, with the same Yahoo daily schema as the other daily files. This snapshot uses that fallback for ASTL on September 29, 2025. A zero-volume price range can trigger a protective order but cannot fill it. Unresolved exits prevent report generation. Historical prices are split-restored and Yahoo hourly volume is treated as the count of shares traded at the time. The earlier hourly study used a different volume convention, so compare shorts with the buying controls rerun here.

The short model uses an adverse execution assumption on entry and cover, reverses the 2.5% stop and retains the session exit. The opening discount entry is a hypothetical fill conditional on the opening print. A simple price restriction screen and assumed loan charges cannot verify historical share availability, applicable broker restrictions, margin, locate fees or the national best bid. No real orders are placed.

## Penny-stock prediction and paper test

Use the original September 25 to December 18, 2026 caches. The collector uses a rolling Yahoo window. Rerunning from a later snapshot requires new data splits and a new test. All research data and selection files are stored under .automation. An existing model and final test file will be overwritten if these commands are repeated.

```sh
node research/collect.mjs --penny
node research/collect.mjs --patient
node research/collect.mjs --forecast
node research/penny.mjs
node research/penny.mjs --patient
node research/forecast.mjs fit
node research/forecast.mjs validate
node research/forecast-test.mjs
node research/report.mjs
node --test research/*.test.mjs
```

The first two universes previously supported the small-target simulation. The prediction study uses A and B for fitting, C for model choice, D for validation and E for final evaluation. Each stage uses later dates than the preceding stage. E excludes tickers from the earlier studies. Historical prices of each E ticker supply rolling features without fitting on its labels. A decision is made five minutes before a half-hour interval and scored using the actual opening prices at its start and end.

The model selection metric is the frequency of the top pick rising less the equal-weight rise rate within each simultaneous opportunity set. The validation group provides an estimated gross return for model scores of at least 0.50. That estimate is capped at ±3% per observation before averaging. The guarded strategy requires it to exceed expected costs. The two comparison runs omit this requirement, with and without the score cutoff. No orders are transmitted. These are historical experiments with current-listing selection bias and a small evaluation sample. Rerunning a known test is not independent confirmation.

The time-of-day predictor and reversal baseline adapt [Heston, Korajczyk and Sadka](https://doi.org/10.1111/j.1540-6261.2010.01573.x). The nonlinear classifier uses price trends, volatility and liquidity as motivated by [Gu, Kelly and Xiu](https://academic.oup.com/rfs/article/33/5/2223/5758276). The papers do not validate this particular intraday penny-stock application.

## Market-wide logistic audit and execution experiments

From DayDesk, use the original split-adjusted five-minute and hourly archives and the enabled local market-wide cache. The dates and membership are those of the 2026-12-18 snapshot. Do not refresh the cache to reproduce a historical comparison. The market-wide analysis expects the two Nasdaq Trader symbol files under .automation/all-penny, the original directory and the split manifests. For the exact baseline keep the fit-0 through fit-3 JSON files used in the market-wide study.

```sh
node research/logistic-audit.mjs
node research/logistic-paths.mjs
node research/logistic-refit.mjs
node research/logistic-timing.mjs validate
node research/logistic-timing.mjs test
node research/logistic-long.mjs
node research/report.mjs
node --test research/*.test.mjs automation/automation.test.mjs workspace.test.cjs
```

The audit must match each previous realized balance. The 192 configurations combine 3 logistic objectives, filters for turnover and price range, two score thresholds, and 16 entry/exit pairs. Confirmation delays are not paired with 60-minute holds. The profit and magnitude models fit the wider-limit fills separately by exit. Training uses only earlier dates from other ticker groups. Validation scores penalize drawdown and exclude the best trade. Each group has one preselected rule. The strongest three-group illustration was chosen after looking at results and should be treated as exploratory.

The hourly follow-up excludes the entire five-minute study period, fits earlier dates, and adapts the profit classifier to hourly features. It keeps the holding time at 60 minutes and observes a full one-hour delay. All trading in these studies is simulated. The generated ledgers and configuration tables remain under .automation/all-penny. The localhost report is available at /research#logistic.

## Configuration 88 diagnosis (December 20, 2026)

A new, read-only analysis of the committed snapshot. It adds no new fits, prices or trials, and leaves the original evidence unchanged. Reproduce with `node research/config88-diagnosis.mjs` and check with `node --test research/config88.test.mjs`.

| Group | Trades | Net USD | Fees USD | Without best trade | Median trade | Largest symbol | Model hits / expected |
|---|---:|---:|---:|---:|---:|---|---:|
| A | 17 | 501.00 | 56.54 | 74.06 | 12.52 | NWGL 426.94 | 10 / 8.6 |
| B | 16 | 262.84 | 55.47 | −83.85 | 0.82 | EZGO 346.69 | 9 / 7.4 |
| C | 22 | 346.86 | 69.82 | 198.69 | −0.57 | LAES 331.19 (19 of 22 trades) | 12 / 9.5 |
| D | 14 | −70.22 | 53.64 | −115.23 | −2.68 | PDYN 41.24 | 7 / 7.1 |

**Why group D failed.** Group D has the same price level (about $3), position size (about $950), fees, fill rule and exit (every trade exits on the 60-minute clock) as the other groups. Missed orders are 1, 1, 0 and 0 per group. The difference is that D drew no single large winner, and its model ranking had no skill (7 hits against 7.1 expected). A, B and C were each carried by one symbol. The four largest of all 69 trades earned $1,166. The other 65 trades lost $126.

**Why it failed over longer periods.** The hourly follow-up, from January to September 2026, made 236 trades and lost $770 after fees. One of its four groups was profitable.

**How much the original result means.** Configuration 88 ranked first of 192 configurations after all four groups were seen. It is the only one whose total stays positive without each group's best trade. That is the expected profile of the best draw from many noisy trials. A day-clustered bootstrap of its 69 trades gives a 95% interval of −$252 to +$2,504 even before correcting for that search. The rules chosen in advance from validation (configurations 87, 93, 26 and 92) totalled −$146.

**Conclusion.** These results show no edge to refine. Tuning configuration 88 against these groups again would select on the same outliers. A credible next step is a frozen rule, written down before testing, then evaluated on tickers and dates after December 18, 2026 that no earlier study used.

## Forward test of configuration 88 (from December 21, 2026)

A frozen paper test on trading days after the snapshot, pre-registered in [forward/PLAN.md](forward/PLAN.md) before any forward data existed. It uses the published models, cutoffs and decision, sizing and fill code unchanged. Run from DayDesk after each session (at least every few weeks, because Yahoo keeps about 60 days of 5-minute bars):

```sh
NODE_USE_ENV_PROXY=1 node research/forward/forward.mjs collect
node research/forward/forward.mjs run
```

- **`collect`** downloads the 1,505 frozen stocks into `.automation/forward/tapes` (about 500 MB, ignored, disposable).
- **`run`** processes each newly completed session exactly once and updates [forward/results/](forward/results/).
  - `state.json` carries each stock's last ten same-time-of-day returns and each book's account. A later price revision cannot change a recorded session.
  - A missing session stops the run rather than being skipped.
  - The report reads IN PROGRESS until 40 sessions, then PASS or FAIL against the plan's eight criteria.
- **`start`** built the initial state from the 60 sessions through December 18, 2026, and refuses to run again.

`replicate` re-scores the published test dates (November 20 – December 18) as a code check; see [forward/replication/](forward/replication/). It reproduced 68 of the 69 published trades. Net results were $495.14, $214.00, $346.86 and −$72.09, against published $501.00, $262.84, $346.86 and −$70.22. The differences come from later Yahoo revisions to a few bars and the share counts that follow from them. A test checks that processing sessions one at a time gives exactly the published `replay` result. The replication is not evidence of an edge.

## Results to date (2026-12-20)

Every round below was pre-registered and judged once on data its selection never used. No day-trading rule
has shown a reliable edge after costs. Two rules that hold longer have: a monthly rule (round 9) and a few-day swing rule (round 10). One published day-trading signal (ORB on Stocks in Play) is real before costs out of
sample, but its margin is smaller than any retail execution cost. Round 4 made money in its holdout but lost in
validation, and its profit sits in stocks a retail broker will not lend. Round 5 cut costs to Alpaca's real
levels (auction fills, no commission, no borrow fee on easy-to-borrow shorts) and still lost out of sample.

| Study | Data | Result |
|---|---|---|
| [Config 88 diagnosis](config88-diagnosis.mjs) | 2025–2026 snapshot | Three of four groups were carried by one symbol each; chosen in hindsight (1st of 192). |
| [Forward / historical replay](forward/PLAN.md) | Alpaca SIP, 433 sessions | FAIL: −$1,697, worse than random; every book hit its loss halt. |
| [Round 1: 23 long rules](search/PLAN.md) | 2025 dev/val, 2026 holdout | No rule qualified. |
| [Round 2: fade-15-60 short](search/PLAN.md) | same | Holdout FAIL: 5% halt in January 2026. |
| [Round 3: 38 open-to-close rules](daily/PLAN.md) | SIP 2016–2026, delisted stocks included | gapfade-40 selected; holdout FAIL: +$18,859 at base costs, −$2,347 with doubled slippage, CI includes zero, 39% drawdown. Quoted spreads at 09:31 (median 0.53%) are below the cost assumption. |
| [Round 3 walk-forward](daily/WALKFORWARD.md) | SIP 2017–2026, each year chosen from earlier years only | +$5,783 at base costs, −$15,440 stressed, CI includes zero, 52% drawdown. With measured spreads: +$13,252 at a $0.02 locate fee, −$408 at $0.05. |
| [Open-source overlays](daily/OPENSOURCE.md) | same walk-forward | None of five features (volatility sizing, take-profit and others) makes it reliably profitable; best +$4,794 base, −$5,051 stressed. |
| [Intraday momentum](intraday-momentum/PLAN.md) (Gao et al. 2018) | SPY, QQQ, IWM 2016–2026 | FAIL: SPY −$10,518, 0 of 11 years positive; the effect is absent before costs. |
| [5-minute ORB on Stocks in Play](orb/PLAN.md) (Zarattini, Barbon & Aziz 2024) | SIP 2023 check, 2024–2026 out of sample, trade prints for ambiguous entry minutes | FAIL after costs: **+$127,046 gross** (every year positive) but −$237,601 at base costs; break-even is 2.7 bp a side. The pre-registered worst-case entry-minute rule (v1) showed a gross loss; resolving those minutes from SIP prints (amendment 1, post hoc) reversed it. |
| [Round 4: short attention stocks in the auctions](auction/PLAN.md) (Berkman et al. 2012) | SIP 2016–2020 dev, 2021–2022 validation, 2023–2026 holdout, measured auction prints | FAIL: validation −$7,014; holdout +$252,526 (CI above zero, +$138,747 stressed). Post hoc: the holdout profit is all in stocks Alpaca marks not shortable today (+$240,097); easy-to-borrow shorts lost −$15,637. Not tradeable as tested. |
| [Round 5: market-neutral long/short, auction to auction](longshort/PLAN.md) (Lou et al. 2019; Berkman et al. 2012) | 500 largest stocks; SIP 2016–2020 dev, SIP 2021–2026 test A with measured auction prints, Yahoo 2000–2015 test B (never used); Alpaca's real costs (no commission, no ETB borrow fee) | FAIL in both tests: A −$57,425, B −$24,011; neither CI excludes zero; 70% drawdowns. All 16 rules were positive in development (chosen Sharpe 1.89). Near-zero costs did not rescue a signal with no out-of-sample edge. |
| [Momentum (gap and go) bot](momentum/PLAN.md): the retail day-trader playbook | SIP 2024–2026 1-minute bars, a replay on data read before; news filter only May–Dec 2026 (Alpaca's news archive starts 2026-04-29) | Loses after costs: **−$7,607** at base slippage over 1,409 trades (CI −$25,975 to +$10,514), −$32,414 stressed, +$785 at 0.05% slippage. 2024 +$8,940, 2025 −$890, 2026 −$15,657. With the news filter (May–Dec 2026) −$4,809 over 200 trades. 39% of days up. The paper bot runs it from 2026-12-21. |
| [Momentum v2: better decisions](momentum/DECISIONS.md) (learned filter, limit entry, trailing exit) | SIP 2024–2026 development, walk-forward by quarter; a 2017–2023 test was pre-registered | FAIL in development, so no test was run: all 12 candidates lose at stress costs. The best (current rules, top 15% of filter scores) makes +$4,032 at base costs over 673 trades (CI −$5,798 to +$13,955) and −$9,105 stressed. The filter's out-of-fold AUC is 0.54. 2017–2023 1-minute bars remain unused. |
| [Round 6: ORB at IBKR Canada costs](orb/ROUND6.md) (spread measured at 09:35; filter, stop and side grid) | SIP 2023–2026 development with NBBO quotes; a 2016–2022 test was pre-registered | FAIL in development, so no test was run. The median half-spread at 09:35 is 16 bp against a 4.7 bp gross edge, and the published rule loses **−$1.44M** at real costs. Picks with spreads ≤ 3 bp are positive (+$15,406 base, 944 trades), but they fall below the 1,000-trade minimum, lose over 2023–2025, and every CI includes zero. 2016–2022 1-minute data remains unused for ORB. |
| [Round 7: SPY overnight, closing auction to opening auction](overnight/PLAN.md) (Cooper, Cliff & Gulen 2008) | 2007–2026: Yahoo before 2016, SIP auction prints after; IBKR costs; no parameters, one test | FAIL on stress: **+$124,178** at base (CI +$21,677 to +$227,694, 17 of 20 years, 24.5% drawdown) but −$76,438 at 2 bp a fill; the edge is about 2.5 bp a night. Its Sharpe (0.53) is below holding SPY (0.60): market exposure taken at night, not an edge. 55% of nights and 58% of weeks are positive. |
| [Round 8: fade SPY's opening gap, exit in the closing auction](spygap/PLAN.md) (Branch & Ma 2012) | Yahoo SPY 1998–2006 development; 2007–2026 test (Yahoo, then SIP auctions); 99% interval required | FAIL: development chose buying 0.5% gaps down (+$12,896, 8 of 9 years). The test lost **−$39,337** over 716 trades, 7 of 20 years positive, 61% drawdown; every grid candidate lost. |
| [Round 9: monthly trend rule on five asset-class ETFs](trend/PLAN.md) (Faber 2007) | Yahoo 2007–2026 (after the published sample); IBKR costs; no parameters; 99% interval required | **PASS:** +$90,750 on $100k (99% CI +$1,202 to +$179,326), +$88,527 at 5 bp a fill, 16 of 20 years positive, 9.4% worst drawdown, Sharpe 0.60 against 0.39 for holding the same ETFs. Monthly allocation, not day trading; 55% of weeks positive. Post hoc: on schedules a bot can actually trade, it makes +$79k to +$85k and its 99% interval includes zero. Paper test pre-registered in [trend/PAPER.md](trend/PAPER.md) (execution checks, through the 2027-01-29 rebalance). |
| [Round 10: RSI(2) mean reversion on nine sector ETFs](meanrev/PLAN.md) (Connors and Alvarez 2008) | Yahoo 1999–2008 to select one of four; one test on 2009–2026; IBKR costs; fills in the opening auction; 99% interval required | **PASS:** r10-rsi70 made +$61,460 on $100k (99% CI +$4,283 to +$117,732), +$50,712 at 5 bp a fill, 15 of 18 years positive, 10.7% worst drawdown, 1,208 trades held 5 days on average. Post hoc: fills at the official opening-auction prints change 2016–2026 by $27. About 18% of the book is in use; 64.5% of weeks with a position are positive. Paper test pre-registered in [meanrev/PAPER.md](meanrev/PAPER.md). |
| [Round 11: both passing rules, unchanged, on 17 country ETFs](replicate/PLAN.md) | Yahoo 2001–2026, never used; nothing selected; thin-fund costs (swing 2/10 bp a fill); each rule judged on its own | **FAIL (consistency):** both earn on new markets with 99% intervals above zero (swing +$59,473, CI +$1,613 to +$118,495; trend +$170,654, CI +$28,061 to +$310,561) and positive at stress, but each is positive in only 17 of 26 years against 18 required. All 17 funds are positive under both rules. Together they still lose in 9 of 26 years. |
| [Numerical methods study](quant/STUDY.md) (finite differences, Monte Carlo, OLS, splines, bisection, Newton, secant) | Descriptive: the round 9 and 10 books 2007–2026 (used data, nothing selected), plus one SPY option-chain snapshot from Alpaca's indicative feed | Not a strategy test. OLS: the combined book's beta to SPY is 0.40, and its alpha (+$1,949 a year) has t = 0.97. Monte Carlo: even with the backtested edge intact, the book loses over a paper test's length 34% of the time, and showing the edge at 99% takes about 11 years of live results. |
| [Round 12: short SPY put spreads (volatility risk premium)](options/PLAN.md) (Carr & Wu 2009; Bondarenko 2014) | Alpaca option trades and bars, the one unused dataset: 2024-02 to 2025-06 development, 2025-07 to 2026-12 test; spreads modeled because Alpaca has no historical option quotes | **FAIL on the 99% interval:** development chose 5d-d10-always (sell a 10-delta put a week out, every week). Test: **+$2,661** at base, 97% of 66 trades won, +$1,718 at stress, 5 of 6 quarters positive, 1.5% drawdown, beta to SPY 0.02. The 99% interval (−$2,331 to +$4,861) includes zero, though: about 1.8% a year, too small and too rare in its losses to prove in 18 months. Alpaca option data 2024–2026 is now used. |
| [Round 13: rounds 9 and 10's rules, frozen, on Bitcoin and Ether](crypto/PLAN.md) | Yahoo BTC-USD and ETH-USD daily, 2015-07 to 2026-12, all test (nothing selected); base Alpaca's 0.25% taker fee + 0.05%, stress Kraken Pro's 0.80% + 0.10% | **FAIL, both.** Trend: **+$194k** at base, +$188k at stress, 99% interval above zero, 18% drawdown, but only 8 of 12 years positive (9 needed); it lost in 2025 and 2026, and its profit is three boom years. Swing: +$10.7k at base, −$11.7k at stress, interval includes zero. Buy-and-hold BTC turned $20k into $3.7M with a 79% drawdown. Not a blind test (Bitcoin's rise is common knowledge). Crypto daily data 2014–2026 is now used. |

All SIP history (2016–2026) and Yahoo daily history for 2000–2015 (stocks still listed in 2016) are now used. Further evidence can only come from the live paper tests in
[paper/](paper/): [fade-15-60](paper/PLAN.md) and [gapfade-40](paper/GAP-PLAN.md), 20 sessions each from
2026-12-21, reconciled after every close.
