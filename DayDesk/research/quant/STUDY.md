# Seven numerical methods, applied to the paper bots (2026-12-27)

The owner asked to study the finite difference, Monte Carlo, ordinary least squares, spline interpolation,
bisection, Newton and secant methods, and to use them to make the bot better.

**Short answer.** These are tools for pricing, fitting and measuring. None of them is a source of trading edge, and
none can make a rule profitable by itself. The two paper rules can't be changed now either: tuning them on
2007–2026 would re-select on data their tests already used (AGENTS.md). What the methods can do, and what this
study does, is measure three things:
- how much of the rules' profit is skill rather than market exposure (OLS);
- how long it takes to tell a real edge from luck, and what a normal bad stretch looks like (Monte Carlo);
- what the options market expects volatility to be (root finders, splines, finite differences).

Nothing here changes either bot or the criteria of their paper tests.

## The library: [numerics.mjs](numerics.mjs), tests in [numerics.test.mjs](numerics.test.mjs)

Each method is written from its textbook definition and checked against an independent answer.

| Method | Used here for | Check |
|---|---|---|
| Bisection | implied volatility, as the safe fallback | √2 in 35 steps; brackets the root where Newton diverges |
| Newton | implied volatility with vega | √2 in 5 steps; from the Manaster–Koehler start, no fallbacks on 1,931 SPY options |
| Secant | implied volatility with no derivative, including American options priced by the PDE | √2 in 7 steps; recovers σ = 0.40 from an American put price |
| OLS (Householder QR, Newey–West errors) | alpha and beta of the paper rules | exact on noiseless data; equals the closed-form simple regression; the Newey–West error is over 2× the classic one under autocorrelation |
| Natural cubic spline | volatility smile and term structure | 11/16 for (0,0),(1,1),(2,0) at 0.5, done by hand; error below 1e-4 on sin with 11 knots |
| Monte Carlo (seeded GBM with antithetic variates; stationary block bootstrap) | option prices; risk of the paper book | 10.4286 ± 0.0231 against Black–Scholes 10.4506; antithetic variates cut the standard error by 29% |
| Finite differences (central differences; Crank–Nicolson for the Black–Scholes PDE, American by projected SOR) | Greeks; American options | Hull's American put 4.2833 against a 3,000-step binomial tree's 4.2840; European prices within 0.01 of Black–Scholes |

The normal CDF uses Hart's double-precision algorithm (West 2005). A first version used a 1e-7 approximation, and
finite-difference vegas built on it were off in the fifth digit; the test caught it.

## 1. OLS: how much of the profit is the market? ([results-bots.json](results-bots.json))

The regression is the daily return of each $100k book on a factor's daily return, at base costs, with Newey–West
t-statistics (9 lags).
- Trend runs 2007–2026.
- Swing and both together run 2009–2026, the swing test window.
- "Its own ETFs" means those ETFs held at equal weight, rebalanced daily.

| Book | Factor | Alpha a year | t | Beta | R² |
|---|---|---|---|---|---|
| Trend | SPY | +$2,205 | 1.59 | 0.20 | 0.26 |
| Trend | its five ETFs | +$2,614 | 2.00 | 0.29 | 0.33 |
| Swing | SPY | +$1,179 | 1.19 | 0.15 | 0.27 |
| Swing | its nine ETFs | +$1,214 | 1.23 | 0.16 | 0.28 |
| Both together | SPY | +$1,949 | 0.97 | 0.40 | 0.40 |

**What it means:**
- The combined book earned an average of $7,933 a year. About three quarters of that is what 40% of the book in SPY
  would have earned. The rest, about $1,950 a year, is the part attributable to the rules, and with t ≈ 1 it can't
  be told apart from luck.
- The trend rule's timing beat holding its own five ETFs by about $2,600 a year, at t = 2.0. That is suggestive at
  the 5% level and not significant at the 1% level that this project requires.
- The swing rule's edge over its ETFs is not significant on its own (t = 1.2). Its committed test passed because
  its total was positive with a 99% interval above zero. Beating a market-exposed benchmark is a harder question,
  and on that it shows only a small, uncertain excess return.
- The two rules' daily P&L is correlated at 0.52, so combining them diversifies less than their different losing
  years suggest.

## 2. Monte Carlo: what results to expect, and when an edge becomes provable

The method is a stationary block bootstrap of each book's daily P&L over 2009–2026: mean block of 20 sessions,
10,000 paths, seed 17. It replays history in which the rules worked, so it shows the best case: what to expect *if*
the edge is real and unchanged. The combined book needs about 2x margin at full size.

