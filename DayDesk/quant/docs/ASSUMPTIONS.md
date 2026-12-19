# Material assumptions

Every number below can be overridden in code/config. Each is a modelling choice, not a fact about a
specific broker. Re-verify dated items before relying on them.

## Costs (`src/costs.mjs`)

| Item | Value | Source / rationale |
|---|---|---|
| Commission | $0.005/share, $1 minimum, ≤ 1% of notional | Typical per-share retail/pro pricing. Zero-commission brokers are compensated through order flow; that cost appears as worse execution, which is modelled through slippage and paying the touch, not ignored. |
| SEC Section 31 fee (sales) | $20.60 per $1M from 2026-04-04; $0.00 from 2025-05-14 to 2026-04-03; $27.80 before | SEC Fee Rate Advisory 2026-2 and Release 34-104909 (verified Dec 2026 via web search; the earlier periods are from the same advisories series and should be re-checked). |
| FINRA TAF (sales) | $0.000195/share, max $9.79/trade from 2026-04-04; $0.000166, max $8.30 before | FINRA Information Notice 2026-03-17. A proposed Oct–Dec 2026 pause (SR-FINRA-2026-021) is **not** assumed. |
| Slippage | 1 bp beyond the touch, each side | On top of paying the full spread. |
| Short borrow | 0.5% annualised, pro rata | Easy-to-borrow assumption; hard-to-borrow names are not modelled — disable shorts (`allowShort:false`) if unsure. Rule 201 (SSR) is not modelled. |

## Execution (`src/execution.mjs`)

- Decision → venue arrival latency 150 ms (network + broker); orders expire after 10 s in quote mode and 120 s in bar mode (bars arrive every 60 s; feed-silence limits are 90 s / 300 s there).
- Quote mode: buys pay the ask, sells receive the bid, ≤ 100% of displayed size per quote update; no queue position, no hidden liquidity, no price improvement. Entry limit = signal price + 10 bps.
- Bar mode (no quotes): fill inside the next bar at the worse of open and typical price ± an assumed 3 bp half spread, ≤ 2% of bar volume; stops fill at the worse of stop and open; stop is assumed to trade before target within the same bar.
- Positions never carry overnight. Anything unresolved at the close is liquidated at the last touch minus a 25 bp penalty and **flagged** (`unresolved-at-close`).
- No fills while a symbol is halted.

## Data

- **Synthetic data** (default for research here) validates the machinery only. It has no information about real-market profitability. Mid prices are martingales unless an effect is explicitly planted.
- IEX feed: one exchange (~2–3% of consolidated volume). IEX BBO is often wider than the NBBO, so IEX-based simulations overstate spread costs; IEX trade prints are a small subset of all trades. Trading statuses (halts) are not streamed on IEX.
- Yahoo 1-minute bars (`fetch-yahoo`): unofficial, ~30 days of history, consolidated volume, may be revised; personal research only under Yahoo's terms. Bars only, so quote-driven strategies are NOT TESTED on it.
- Recording datasets: universe chosen at recording time ⇒ **survivorship and selection bias are not controlled**; reports print this.
- Corporate actions: splits/dividends must be supplied for recording datasets (`corporateActions`); the live context uses Alpaca's split-adjusted bars.
- Calendar: NYSE holidays/early closes for 2024–2026 are tabulated in `src/calendar.mjs` from NYSE schedules and must be re-verified; other years throw instead of guessing. Live sessions use the broker calendar endpoint.

## Strategy and research

- Strategy parameters are unfitted practitioner-style priors (see `src/strategies/index.mjs`). They were **not** tuned on any data in this repository.
- Candidate-level evaluation uses a fixed $10,000 notional per candidate and the same fill engine; portfolio-level evaluation adds capital, risk limits and position overlap.
- Pass criteria (`src/research/pipeline.mjs` `CRITERIA`) were fixed before running any experiment: ≥ 100 OOS trades, 95% day-clustered bootstrap CI of net bps/trade above 0, deflated Sharpe probability ≥ 0.95, ≥ 75% of parameter perturbations profitable, positive in ≥ 2 regimes with ≥ 30 trades.
- The lockbox (final 20% of sessions) is evaluated only for strategies that pass on development data, at most once per configuration (ledger in `reports/lockbox-ledger.json`).
