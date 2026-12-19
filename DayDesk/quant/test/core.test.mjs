import test from 'node:test'
import assert from 'node:assert/strict'
import { rng, normCdf, normInv, Ring, percentiles } from '../src/util.mjs'
import { CostModel } from '../src/costs.mjs'
import { sessionFor, tradingDays } from '../src/calendar.mjs'
import { Book } from '../src/execution.mjs'
import { RiskManager } from '../src/risk.mjs'
import { MarketState } from '../src/market.mjs'
import { ContextBuilder } from '../src/data/context.mjs'

test('PRNG is deterministic and normal quantiles invert the CDF', () => {
  const a = rng(5), b = rng(5)
  for (let i = 0; i < 100; i++) assert.equal(a(), b())
  for (const p of [0.001, 0.025, 0.5, 0.9, 0.999]) assert.ok(Math.abs(normCdf(normInv(p)) - p) < 2e-4)
})
test('ring buffer keeps the newest values in order', () => {
  const r = new Ring(3); for (const x of [1, 2, 3, 4, 5]) r.push(x)
  assert.deepEqual(r.toArray(), [3, 4, 5]); assert.equal(r.last(), 5); assert.equal(r.sum(), 12)
  assert.deepEqual(percentiles([1, 2, 3, 4], [0.5]), { p50: 2 })
})
test('fees: SEC Section 31 and FINRA TAF apply to sales only, by effective date, with TAF cap', () => {
  const c = new CostModel({ commissionPerShare: 0, minimumCommission: 0 })
  const after = Date.parse('2026-06-01T15:00:00Z'), gap = Date.parse('2025-12-01T15:00:00Z'), before = Date.parse('2025-01-15T15:00:00Z')
  assert.equal(c.fees('buy', 100, 100, after), 0)
  // $10,000 sale: SEC 20.60/M = $0.206 -> 0.21; TAF 100 × 0.000195 = 0.0195 -> 0.02
  assert.equal(c.fees('sell', 100, 100, after), 0.23)
  assert.equal(c.fees('sell', 100, 100, gap), 0.02)        // SEC rate $0 between 2025-05-14 and 2026-04-03
  assert.equal(c.fees('sell', 100, 100, before), 0.3)      // 27.80/M -> 0.28 + TAF 0.0166 -> 0.02
  assert.equal(c.fees('sell', 1_000_000, 1, after), 20.6 + 9.79) // TAF capped
  const k = new CostModel(); assert.equal(k.fees('buy', 10, 50, after), 1) // minimum commission
  assert.ok(k.borrow(10_000, 3600_000) > 0)
})
test('calendar: holidays, weekends, early closes, DST and uncovered years', () => {
  assert.equal(sessionFor('2025-12-25'), null); assert.equal(sessionFor('2026-12-19'), null)
  const e = sessionFor('2026-11-27'); assert.equal(e.close - e.open, 3.5 * 3600_000); assert.ok(e.early)
  assert.equal(sessionFor('2026-07-01').open, Date.parse('2026-07-01T13:30:00Z'))
  assert.equal(sessionFor('2026-01-05').open, Date.parse('2026-01-05T14:30:00Z'))
  assert.equal(sessionFor('2025-01-09'), null) // national day of mourning
  assert.throws(() => sessionFor('2028-01-03'), /No verified exchange calendar/)
  assert.equal(tradingDays('2026-12-21', '2026-12-31').length, 8)
})

// ---------- execution ----------
const open = Date.parse('2026-06-01T13:30:00Z'), close = open + 390 * 60_000
function setupBook({ mode = 'quotes', exec = {} } = {}) {
  const risk = new RiskManager()
  const market = new MarketState(['AAA'])
  const book = new Book({ costs: new CostModel(), exec: { orderLatencyMs: 100, orderTimeoutMs: 1000, ...exec }, startingCash: 100_000, verify: risk.verify, mode })
  return { risk, market, book, st: market.get('AAA') }
}
const quote = (st, at, bid, ask, bs = 500, as = 500) => st.onQuote({ bid, ask, bidSize: bs, askSize: as, ts: at }, at)
const intent = (o = {}) => ({ symbol: 'AAA', side: 1, strategy: 't', stop: 99, target: 103, risk: 1, holdMin: 30, price: 100, why: 'test', ...o })
// mint a legitimate approval via the risk manager
function approved(risk, book, market, now, o = {}) {
  risk.startDay({ date: 'd', open, close }, 100_000)
  const st = market.get('AAA')
  for (let i = 0; i < 20; i++) st.onBar({ ts: open + i * 60_000, open: 100, high: 100.05, low: 99.95, close: 100, volume: 10_000 }, open + (i + 1) * 60_000)
  const r = risk.evaluateEntry({ ...intent(o), barTs: now }, { now, market, book, mode: 'quotes' })
  assert.ok(r.ok, r.reason); return r
}