| Combined book (both rules, $100k each) | P(loss) | 5th pct | Median | 95th pct | Median drawdown |
|---|---|---|---|---|---|
| 20 sessions (swing paper test) | 34% | −$3,869 | +$814 | +$4,545 | $1,729 |
| 26 sessions (trend paper test) | 34% | −$4,242 | +$1,030 | +$5,182 | $2,113 |
| 1 quarter | 29% | −$5,924 | +$2,166 | +$9,120 | $4,029 |
| 1 year | 18% | −$7,431 | +$8,396 | +$22,688 | $7,775 |
| 3 years | 7% | −$3,231 | +$24,043 | +$48,826 | $12,484 |
| 10 years | 0.4% | +$31,312 | +$79,785 | +$125,755 | $21,057 |

**Can the paper tests show whether the bots make money?** No. Even with the backtested edge fully intact, the
combined book loses over a paper test's length about one time in three. A 99% one-sided test on the period's
daily P&L detects the edge in only 2% of paths at 26 sessions, 5% at one year, and 48% at ten years. Live results
need about 11 years before an edge this size is more likely than not to show at 99% confidence (Sharpe 0.71).

So the paper tests judge execution: fills, slippage, missed runs and matching signals. Their P&L over a month is
noise. A month of losses would not show that the rules are broken, and a month of gains would not show that they
work.

## 3. SPY options: root finders, splines and finite differences ([results-options.json](results-options.json))

This is a snapshot of SPY's option chain from Alpaca's free indicative feed, quoted at 13:15 ET on 2026-12-24.
Alpaca documents these quotes as "modified" derivatives of OPRA, not actual quotes, so treat the levels as
approximate.

Inputs:
- 4,260 contracts quoted within ±15% of spot, expiring before 2027-04-30;
- 1,931 out-of-the-money options in 19 expiries kept after quote filters;
- spot 739.47, from the SIP minute bar at the quote time;
- rate 4.41% continuous, from the 13-week T-bill;
- each expiry's forward from put–call parity.

**Method comparison** (European implied volatility of every option):

| | Bisection | Newton | Secant |
|---|---|---|---|
| Mean iterations | 29 | 6.0 | 6.3 |
| Fallbacks to bisection | 0 | 0 (923 with the Brenner–Subrahmanyam start) | 0 |

- All three agree to within 1e-6 volatility points.
- Newton started at the at-the-money (Brenner–Subrahmanyam) estimate overshot on out-of-the-money options and fell
  back on 923 of the 1,931. Starting at the price's inflection point in σ (Manaster–Koehler) fixed that.
- Against the implied volatility in Alpaca's snapshot, the median gap is 0.94 volatility points and the 90th
  percentile is 5.9. Alpaca doesn't publish its rate, dividend or price inputs.

**Smile and term structure (natural cubic splines):**
- At-the-money volatility comes from a spline of total variance against log-moneyness in each expiry.
- The 30-day value comes from a spline of at-the-money total variance across expiries.
- At-the-money term structure: 7 days 9.1%, 14 days 10.0%, 30 days 11.5%, 60 days 13.3%, 90 days 14.2%.

**American puts (finite differences plus the secant method):**
- SPY options are American. The secant method is run on the Crank–Nicolson American price, with no closed-form
  vega needed, averaging 5.0 iterations.
- Across 137 near-the-money puts, American implied vol is a median 0.04 points below the European figure. The gap
  reaches 0.5 points for a 90-day put.

**Greeks of the 30-day at-the-money put** (central differences on the PDE price), with Alpaca's figures in
parentheses:
- delta −0.494 (−0.470);
- gamma 0.0162 (0.0160);
- vega 0.83 a point (0.79);
- theta −0.133 a day (−0.148).

**Monte Carlo check:** the 30-day at-the-money call prices at 9.4729 ± 0.0167, against Black–Scholes 9.4750 and a
market mid of 9.475.

**What the market said that day:**
- 30-day at-the-money implied volatility was 11.5%. VIX was 14.8, which includes the skew.
- SPY's realized volatility was 20.7% over 21 sessions and 22.2% over 63.
- Implied was 9 points *below* recent realized. That usually means the options market expects the recent turbulence
  to calm down.

This is one day, and it predicts nothing about the bots.

## What would make the bots better

None of these methods turns the current rules into better ones. Three uses would be honest:
1. **Judge the paper tests on execution, not P&L.** Section 2 shows a month's P&L can't separate skill from luck.
2. **Size by risk, not by dollars.** Volatility targeting is the standard next step. It would change the rules,
   though, so it needs its own pre-registered test on data that hasn't been used, and every US ETF daily series
   used here has been.
3. **A new rule on new data.** Alpaca's options history (February 2024 onward) is unused. A volatility risk premium
   rule could be pre-registered on it: for example, sell short-dated SPY put spreads when implied exceeds realized.
   - These root finders, splines and finite-difference Greeks are the tools such a test would need.
   - The rule carries crash risk.
   - It would need options approval at the broker, and real OPRA quotes or measured fills rather than indicative
     ones.
   - It needs the owner's decision before any work starts.

Run: `node research/quant/study.mjs bots`; `node research/quant/study.mjs options` (Alpaca market data keys in the
environment). Tests: `node --test research/quant/`.
