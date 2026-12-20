# Market intraday momentum on SPY, 2016–2026 (pre-registered 2026-12-20, before any data is read)

A published rule, tested exactly as published on data it never saw. Nothing is tuned.

Source: Gao, Han, Li and Zhou, "Market intraday momentum", *Journal of Financial Economics* 129(2), 2018, 394–414
(data 1993–2013). The first half-hour return, from the previous close to 10:00 ET, predicts the last half-hour
return; the timing strategy goes long or short the S&P 500 ETF for the last half hour by the sign of the first.

## Rule (primary)

- `r1` = SPY price at 10:00 ET / previous official close − 1.
- At 30 minutes before the close (15:30 ET; 12:30 on early-close days), buy SPY if `r1 > 0`, short if `r1 < 0`.
- Exit at the official close (market-on-close). One trade a day, $10,000 notional, whole shares.

## Data and prices

Alpaca SIP, split-adjusted. SPY's price at 10:00 is the close of the 09:55 five-minute bar; the entry reference is
the close of the bar ending 30 minutes before that day's last bar ends; the exit is the official daily close.
A day is skipped if a bar is missing.

## Costs

Commission $0.005/share ($1 minimum), SEC/FINRA fees on sells, and slippage of 1 basis point on entry (SPY's quoted
spread is about 0.2 bp). No slippage at the close (closing auction). Shorts borrow at 0.5%/yr; no locate fee (SPY
is easy to borrow). Stress: 3 bp entry slippage and 1 bp at the close.

## Pass (all required; judged on SPY only)

Net > 0 at base costs; net > 0 under stress; day-clustered bootstrap 95% CI of net above 0; at least 7 of the 11
calendar years 2016–2026 positive.

Secondary, reported only: QQQ and IWM with the same rule, and the paper's combined signal (trade only when the
15:00–15:30 return has the same sign as `r1`). Run once. A failure is reported as a failure.

## Result (run once, 2026-12-20): FAIL

| | Trades | Net (base) | Per trade | Stressed | Bootstrap 95% CI | Years positive |
|---|---|---|---|---|---|---|
| **SPY (primary)** | 2,752 | −$10,518 | −$3.82 | −$18,605 | [−13,485, −7,527] | 0 of 11 |
| SPY combined | 1,410 | −$4,350 | −$3.09 | −$8,492 | [−6,563, −2,088] | 1 of 11 |
| QQQ | 2,754 | −$8,479 | −$3.08 | −$16,606 | [−12,023, −4,876] | 2 of 11 |
| IWM | 2,750 | −$11,887 | −$4.32 | −$20,060 | [−15,144, −8,647] | 0 of 11 |

Before costs, SPY's last half hour moved −0.59 bp a day against the signal (2,756 days): the published effect is
absent in 2016–2026, and costs of about 3 bp a trade turn that into a steady loss.
