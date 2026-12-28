# First prompt for the next DayWatch research session

> Keep experimenting with the most promising configuration. Figure out why it failed in the fourth group and over longer periods, then improve it until it consistently makes money after fees on penny stocks it’s never seen before.

When the user resumes the research, begin with the prompt above. This handoff is specific to that investigation. Follow the user's current request for other work.

Status on 2026-12-21: config 88 and three pre-registered search rounds failed their holdouts; all Alpaca SIP
history (2016–2026) has been used. Two published strategies were also tested out of sample: intraday momentum
fails before costs; 5-minute ORB on Stocks in Play makes +$127k gross on 2024–2026 but loses after costs
(break-even 2.7 bp a side). Round 4 (short attention stocks in the opening auction, cover in the closing auction)
failed validation (−$7k) and made +$253k in its 2023–2026 holdout, but all of that profit is in stocks Alpaca
does not let you short; easy-to-borrow shorts lost money. Round 5 (market-neutral long/short in the 500 largest
stocks, auction to auction, at Alpaca's real costs) failed both its tests: −$57k on SIP 2021–2026 and −$24k on
Yahoo 2000–2015, which is now used too. The retail momentum playbook (gap and go: scanner, pullback break above
VWAP, 2:1 bracket) was built as a paper bot; its one-time replay on 2024–2026 SIP data loses after costs (−$7.6k
base, 1,409 trades; −$4.8k with the news filter, May–Dec 2026). A pre-registered "better decisions" round (learned
filter, limit entry, trailing exit; DayDesk/research/momentum/DECISIONS.md) failed in development: no candidate
was positive at stress costs, so its 2017–2023 test was not run and those 1-minute bars remain unused. Round 6
(ORB at IBKR Canada costs, the broker that fits a Canadian bank account; DayDesk/research/orb/ROUND6.md) failed
in development: the half-spread at 09:35 is 16 bp (median) against a 4.7 bp gross edge, and the tight-spread subset
is too small and positive only in 2026, so its 2016–2022 test was not run; stop exits fill a median 12.7 bp past
the stop (results-effective.json). Round 7 (hold SPY overnight, auction to auction, 2007–2026; DayDesk/research/
overnight/PLAN.md) failed on stress: +$124k at base, −$76k at 2 bp a fill, Sharpe below holding SPY. Round 8 (fade
SPY's opening gap, exit at the close; DayDesk/research/spygap/PLAN.md) was chosen on 1998–2006 and lost −$39k in its
2007–2026 test (7 of 20 years). SPY 1993–2026 daily data is now used. Round 9 (Faber's monthly 10-month trend
rule on VTI, EFA, IEF, VNQ and GSG, 2007–2026; DayDesk/research/trend/PLAN.md) PASSED: +$90.8k on $100k at IBKR
costs, 99% CI lower bound +$1.2k, 16 of 20 years, 9.4% drawdown. It is a monthly allocation rule, not day trading.
The owner approved its paper test (DayDesk/research/trend/PAPER.md); it ends with the 2027-01-29 rebalance. Round 10 (Connors' RSI(2) pullback rule on nine
sector ETFs, fills in the opening auction; DayDesk/research/meanrev/PLAN.md) PASSED its 2009–2026 test: +$61.5k on
$100k at IBKR costs, 99% CI lower bound +$4.3k, 15 of 18 years, 10.7% drawdown, trades held about 5 days; sector-ETF
daily data 1999–2026 is now used. The owner approved its paper test (DayDesk/research/meanrev/PAPER.md), 20 sessions from the first run.
From 2026-12-21, both paper tests run from a Claude Code cloud session on scheduled tasks:
- 08:13 ET on weekdays: `meanrev-paper.mjs run`, which sends day market orders before the open.
- 15:52 ET: `trend-paper.mjs run`, which sends market orders from 8 to 2 minutes before the close.
- 16:43 ET: reconcile, then commit results/live with its journal.

The trend bot's first market-on-close orders, on 2026-12-21, expired unfilled: Alpaca paper doesn't fill
auction orders reliably. Under the original method that execution fails its holdings check. The amended
method (both PAPER.md files) counts from 2026-12-22.

Leave these two bots off in a local Penny. Client-ID checks stop doubled orders, but they don't stop two
machines from both journaling. Round 11 (both rules, frozen, on 17 country ETFs,
2001–2026; DayDesk/research/replicate/PLAN.md) FAILED on consistency: both are profitable with 99% intervals above zero
(swing +$59k, trend +$171k) but each is positive in only 17 of 26 years (18 required). Country-ETF data is now used. A numerical-methods study (DayDesk/research/quant/
STUDY.md, 2026-12-27) built and verified the seven methods the owner named (finite differences, Monte Carlo, OLS,
splines, bisection, Newton, secant). It used them descriptively and changed no rule. About three quarters of the
combined paper book's profit is market beta (alpha t ≈ 1), and a month of paper P&L can't separate skill from
luck. Alpaca's options history (February 2024 on) is the one unused dataset. The owner chose to plan that round. Round 12 (short SPY put
spreads; DayDesk/research/options/PLAN.md) FAILED on its 99% interval. Development chose selling a 10-delta put a
week out every week. Its 2025-07 to 2026-12 test made +$2,661 at base (+$1,718 at stress) with 97% of 66 trades won,
5 of 6 quarters positive and a 1.5% drawdown, but its 99% interval (−$2,331 to +$4,861) includes zero. Alpaca's
2024–2026 option data is now used. Round 13 (rounds 9 and 10's rules, frozen, on Bitcoin and Ether, 2015–2026;
DayDesk/research/crypto/PLAN.md) FAILED. Trend made +$194k at base and +$188k at Kraken's 0.80% fee with a 99%
interval above zero and an 18% drawdown, but was positive in only 8 of 12 years (9 required); it lost in 2025 and
2026. Swing lost at stress. BTC and ETH daily data is now used. See the
results table in [DayDesk/research/README.md](DayDesk/research/README.md).
The next evidence is the live paper tests, 20 sessions from 2026-12-21: fade-15-60 (DayDesk/research/paper/PLAN.md),
gapfade-40 (GAP-PLAN.md) and momentum (DayDesk/research/momentum/PLAN.md; `momentum-paper.mjs reconcile` after
16:20 ET, results in research/momentum/results/live). Reconcile each session after the close and commit the results. Do not
re-select rules on data that has already been used. Report failed tests and uncertainty.

Keep research paper-only. Never commit local account data, credentials, personal settings or private trading records.