test('book refuses entries without a risk approval, and approvals are single use', () => {
  const { risk, market, book, st } = setupBook()
  const now = open + 30 * 60_000; quote(st, now - 10, 99.99, 100.01)
  assert.throws(() => book.submitEntry(intent(), { qty: 10 }, now), /Unapproved/)
  const r = approved(risk, book, market, now)
  book.submitEntry(intent(), r.approval, now)
  assert.throws(() => book.submitEntry(intent(), r.approval, now), /Unapproved/)
  assert.throws(() => { r.approval.qty = 1e9 }) // approved quantity is read-only
})
test('quote mode: order arrives after latency, pays the ask plus slippage, never fills before arrival', () => {
  const { risk, market, book, st } = setupBook()
  const now = open + 30 * 60_000; quote(st, now - 10, 99.99, 100.01)
  const r = approved(risk, book, market, now)
  const pos = book.submitEntry(intent(), r.approval, now)
  quote(st, now + 50, 99.5, 99.52); book.onQuote(st, now + 50); assert.equal(pos.qty, 0) // before arrival
  quote(st, now + 90, 100.00, 100.02); book.activate(now + 120, market)
  assert.equal(pos.qty, r.qty); assert.ok(pos.entryNotional / pos.qty > 100.02)
})
test('partial fills accumulate across quotes, and an expiring order leaves a partial position', () => {
  const { risk, market, book, st } = setupBook()
  const now = open + 30 * 60_000; quote(st, now - 10, 99.99, 100.01, 10_000, 10_000)
  const r = approved(risk, book, market, now); assert.ok(r.qty > 30)
  const pos = book.submitEntry(intent(), r.approval, now)
  quote(st, now + 20, 99.99, 100.01, 10, 10); book.activate(now + 100, market); assert.equal(pos.qty, 10)
  quote(st, now + 200, 99.99, 100.01, 10, 10); book.onQuote(st, now + 200); assert.equal(pos.qty, 20)
  book.onClock(now + 2000); assert.equal(pos.entryOrder, null); assert.equal(pos.qty, 20); assert.equal(pos.state, 'open')
})
test('no fills while halted; stop exits at the bid; ledger and P&L reconcile', () => {
  const { risk, market, book, st } = setupBook()
  const now = open + 30 * 60_000; quote(st, now - 10, 99.99, 100.01)
  const r = approved(risk, book, market, now)
  const pos = book.submitEntry(intent(), r.approval, now)
  st.halted = true; book.activate(now + 100, market); assert.equal(pos.qty, 0)
  st.halted = false; quote(st, now + 200, 99.99, 100.01); book.onQuote(st, now + 200); assert.equal(pos.qty, r.qty)
  quote(st, now + 5000, 98.9, 98.92); book.onQuote(st, now + 5000); assert.equal(pos.state, 'closing')
  quote(st, now + 5200, 98.8, 98.82); book.activate(now + 5200, market); book.onQuote(st, now + 5200)
  assert.equal(book.trades.length, 1); const t = book.trades[0]
  assert.equal(t.reason, 'stop'); assert.ok(t.exit < 98.8 + 1e-9); assert.ok(t.pnl < 0)
  assert.ok(Math.abs(book.cash - (100_000 + t.pnl)) < 0.02)
})
test('bar mode: fills pessimistically inside the next bar and stops fill at the worse of stop and open', () => {
  const { book, market, st } = setupBook({ mode: 'bars' })
  const shadow = new Book({ costs: new CostModel(), startingCash: 1e9, verify: 'research-shadow', mode: 'bars' })
  const t0 = open + 30 * 60_000
  st.onBar({ ts: t0 - 60_000, open: 100, high: 100.2, low: 99.9, close: 100, volume: 100_000 }, t0 + 2000)
  const pos = shadow.submitEntry({ ...intent({ price: 100.3 }), qty: 100 }, null, t0 + 2000) // limit = price + 10 bps chase
  const b1 = { ts: t0, open: 100.1, high: 100.5, low: 100.0, close: 100.4, volume: 100_000 }
  st.onBar(b1, t0 + 62_000); shadow.onBar(st, b1, t0 + 62_000)
  assert.equal(pos.qty, 100); assert.ok(pos.entryNotional / 100 >= Math.max(100.1, (100.5 + 100 + 100.4) / 3))
  const b2 = { ts: t0 + 60_000, open: 98.5, high: 98.7, low: 98.0, close: 98.2, volume: 100_000 } // gap through the 99 stop
  st.onBar(b2, t0 + 122_000); shadow.onBar(st, b2, t0 + 122_000)
  assert.equal(shadow.trades.length, 1); assert.ok(shadow.trades[0].exit <= 98.5); assert.equal(shadow.trades[0].reason, 'stop')
  void book; void market
})

