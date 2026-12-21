# Momentum v2: better decisions (written 2026-12-20, before any of it was run)

## Why

The momentum bot's replay ([PLAN.md](PLAN.md)) loses after costs: −$7,607 at base slippage over 1,409 trades,
2024–2026. The average trade is about 0 R before slippage. Many setups barely move, and every one pays the spread.

This round tries two things:
- a learned filter that skips weak setups;
- entries and exits that pay less spread.

Everything is chosen on 2024–2026, which the replay already used, and tested **once** on 2017–2023 1-minute SIP
bars.
- **2017–2023 has never been used for this pullback-breakout rule or any learned filter.**
- **Round 3 did read many of the same stock-days' 1-minute bars,** for a different, short rule (gap fades). That
  is the best unused data left, and the overlap is stated here.

Expected odds: config 88 was also a learned filter, and it failed out of sample. A pass is possible, not likely.

## What is fixed

- **Rules:** [rules.mjs](rules.mjs) as committed, with two variants added (defaults unchanged).
  - **Limit entry:** at the close of the armed bar, a limit buy at the pullback low + ¼ of (high of day −
    pullback low), valid for the next bar only. It fills at the open (open + slippage, capped at the limit) if
    the open is at or under the limit; else at the limit if the bar trades below it; else no fill. Stop and
    target are measured from the limit price.
  - **Trail exit:** the target is 1.5R. Once a bar's high reaches entry + 1R, the stop is raised to the entry
    and from then on also to 1 cent under the previous 1-minute low.
- **News is not used,** in development or test: Alpaca has no news history before 2026-04-29.
- **Costs:** the replay's base and stress cases (slippage the larger of $0.01 and 0.25%, or $0.02 and 0.5%; SEC,
  TAF and CAT fees). The test also reports the optimistic and IBKR cases.

## Features

Known at the close of the armed bar ([features.mjs](features.mjs); bars after that minute are never read):
- gap at the open; percent up now; log relative volume; minute of the session;
- pullback depth; risk as a share of the entry; distance above VWAP;
- log(pullback volume ÷ volume of the last 3 bars up to the high);
- new highs so far today; the last bar's range;
- log price; log 20-day dollar volume; prior-day return;
- SPY and IWM return from 09:30 to that minute.

## Development on 2024-01-02 to 2026-12-18 (`decide.mjs select`)

1. **Shadow trades.** For each of the four entry/exit combinations (stop-fixed, the current rules; stop-trail;
   limit-fixed; limit-trail), every setup the rules arm is played alone, traded or not.
   - Outcome: R after base costs.
   - Label: 1 if R ≥ +0.5.
2. **Filter.** L2 logistic regression (`fitLogistic` in `quant/src/ml/models.mjs`; l2 1, 800 iterations, step
   0.3) on the 15 features, one model per combination.
   - Walk-forward by calendar quarter: the model for a quarter is trained only on earlier days.
   - Scores start in 2024Q3, so the grid is compared on 2024-07-01 to 2026-12-18.
   - A setup is kept if its score is at least the cut-off that keeps the top 50%, 30% or 15% of that model's
     training scores.
3. **Grid:** 4 combinations × 3 cut-offs = 12 candidates, each run as a full session (one position at a time,
   daily limits) at base and stress costs. The four unfiltered combinations are reported for reference only.
4. **Selection:** the candidate with the highest base net among those with at least 300 trades and a positive
   stress net.
   - If none qualifies, the round stops here and reports that no candidate was worth testing.
5. **Freeze:** the chosen combination's model refit on all 2024–2026 shadow trades, with the cut-off for its
   share taken from that fit's own scores. Written to `results/decide-model.json` and committed before any
   2017–2023 1-minute bar is downloaded.

## Test on 2017-01-03 to 2023-12-29 (`decide.mjs fetch-test`, then `decide.mjs test`, once)

- **Candidates:** the replay's daily pre-filter on the round-3 daily store (delisted stocks included). Then SIP
  1-minute bars 09:30–11:31, SPY and IWM bars, and SIP prints for ambiguous minutes.
- **Runs:** the frozen v2 and, as a baseline, the current rules (no news filter) on the same days.
- **v2 passes only if all hold:**
  - base net > 0, and the day-clustered bootstrap 95% CI lower bound > 0;
  - stress net > 0;
  - at least 5 of the 7 years positive at base costs;
  - worst drawdown below $6,250 (25% of the $25,000 book) at base costs;
  - base net above the baseline's.
- **The command refuses to run a second time.** Its output is committed as it comes out.

## What a result means

- **Pass:** v2 is offered for the paper bot, which only switches with the user's explicit approval. Real money
  stays locked.
- **Fail:** it is reported as a fail, and the bot keeps the current rules.
- No parameter is changed after the test.

## Development result (run once, 2026-12-21): no candidate qualified, so no test

From [results/decide-dev.json](results/decide-dev.json). The grid was run on 2024-07-01 to 2026-12-18; scores are
walk-forward, meaning each quarter was scored by a model trained only on earlier days.

**Every filtered candidate loses money at stress costs,** so none passes the selection rule. As pre-registered,
the round stops here. The 2017–2023 test was not run, and those 1-minute bars were never downloaded; they stay
unused.

| Candidate | Trades | Base net | 95% CI | Stress net |
|---|---|---|---|---|
| Current rules, no filter (reference) | 1,178 | −$11,128 | −$27,568 to +$5,939 | −$30,506 |
| Current rules, top 15% of scores (best base) | 673 | **+$4,032** | −$5,798 to +$13,955 | **−$9,105** |
| Current rules, top 30% | 932 | −$3,645 | −$15,943 to +$8,722 | −$20,971 |
| Stop entry, trailing exit, top 15% | 669 | −$820 | −$9,916 to +$8,488 | −$13,665 |
| Limit entry, 2R exit, top 15% | 1,404 | −$8,627 | −$19,914 to +$2,511 | −$28,378 |
| Limit entry, trailing exit, top 15% | 1,521 | −$10,939 | −$23,251 to +$1,295 | −$30,857 |

The other six candidates and the four unfiltered references all lost more; all 16 are in the JSON.

**What this says:**
- **The filter barely predicts.** Out-of-fold AUC is 0.54 for every combination; 0.50 is a coin flip.
  - Even the setups it likes best lose on average after base costs: −0.09 R for the top 15% with the current
    rules, against −0.15 R for all of them.
  - Its largest weights favour smaller dollar volume, a bigger move so far, earlier minutes and shallower
    pullbacks. These are plausible, and weak.
- **Buying inside the pullback is much worse than buying the break:**
  - −0.32 R a shadow trade with the limit entry, against −0.14 R with the stop entry.
  - The limit fills on most pullbacks, including the ones that keep falling.
- **The trailing exit raises the win rate,** to 47–49% with the stop entry, **but not the profit.** It gives up
  the 2R winners.
- **The best candidate,** the current rules with the top 15% of scores, makes +$4,032 on about two and a half
  years at base costs.
  - It loses $9,105 at stress costs: if the spread is the 0.5% round 3 measured on these stocks, not half of it.
  - It was picked as the best of 12. On data it was not chosen on, it would be expected to do worse.

**Conclusion:**
- With the information available at the moment of entry, this playbook has no setups that reliably pay for the
  spread.
- Better decisions moved the average trade from −0.15 R toward −0.09 R. That is not far enough.
- The paper bot keeps the current rules; nothing is switched.

