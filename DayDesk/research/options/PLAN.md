# Round 12: short SPY put spreads (the volatility risk premium), pre-registered 2026-12-27

**Status: plan only.** No returns have been computed or seen. To check that the data exists, I looked at one
February 2024 contract (its daily bars and its trades over 15 minutes), the list of expired contracts for one
expiry, and one current chain snapshot (quant/STUDY.md). This file is committed before any data for the rule is
fetched. Everything below is fixed now and is not changed after the data is seen.

## Why this rule, and why now

- **The premium.** Option-implied volatility has exceeded the volatility that follows on most days for decades. This is
  the variance risk premium (Carr and Wu 2009; Bondarenko 2014, "Why are put options so expensive?"; the CBOE PutWrite
  index). Selling puts earns it. The cost is occasional large losses in crashes, which a put spread caps.
- **The data.** Alpaca's options history starts in February 2024. It is the only market data this project hasn't
  used. Every US ETF daily series and all of SIP 2016–2026 already have been.
- **The tools.** quant/numerics.mjs computes implied volatility (Newton from the Manaster–Koehler start, with a
  bisection fallback), Black–Scholes delta and bootstrap intervals. All of them are checked against known answers.

## Data (Alpaca, read-only; verified 2026-12-27 against docs.alpaca.markets)

- `/v1beta1/options/bars` and `/v1beta1/options/trades`. These are exchange prints back to February 2024, with up to
  100 symbols a request and 1-minute bars. The probe contract showed exchange codes and OPRA-sized volumes.
- **There is no historical quotes endpoint**: `/v1beta1/options/quotes` returns 404, and the reference lists only
  latest quotes. So the bid–ask spread can't be measured historically. It is modeled below.
- Expired contracts come from `/v2/options/contracts?status=inactive` (paper API).
- SPY's price comes from SIP 1-minute bars. Its settlement price is the official closing auction print (condition
  `6`), falling back to the SIP daily close. ^VIX and ^IRX come from Yahoo.

## The rule

The rule holds one position at a time. SPY options are American, physically settled, with $1 strikes and expiries
every weekday.

- **Decision at 15:45 ET** on each entry session:
  - **Inputs.** Spot S is the SIP 1-minute close at 15:44. Each candidate put's price is the volume-weighted average
    of its 1-minute bars from 15:35 to 15:44. The rate r is the prior close of ^IRX, converted to a continuous rate.
    Dividend yield is set to 0; over 1 to 7 days it moves delta by less than 0.002.
  - **Candidates.** Puts on the target expiry with strikes from 0.85 S to S that traded between 15:35 and 15:44.
  - **Delta.** Each candidate's implied volatility comes from its price, then its Black–Scholes delta.
  - **Short leg.** The put whose |delta| is closest to the target.
  - **Long leg.** The nearest listed strike at or below the short strike minus width W, where W = max($1, round(1% of
    S)).
- **Fill from 15:45 to 15:54 ET.** Each leg fills at the volume-weighted average of its 1-minute bars in that window,
  worsened by the slippage below. If a leg has no trade in the window, there is no entry, and it is counted as
  missed. There is also no entry if the net credit is $0.05 or less, or if size comes to less than one spread.
- **Size.** n = floor($2,000 / (100 × (W − credit))), so the most a position can lose is 2% of the $100k book plus
  fees.
- **Exit.** The position is held to expiry and settles at the official SPY close that day:
  P&L = 100 n (credit − max(K_short − S, 0) + max(K_long − S, 0)) − fees.
  Early assignment is not modeled (see Limits).
- **No entries on early-close sessions.**

**Eight candidates (2 × 2 × 2):**

| Setting | Values |
|---|---|
| Tenor | `1d`: enter every session, expire the next session. `5d`: enter on each week's last session, expire the following week's last session. |
| Short-put delta | 0.10 or 0.25 |
| Filter | `always`, or `premium`: enter only if the prior close of ^VIX exceeds SPY's realized volatility (21 sessions of close-to-close log returns, annualized, in points) at that close |

## Costs (fixed now, in USD)

