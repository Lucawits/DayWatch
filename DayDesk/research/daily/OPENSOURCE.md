# Open-source bot ideas on the round-3 rules (pre-registered 2026-12-20, before running)

Five common features of open-source bots are added, one at a time and all together, to the 38 round-3 rules.
Each has one fixed setting chosen here, not tuned. Everything else is round 3 (`daily.mjs`, amendment 1).

| Variant | Inspired by | Fixed setting |
|---|---|---|
| A vol-size | volatility position sizing (Jesse `risk_to_qty`, freqtrade stake sizing) | notional = min($1,000, $1,000 × 5% / σ20), σ20 = stdev of the prior 20 daily split-adjusted log returns |
| B max-dd | freqtrade `MaxDrawdown` protection | if the rule's realized net over the previous 20 sessions ≤ −$1,000, no new trades for 5 sessions |
| C regime | market filters via informative pairs | shorts only when IWM's prior close < its 50-day average of prior closes; longs only when above |
| D cooldown | freqtrade `CooldownPeriod` | a symbol the rule traded in the previous 5 sessions is skipped; the next-ranked signal takes the slot |
| E take-profit | freqtrade `minimal_roi` | exit at a 20% favorable move from the 09:30-bar close (limit fill at that level or the bar's open if better), checked on 1-minute bars; if a stop and the target fall in one bar, the stop counts |
| ALL | — | A + B + C + D + E |

## Evaluation

For each variant separately: the walk-forward in WALKFORWARD.md (each year 2017–2026 traded by the rule chosen from
earlier years only, same eligibility rules), at round-3 base costs and with doubled slippage.

A variant counts as **profitable** only if its walk-forward has base net > 0, stressed net > 0, a day-clustered
bootstrap 95% CI above zero, and a worst drawdown under 25% of the $10,000 book.

Seven variants are compared, so one could pass by luck; a pass is reported with that caveat. The data (2016–2026)
has been used before; the walk-forward keeps the selection out of sample but not the design. Run once.

## Result (run once, 2026-12-20)

| Variant | Base net | Stressed net | Bootstrap 95% CI | Drawdown | Positive trading days | Longest losing run |
|---|---|---|---|---|---|---|
| none | +$5,783 | −$15,440 | [−14,204, +24,777] | 52% | 58% | 9 |
| A vol-size | +$4,794 | −$5,051 | [−6,187, +15,406] | 36% | 62% | 9 |
| B max-dd | −$13,817 | −$30,142 | [−50,187, +10,697] | 123% | 54% | 12 |
| C regime | −$676 | −$12,241 | [−11,289, +9,924] | 64% | 51% | 6 |
| D cooldown | +$978 | −$17,539 | [−16,809, +17,448] | 61% | 56% | 9 |
| E take-profit | +$5,764 | −$15,458 | [−14,622, +25,218] | 55% | 65% | 8 |
| ALL | −$4,270 | −$7,201 | [−10,766, +1,278] | 46% | 56% | 7 |

`none` reproduces the walk-forward exactly. **No variant is profitable** by the pre-registered test. Volatility sizing
cut the stressed loss by two thirds and the drawdown to 36%; the take-profit raised the share of positive days to 65%
without changing the total. The drawdown pause hurt badly: it sat out the recoveries after losing streaks.
