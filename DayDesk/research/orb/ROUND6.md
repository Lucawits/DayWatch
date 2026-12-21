# Round 6: ORB on Stocks in Play at real broker costs (pre-registered 2026-12-21)

This was committed before any 2016–2022 one-minute bar, quote or trade print was downloaded. The rules, grid,
selection rule and pass criteria below are fixed here.

## Why this round

The 5-minute opening-range breakout (ORB) on Stocks in Play ([PLAN.md](PLAN.md)) is the strongest lead so far.
On 2024–2026, a period it had never seen, it made **+$127,046 gross** across 11,775 trades, and every year was
positive. It lost money only after costs. Those costs assumed a $0.005 a share commission plus a flat slippage of
max($0.01, 5 bp) on each fill, which is wider than the real quoted spread of liquid stocks.

What the development years show (2023–2026, 15,840 trades, at zero cost):
- **Gross edge:** about 4.7 bp of notional a round trip. Longs make 3.9 bp and shorts 5.7 bp.
- **Exits:** 84% of trades end at the stop, and each stop crosses the spread twice. The money is made by the 12%
  held to the close, which exit in the closing auction, where there is no spread.
- **By price:**

  | Entry price | Gross per round trip |
  |---|---|
  | under $10 | 9.0 bp |
  | $10–20 | 3.5 bp |
  | $20–50 | 5.9 bp |
  | $50–100 | 3.1 bp |
  | $100 and up | 4.3 bp |

  Only $20–50 is positive in all four years.

This round asks one question: is there a version, chosen from a fixed list using only what is known at 09:35,
that keeps enough of that edge to make money after the costs of a broker the owner can actually use? It is then
tested once on years this study has never touched.

## Broker and costs

**Venue constraint (owner, 2026-12-21):** the bot must trade at a broker a Canadian resident can open, funded from
a Canadian bank account.
- **Interactive Brokers Canada** meets this: CAD deposits by EFT, online bill payment or wire (IBKR support pages:
  "CAD Deposits and Withdrawals", "How can I deposit funds via Canadian Bill Payment?").
- **Questrade** does not: its API places orders for partner developers only, and personal apps are read-only
  (questrade.com/api).
- **Alpaca** does not: it opens no live accounts for Canadian residents ([bot/BROKERS.md](../../bot/BROKERS.md)).
- No PayPal funding route was found at any of these brokers.
- The broker pages could not be fetched from this environment (host not allowed). The figures below come from
  search results that quote IBKR's own pages, and should be re-checked on IBKR's site before any live use.

**Commission.** Selection and the pass test use the **IBKR Pro Fixed** schedule for US stocks: $0.005 a share,
$1.00 minimum per order, and at most 1% of trade value. Exchange fees are included; SEC and FINRA pass-through
fees are not. Every result is also reported at Alpaca's $0 commission, for reference only.

**Regulatory fees:**
- SEC Section 31 and FINRA TAF on sells, as dated in `quant/src/costs.mjs`. The pre-2025 SEC rate of $27.80 per
  $1M is applied to all of 2016–2022, which is above most historical rates.
- CAT: $0.00003 a share on every fill.
- No borrow fee. Every position is closed the same day. Alpaca's margin page states $0 borrow fees on
  easy-to-borrow shares; IBKR's borrow charges for same-day shorts were not checked. Shorts of hard-to-borrow
  names are a live-trading risk, covered in the next section.