IBKR Canada is the broker that fits the owner's Canadian bank account. Its options price list couldn't be fetched
from this environment (its hosts aren't on the network allowlist). These figures are set at or above its published
IBKR Pro Fixed level for US options, as recalled: $0.65 a contract for premiums of $0.10 or more, plus pass-through
fees. **They must be checked against IBKR's page before any paper or real trading.**

| Case | Slippage, each leg | Fees, each leg and contract, at entry | At expiry |
|---|---|---|---|
| Base | $0.01 (sold leg lower, bought leg higher) | $0.65 commission + $0.05 exchange, clearing and regulatory | none |
| Stress | $0.03 | $1.00 | $1.00 a contract for each leg that finishes in the money (exercise or assignment) |

## Periods

- **Development: 2024-02-01 to 2025-06-30** (entries whose expiry falls in the window). It includes the August 2024 volatility spike and the April 2025
  selloff.
- **Test: 2025-07-01 to 2026-12-18** (entries whose expiry falls in the window). It is run once, behind a guard. Its
  option data isn't fetched until the development choice is committed.

## Selection (development only)

Choose the candidate with the highest base net among those with at least 60 trades and a positive stress net. If no
candidate qualifies, the round **fails in development** and the test isn't run, as with rounds 6 and "better
decisions".

## Pass (test, every item required)

1. Net at base costs > 0.
2. The lower bound of the 99% bootstrap interval of net > 0 (10,000 resamples of the trades).
3. Net at stress costs > 0.
4. Positive in at least 4 of the 6 calendar quarters, by expiry date.
5. Largest drawdown below 15%: P&L is booked on each expiry date, and the drawdown is measured as in earlier rounds,
   peak to trough as a share of $100k plus the peak.

Also reported, not as criteria:
- OLS alpha and beta against SPY's daily returns, with Newey–West errors. Selling puts carries market beta.
- Win rate, average credit, worst trade, and entries missed for lack of trades.

## Limits, stated before the data

- **Short history.** The test spans about 18 months: about 370 trades for a `1d` winner, 75 for a `5d` one. A
  crash-exposed strategy can look good for 18 months and then give it back. A pass would be modest evidence, and its
  dollar figures would be uncertain.
- **Spreads are modeled.** The bid–ask spread is assumed, not measured, because Alpaca has no historical option
  quotes. Trade prints cluster near whichever side is active. The stress case triples the slippage.
- **Assignment.** Early assignment of an in-the-money short put isn't modeled. Over 1 to 7 days its cost is small but
  not zero. Physical settlement means shares change hands at expiry, which is modeled as cash.
- **Reach.** A pass would allow a paper test on Alpaca's paper account, which supports multi-leg options orders.
  That needs the owner's approval. Real money also needs options approval at IBKR Canada and the owner's explicit
  approval.
- **Not day trading.** This is not the day-trading edge the owner asked for. Every day-trading rule tested so far
  failed after costs, and this round doesn't change that.

## Result (2026-12-28): FAIL on the 99% interval

**Development (2024-02 to 2025-06, [results-dev.json](results-dev.json)).**
- Two candidates qualified: **5d-d10-always** (+$1,689 at base, +$593 at stress, 69 trades) and 5d-d25-always
  (+$1,598, +$548).
- 5d-d10-always was chosen, having the higher base net.
- The premium-filtered weekly versions had 55 and 56 trades, under the 60 required.
- Every daily version lost at stress costs. The best was 1d-d25-always: +$4,071 at base, −$1,353 at stress.

**Test (2025-07 to 2026-12, run once, [results-test.json](results-test.json)).** The rule sells a 10-delta SPY put
one week out every week and buys the put about 1% below it.

| Criterion | Result | Pass |
|---|---|---|
| Net at base | **+$2,661** (66 trades, 97% won) | yes |
| 99% interval of net | **−$2,331 to +$4,861** | **no** |
| Net at stress | +$1,718 | yes |
| Positive quarters | 5 of 6 (about +$700 each; 2026 Q4 −$1,008) | yes |
| Largest drawdown | 1.5% | yes |

Also reported:
- Against SPY: beta 0.02, alpha +$1,564 a year (t = 1.26).
- Average credit $0.31 on about 2.3 spreads, $216 in fees in all.
- Seven entries were missed because a leg didn't trade in the fill window.
- Worst trade: −$1,523, entered 2026-11-13. SPY closed at 689.81 against a 726/718 spread.

**What it means.**
- The rule made money in every quarter but one and was close to market-neutral. That is the shape the variance risk
  premium predicts: many small gains and an occasional loss that takes back more than a quarter's profit.
- With 66 trades whose losses are rare and large, 18 months can't separate that from luck at 99%. So the round
  fails as pre-registered.
- Even if the edge is real, it is small. It earned about $1,800 a year on $100k, about 1.8%, risking 2% of the book a
  week.
- No paper bot follows from a failed test.
- Alpaca's option history for 2024–2026 is now used. A retest needs data this project hasn't seen: years before
  2024 from another source, or results after 2026-12-18.

The other seven candidates' test results are in the file for transparency. They weren't selected and choose
nothing. Every candidate was positive at base in the test, and the two premium-filtered weekly versions were
strongest at stress. Picking one of them now would be selecting on the test.