// ---------- risk ----------
test('risk: outside entry window, stale quotes, wide spreads, duplicates and limits are rejected', () => {
  const { risk, market, book, st } = setupBook()
  const now = open + 30 * 60_000
  risk.startDay({ date: 'd', open, close }, 100_000)
  for (let i = 0; i < 20; i++) st.onBar({ ts: open + i * 60_000, open: 100, high: 100.05, low: 99.95, close: 100, volume: 10_000 }, open + (i + 1) * 60_000)
  const ev = (o = {}, t = now) => risk.evaluateEntry({ ...intent(o), barTs: t }, { now: t, market, book, mode: 'quotes' })
  assert.equal(ev({}, open + 60_000).reason, 'outside-entry-window')
  assert.equal(ev().reason, 'stale-quote')
  quote(st, now - 20_000, 99.99, 100.01); assert.equal(ev().reason, 'stale-quote')
  quote(st, now - 10, 99.5, 100.5); assert.equal(ev().reason, 'wide-spread')
  quote(st, now - 5, 99.99, 100.01)
  assert.equal(ev({ stop: 100.5 }).reason, 'stop-through-price')
  const ok = ev(); assert.ok(ok.ok)
  assert.equal(ev().reason, 'duplicate-intent')
  book.submitEntry(intent(), ok.approval, now)
  assert.equal(ev({}, now + 60_000).reason, 'already-positioned')
  assert.ok(ok.qty * 100 <= 100_000 * risk.cfg.maxPositionFrac)
  assert.ok(ok.qty * 1 <= 100_000 * risk.cfg.riskPerTradeFrac)
})
test('risk: correlation-aware limit shrinks a highly correlated second position', () => {
  const risk = new RiskManager({ maxCorrelatedFrac: 0.25, maxPositionFrac: 0.2 })
  const market = new MarketState(['AAA', 'BBB', 'CCC'])
  const book = new Book({ costs: new CostModel(), startingCash: 100_000, verify: risk.verify })
  risk.startDay({ date: 'd', open, close }, 100_000)
  const r = rng(3)
  let pa = 100, pc = 100
  for (let i = 0; i < 40; i++) {
    const common = r.normal() * 0.001, ind = r.normal() * 0.001
    pa *= Math.exp(common); pc *= Math.exp(ind)
    for (const [s, p] of [['AAA', pa], ['BBB', pa], ['CCC', pc]]) market.get(s).onBar({ ts: open + i * 60_000, open: p, high: p * 1.0005, low: p * 0.9995, close: p, volume: 1e5 }, open + (i + 1) * 60_000)
  }
  const now = open + 41 * 60_000
  for (const s of ['AAA', 'BBB', 'CCC']) { const p = market.get(s).last; quote(market.get(s), now - 5, +(p - 0.01).toFixed(2), +(p + 0.01).toFixed(2), 1e6, 1e6) }
  const mk = (s) => ({ symbol: s, side: 1, strategy: 't', stop: market.get(s).last * 0.99, target: market.get(s).last * 1.02, risk: 1, holdMin: 30, barTs: now })
  const a = risk.evaluateEntry(mk('AAA'), { now, market, book, mode: 'quotes' }); assert.ok(a.ok)
  const pa1 = book.submitEntry({ ...mk('AAA'), price: market.get('AAA').last }, a.approval, now)
  book.activate(now + 1000, market); assert.ok(pa1.qty > 0)
  const b = risk.evaluateEntry(mk('BBB'), { now: now + 1000, market, book, mode: 'quotes' })
  const c = risk.evaluateEntry(mk('CCC'), { now: now + 1000, market, book, mode: 'quotes' })
  assert.ok(market.corr('AAA', 'BBB') > 0.99)
  assert.ok(!b.ok || b.qty < c.qty, `correlated ${b.qty} vs uncorrelated ${c.qty}`)
})
test('risk: daily loss halts the day; drawdown kill persists across days until an operator reset', () => {
  const risk = new RiskManager({ dailyLossFrac: 0.01, maxDrawdownFrac: 0.02 })
  const market = new MarketState(['AAA'])
  const fake = { equity: 100_000, positions: new Map(), checkIntegrity: () => null }
  const book = { ...fake, equity: () => fake.equity, positions: new Map(), checkIntegrity: () => null }
  risk.startDay({ date: 'd1', open, close }, 100_000)
  fake.equity = 98_900; assert.equal(risk.monitor(open + 60_000, { book, market, lastFeedAt: open + 60_000 }).flatten, 'daily-loss-limit')
  assert.equal(risk.dayHalt, 'daily-loss-limit')
  risk.startDay({ date: 'd2', open: open + 86_400_000, close: close + 86_400_000 }, 98_900); assert.equal(risk.dayHalt, null)
  fake.equity = 97_900; assert.equal(risk.monitor(open + 86_460_000, { book, market, lastFeedAt: open + 86_460_000 }).flatten, 'max-drawdown')
  risk.startDay({ date: 'd3', open, close }, 97_900); assert.equal(risk.killed, 'max-drawdown')
  assert.throws(() => risk.reset()); risk.reset('reviewed by operator'); assert.equal(risk.killed, null)
})
test('risk: feed silence degrades then halts; internal inconsistency fails closed', () => {
  const risk = new RiskManager()
  const market = new MarketState(['AAA'])
  const book = { equity: () => 100_000, positions: new Map(), checkIntegrity: () => null }
  risk.startDay({ date: 'd', open, close }, 100_000)
  const t = open + 3600_000
  risk.monitor(t, { book, market, lastFeedAt: t - 15_000 }); assert.equal(risk.degraded, 'feed-silent')
  risk.monitor(t, { book, market, lastFeedAt: t - 1000 }); assert.equal(risk.degraded, null)
  assert.equal(risk.monitor(t, { book, market, lastFeedAt: t - 61_000 }).flatten, 'feed-dead')
  const bad = { ...book, checkIntegrity: () => 'cash-not-finite' }
  assert.match(risk.monitor(t, { book: bad, market, lastFeedAt: t }).flatten, /state-integrity/)
  assert.ok(risk.blocked)
})