**Spread.** h is the quoted NBBO half-spread at 09:35, which is when the orders are placed. It is the median of
(ask − bid)/2 over the SIP quotes from 09:34:55 to just before 09:35:00 (`/v2/stocks/quotes`, one request per
day for that day's 20 picks). Crossed quotes are skipped. If a stock has no quote in that window, its last quote
from 09:30 on is used. A stock with no quote at all is not traded.

**Fills:**
- **Entry:** a stop-market order at the opening-range high (long) or low (short). It fills at the trigger, or at
  the bar's open if price gaps through the trigger, plus k·h + s·price against the trade.
- **Stop exit:** at the stop, or the bar's open if price gaps through it, minus k·h + s·price against the trade.
- **Close exit:** market-on-close, filled at the official close, minus c·price.

| Case | k | s | c |
|---|---|---|---|
| Gross (reference) | 0 | 0 | 0, and no fees |
| **Base** | 1 | 1 bp | 0 |
| **Stress** | 2 | 3 bp | 2 bp |

The entry minute is resolved with SIP prints, as in amendment 1 of [PLAN.md](PLAN.md). If the prints don't
reproduce the bar, the trade is counted as stopped in the entry bar, the worst case.

## Rules (unchanged from PLAN.md unless listed)

- **Universe:** price > $5, 14-day average volume ≥ 1M shares, ATR14 > $0.50.
- **Picks:** the 20 stocks with the highest relative volume in the first 5 minutes (RV ≥ 1).
- **Direction:** set by the 5-minute candle; a flat candle means no trade.
- **Exit:** the stop, or the close otherwise.
- **Book:** $100,000.
- **Shares:** min(1% of book ÷ stop distance, 20% of book ÷ price).

**Grid: 12 candidates,** each using only what is known at 09:35:

| Setting | Values |
|---|---|
| Spread limit | h ≤ {no limit, 3 bp, 1.5 bp} of the mid. A pick that fails it is skipped, not replaced. |
| Stop distance | {10% of ATR (published), 25% of ATR} |
| Side | {both, long only} |

`hany-s0.1-both` is the published rule.

## Development: 2023-01-03 to 2026-12-18 (`round6.mjs quotes-dev`, `ticks-dev`, `dev`)

These years have already been read by the ORB study. They are used here only to choose.

**Selection:** the candidate with the highest base net at IBKR costs, among those with at least 1,000 trades and
stress net > 0 at IBKR costs. If none qualifies, the round stops here as a fail: the development result is
committed, no 2016–2022 one-minute data is downloaded, and no test is run.

**Diagnostics, which do not affect selection:**
- results at Alpaca costs;
- the chosen candidate's shorts split by Alpaca's *current* easy-to-borrow flag;
- the share of picks under each spread limit;
- each candidate's busiest day of exposure, as the sum of that day's entry notionals, an upper bound. Positions of
  up to $20k across 20 picks can need up to 4× intraday leverage. IBKR Canada's margin under CIRO rules may allow
  less; this is unverified.

## Test: 2016-01-04 to 2022-12-30, run once (`round6.mjs fetch-test …`, then `test`)

**What is new to this study:**
- No ORB result has been computed on these years.
- The data comes from Alpaca SIP: daily bars from 2015-10-01 (Alpaca's history begins 2016-01-04), then the
  universe, the 09:30–09:35 bars, full-day one-minute bars of the picks, 09:35 quotes, and the prints of ambiguous
  entry minutes. All of it goes to `.automation/orb16/`.
- Because ATR and relative volume need prior sessions, the first picks fall in about mid-February 2016.

**Already read before this plan:**
- Rounds 3 to 5 used SIP daily bars of 2016–2022 for other rules. Round 4 used open-to-close returns of
  prior-day attention stocks in 2016–2020, a related idea.
- Before this plan, two AAPL daily bars from January 2016 and a 5-second quote window on 2016-03-01 (AAPL, TSLA,
  AMC) were requested, only to check what the API returns.
- **Most important:** Zarattini, Barbon and Aziz (2024) developed the published ORB rule on 2016–2023 data. So
  these years are new for this round's choices (spread limit, stop distance, side, cost model), but not for the
  base rule. The base rule's clean out-of-sample evidence is its 2024–2026 gross result.

**Run:** the frozen candidate under base and stress costs at IBKR and Alpaca. The published rule
(`hany-s0.1-both`) is also run under the same costs, as a reference.

**Pass, at IBKR costs; all are required:**
1. Base net > 0, and the lower bound of the day-bootstrap 95% CI (10,000 resamples) > 0.
2. Stress net > 0.
3. At least 5 of the 7 calendar years positive at base.
4. Worst drawdown < 25% of the book.

`test` refuses to run if `results-round6-test.json` exists. Its output is committed as is.

## Afterwards

- **Pass:** ORB v2 is offered to the owner for a 20-session paper test on Alpaca paper. It is built and switched
  on only with the owner's explicit approval. Real money stays locked until the paper test also passes.
- **Fail:** it is reported as a fail. No rule is re-selected on 2016–2022.

## Files

- `round6.mjs`: the commands above.
- `round6.test.mjs`
- `results-round6-dev.json`, `results-round6-test.json`
- `orb.mjs`: `trade()` gains `stopMult` and `fill`, and the stores are parameterized. The defaults are unchanged,
  and `orb.mjs run-ticks` reproduces the committed `results-ticks.json` byte for byte.