// ---------- context ----------
test('context: built only from completed sessions and split-adjusted', () => {
  const cb = new ContextBuilder('SPY')
  assert.deepEqual(cb.contextFor(['AAA']).AAA, {})
  const bars = (p, v) => Array.from({ length: 390 }, (_, i) => ({ ts: open + i * 60_000, open: p, high: p * 1.001, low: p * 0.999, close: p, volume: v, minuteIndex: i }))
  for (let d = 0; d < 6; d++) cb.addSession('2026-06-0' + d, new Map([['AAA', bars(200, 1000)], ['SPY', bars(500, 1e4)]]))
  const before = cb.contextFor(['AAA']).AAA
  assert.equal(before.prevClose, 200); assert.equal(before.adv, 390_000); assert.ok(Math.abs(before.volProfile[389] - 1) < 1e-9)
  cb.applyCorporateActions([{ type: 'split', symbol: 'AAA', ratio: 2 }])
  const after = cb.contextFor(['AAA']).AAA
  assert.equal(after.prevClose, 100); assert.equal(after.adv, 780_000)
})

test('expired entries never fill on activation or quote updates',()=>{
 const book=new Book({costs:new CostModel(),startingCash:10000,verify:'research-shadow'})
 const st={symbol:'AAA',halted:false,quote:{ts:20000,receivedAt:20000,bid:100,ask:100,bidSize:100,askSize:100}}
 const market=new Map([['AAA',st]])
 const p=book.submitEntry({symbol:'AAA',side:1,strategy:'orb',qty:1,price:100,stop:99,target:102,holdMin:5},null,0)
 book.activate(20000,market);book.onQuote(st,20000)
 assert.equal(p.qty,0);book.onClock(20000);assert.equal(book.positions.size,0)
})
test('stale quotes cannot fill entries or exits, fresh quotes resume fills',()=>{
 const book=new Book({costs:new CostModel(),startingCash:10000,verify:'research-shadow',exec:{orderTimeoutMs:60000,maxQuoteAgeMs:1000}})
 const st={symbol:'AAA',halted:false,quote:{ts:0,receivedAt:0,bid:100,ask:100,bidSize:100,askSize:100}}
 const market=new Map([['AAA',st]])
 const p=book.submitEntry({symbol:'AAA',side:1,strategy:'orb',qty:1,price:100,stop:99,target:102,holdMin:5},null,0)
 book.activate(2000,market);book.onQuote(st,2000);assert.equal(p.qty,0)
 st.quote={...st.quote,ts:2001,receivedAt:2001};book.onQuote(st,2001);assert.equal(p.qty,1)
 book.requestExit(p,'test',2002);book.activate(4000,market);book.onQuote(st,4000);assert.equal(p.qty,1)
 st.quote={...st.quote,ts:4001,receivedAt:4001};book.onQuote(st,4001);assert.equal(book.positions.size,0)
})
