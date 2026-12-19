import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SyntheticMarket } from '../src/data/synthetic.mjs'
import { syntheticDataset, recordingDataset } from '../src/data/datasets.mjs'
import { ContextBuilder } from '../src/data/context.mjs'
import { Runtime } from '../src/runtime.mjs'
import { runBacktest } from '../src/backtest.mjs'
import { tradingDays } from '../src/calendar.mjs'
import { fitLogistic, fitGBDT, fitAnomaly, auc } from '../src/ml/models.mjs'
import { psr, deflatedSharpe, bootstrapMean, dailyStats, tradeStats } from '../src/research/stats.mjs'
import { research } from '../src/research/pipeline.mjs'
import { researchMarkdown } from '../src/research/report.mjs'
import { loadRegistry, recordResearch, approve, recordShadowSession, configHash } from '../src/registry.mjs'
import { rng } from '../src/util.mjs'
import { normalizeMessage, streamMarket, fetchHistoricalBars } from '../feed.mjs'
import { serveDashboard } from '../dashboard/server.mjs'
import { STRATEGIES, makeStrategies } from '../src/strategies/index.mjs'

// A few synthetic sessions with warm context, generated once.
const sessions = tradingDays('2024-03-01', '2024-03-20')
const market = new SyntheticMarket({ seed: 21 })
const ctxb = new ContextBuilder('SPY')
const days = []
for (const s of sessions) {
  const d = market.day(s)
  days.push({ session: s, events: d.events, context: ctxb.contextFor([...market.symbols, 'SPY', ...new Set(Object.values(market.sectorMap))]) })
  const bars = new Map()
  for (const [e] of d.events) if (e.type === 'bar') { if (!bars.has(e.symbol)) bars.set(e.symbol, []); bars.get(e.symbol).push({ ...e, minuteIndex: (e.ts - s.open) / 60_000 }) }
  ctxb.addSession(s.date, bars, true)
}
const day = days.at(-1)
const mkRt = (o = {}) => new Runtime({ symbols: market.symbols, sectors: market.sectorMap, gate: { mode: 'all' }, trackCandidates: true, ...o })
function runDay(events, o) { const rt = mkRt(o); rt.startDay(day.session, day.context); for (const [e, at] of events) rt.process(e, at); rt.endDay(); return rt }

test('no look-ahead: corrupting every event after T leaves all decisions before T unchanged', () => {
  const T = day.session.open + 200 * 60_000
  const a = runDay(day.events)
  const corrupted = day.events.map(([e, at]) => at > T && e.type !== 'status' ? [{ ...e, ...(e.type === 'quote' ? { bid: e.bid * 1.3, ask: e.ask * 1.3 } : e.type === 'trade' ? { price: e.price * 0.7 } : { open: e.open * 2, high: e.high * 2, low: e.low * 2, close: e.close * 2, volume: e.volume * 9 }) }, at] : [e, at])
  const b = runDay(corrupted)
  const strip = cs => cs.filter(c => c.at <= T).map(({ outcome, ...c }) => JSON.stringify(c))
  assert.ok(strip(a.candidates).length > 10)
  assert.deepEqual(strip(b.candidates), strip(a.candidates))
  const tradesBefore = r => r.book.trades.filter(t => t.closedAt <= T).map(t => JSON.stringify(t))
  assert.deepEqual(tradesBefore(b), tradesBefore(a))
})
test('deterministic: identical input gives an identical ledger; flat at the close', () => {
  const a = runDay(day.events), b = runDay(day.events)
  assert.deepEqual(a.book.trades, b.book.trades); assert.equal(a.book.cash, b.book.cash)
  assert.equal(a.book.positions.size, 0); assert.deepEqual(a.days[0].unresolved, [])
  assert.ok(a.book.trades.every(t => t.closedAt <= day.session.close))
})
test('runtime rejects out-of-order, future-stamped, incomplete and malformed events without throwing', () => {
  const rt = mkRt(); rt.startDay(day.session, day.context)
  const t = day.session.open + 60 * 60_000
  assert.equal(rt.process({ type: 'quote', symbol: 'AAA', ts: t, bid: 10, ask: 10.01, bidSize: 1, askSize: 1 }, t + 5), true)
  assert.equal(rt.process({ type: 'quote', symbol: 'AAA', ts: t, bid: 10, ask: 10.01, bidSize: 1, askSize: 1 }, t), false) // receipt time went backwards
  assert.equal(rt.process({ type: 'quote', symbol: 'AAA', ts: t + 999, bid: 10, ask: 10.01, bidSize: 1, askSize: 1 }, t + 10), false) // from the future
  assert.equal(rt.process({ type: 'quote', symbol: 'AAA', ts: t + 20, bid: 10.02, ask: 10.01, bidSize: 1, askSize: 1 }, t + 20), false) // crossed
  assert.equal(rt.process({ type: 'bar', symbol: 'AAA', ts: t, open: 10, high: 10, low: 10, close: 10, volume: 1 }, t + 30), false) // incomplete bar
  assert.equal(rt.process({ type: 'bar', symbol: 'AAA', ts: t - 60_000, open: 10, high: 9, low: 10, close: 10, volume: 1 }, t + 40), false) // high < low
  assert.equal(rt.process({ type: 'quote', symbol: 'ZZZ', ts: t, bid: 1, ask: 1, bidSize: 1, askSize: 1 }, t + 50), false)
  assert.equal(rt.process(null, t + 60), false); assert.equal(rt.process({ type: 'weird', symbol: 'AAA', ts: t }, t + 70), false)
  assert.ok(rt.stats.malformed >= 5 && rt.stats.outOfOrder === 1)
})
test('stale feed: silence blocks entries and a dead feed flattens', () => {
  const rt = mkRt(); rt.startDay(day.session, day.context)
  const cut = day.session.open + 120 * 60_000
  for (const [e, at] of day.events) { if (at > cut) break; rt.process(e, at) }
  rt.clock(cut + 15_000); assert.equal(rt.risk.degraded, 'feed-silent')
  rt.clock(cut + 61_000); assert.equal(rt.risk.dayHalt, 'feed-dead')
  for (const p of rt.book.positions.values()) assert.notEqual(p.state, 'open')
})
test('halted symbol: no entries are approved while a trading halt is in force', () => {
  const rt = mkRt(); rt.startDay(day.session, day.context)
  const t = day.session.open + 90 * 60_000
  for (const [e, at] of day.events) { if (at > t) break; rt.process(e, at) }
  rt.process({ type: 'status', symbol: 'AAA', ts: t, halted: true, reason: 'T1' }, t + 1)
  const r = rt.risk.evaluateEntry({ symbol: 'AAA', side: 1, strategy: 'x', stop: 1, target: 1e6, barTs: t }, { now: t + 2, market: rt.market, book: rt.book, mode: 'quotes' })
  assert.equal(r.reason, 'symbol-halted')
})
test('kill switch stops entries immediately and exits positions', () => {
  const rt = mkRt(); rt.startDay(day.session, day.context)
  const t = day.session.open + 150 * 60_000
  for (const [e, at] of day.events) { if (at > t) break; rt.process(e, at) }
  rt.risk.kill('operator'); const before = rt.stats.accepted
  for (const [e, at] of day.events) if (at > t) rt.process(e, at)
  assert.equal(rt.stats.accepted, before); rt.endDay(); assert.equal(rt.book.positions.size, 0)
})
test('null world: candidate outcomes lose roughly the round-trip cost (no free lunch in the simulator)', () => {
  const rt = runDay(days.slice(-3).flatMap(() => []).concat(day.events))
  const xs = rt.candidates.filter(c => c.outcome).map(c => c.outcome.netBps)
  const m = xs.reduce((a, x) => a + x, 0) / xs.length
  assert.ok(xs.length > 50); assert.ok(m < 0 && m > -40, `mean ${m}`)
})
test('every strategy is causal and robust to short histories', () => {
  const strategies = makeStrategies(Object.keys(STRATEGIES))
  const rt = mkRt(); rt.startDay(day.session, day.context)
  for (const s of strategies) for (const st of rt.market.symbols.values()) assert.equal(s.evaluate(st, { regime: { regime: 'range' }, bench: rt.market.get('SPY') }), null)
})

// ---------- ML & statistics ----------
test('GBDT learns a nonlinear rule; logistic learns a linear one; AUC is correct', () => {
  const r = rng(4), X = [], y = [], Xl = [], yl = []
  for (let i = 0; i < 3000; i++) { const a = r() * 2 - 1, b = r() * 2 - 1, c = r(); X.push([a, b, c]); y.push(a * b > 0 ? 1 : 0); Xl.push([a, b, c]); yl.push(a + 0.5 * b + 0.3 * r.normal() > 0 ? 1 : 0) }
  const g = fitGBDT(X.slice(0, 2000), y.slice(0, 2000), { trees: 80, depth: 3 })
  assert.ok(auc(X.slice(2000).map(x => g.predict(x)), y.slice(2000)) > 0.9)
  const l = fitLogistic(Xl.slice(0, 2000), yl.slice(0, 2000))
  assert.ok(auc(Xl.slice(2000).map(x => l.predict(x)), yl.slice(2000)) > 0.85)
  assert.equal(auc([0.1, 0.2, 0.3, 0.4], [0, 0, 1, 1]), 1); assert.equal(auc([0.4, 0.3], [0, 1]), 0)
  const an = fitAnomaly(X); assert.ok(an.score([50, 0, 0.5]) > 20 && an.score([0, 0, 0.5]) < 3)
})
test('statistics: PSR, deflation, bootstrap CI and drawdown', () => {
  const r = rng(8), good = Array.from({ length: 250 }, () => 0.001 + 0.01 * r.normal()), noise = Array.from({ length: 250 }, () => 0.01 * r.normal())
  assert.ok(psr(good) > psr(noise))
  assert.ok(deflatedSharpe(good, 100, 0.004) < psr(good))
  const ci = bootstrapMean(good); assert.ok(ci.lo < 0.001 && ci.hi > 0.0005)
  assert.ok(Math.abs(dailyStats([0.1, -0.5, 0.2]).maxDrawdown - 0.5) < 1e-12)
  const t = tradeStats([{ pnl: 2 }, { pnl: -1 }, { pnl: 1 }]); assert.equal(t.profitFactor, 3); assert.equal(t.winRate, 2 / 3)
})

// ---------- research pipeline ----------
test('research pipeline: walk-forward, lockbox untouched without candidates, report renders', async () => {
  const ds = syntheticDataset({ from: '2024-01-02', to: '2024-03-28', seed: 5 })
  const r = await research({ dataset: ds, trainDays: 20, testDays: 10, sensitivity: false, finalHoldout: true })
  assert.ok(r.walkForward.folds >= 2)
  assert.equal(r.split.lockbox.count, Math.floor((ds.sessions.length - 10) * 0.2))
  assert.ok(r.split.dev[1] < r.split.lockbox.dates[0], 'development period ends before the lockbox')
  for (const s of Object.values(r.strategies)) assert.notEqual(s.verdict.status, 'CANDIDATE')
  assert.equal(r.holdout.status, 'NOT SPENT')
  assert.match(r.recommendation, /remain inactive/)
  assert.match(researchMarkdown(r), /Lockbox holdout/)
})

// ---------- registry ----------
test('registry never auto-promotes from synthetic evidence and approval needs a human and forward evidence', async () => {
  const reg = await loadRegistry(join(tmpdir(), 'nope-' + Date.now() + '.json'))
  const report = { generatedAt: 'x', dataset: { source: 'synthetic' }, holdout: { perStrategy: { orb: { confirmed: true } } }, strategies: { orb: { verdict: { status: 'CANDIDATE' }, oos: { trades: 500, meanNetBps: 5 } } } }
  recordResearch(reg, report); assert.equal(reg.strategies.orb.status, 'experimental')
  recordResearch(reg, { ...report, dataset: { source: 'recordings' } }); assert.equal(reg.strategies.orb.status, 'shadow')
  assert.throws(() => approve(reg, 'orb', { by: 'me', note: 'ok' }), /forward shadow sessions/)
  for (let i = 0; i < 20; i++) recordShadowSession(reg, 'orb', { date: '2026-01-' + String(i + 1).padStart(2, '0'), trades: 2, pnl: 5 })
  assert.throws(() => approve(reg, 'orb', { by: 'me' }), /--by and --note/)
  approve(reg, 'orb', { by: 'me', note: 'reviewed' }); assert.equal(reg.strategies.orb.status, 'approved')
  assert.equal(reg.strategies.orb.approval.configHash, configHash('orb'))
  recordResearch(reg, { ...report, dataset: { source: 'recordings' }, strategies: { orb: { verdict: { status: 'NO EDGE' }, oos: { trades: 500, meanNetBps: -3 } } } })
  assert.equal(reg.strategies.orb.status, 'shadow')
})

// ---------- feed / data adapters ----------
test('feed normalises trades and halts; statuses require SIP; subscription includes trades', async () => {
  const t = '2026-12-18T15:01:00.5Z'
  assert.deepEqual(normalizeMessage({ T: 't', S: 'AAA', p: 10.5, s: 100, t }), { type: 'trade', symbol: 'AAA', ts: Date.parse(t), price: 10.5, size: 100 })
  assert.equal(normalizeMessage({ T: 's', S: 'AAA', sc: 'H', rc: 'T1', t }).halted, true)
  assert.equal(normalizeMessage({ T: 's', S: 'AAA', sc: 'T', rc: 'C9', t }).halted, false)
  await assert.rejects(streamMarket({ key: 'k', secret: 's', symbols: ['AAA'], statuses: true, onEvent: () => {} }), /SIP/)
  class WS extends EventTarget { static last; constructor(u) { super(); this.sent = []; WS.last = this } send(d) { this.sent.push(JSON.parse(d)) } close() { this.dispatchEvent(new Event('close')) } msg(...m) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(m) })) } }
  const stop = new AbortController(), got = []
  const p = streamMarket({ key: 'k', secret: 's', symbols: ['AAA'], trades: true, WebSocketImpl: WS, signal: stop.signal, onEvent: e => got.push(e) })
  const ws = WS.last; ws.msg({ T: 'success', msg: 'connected' }); ws.msg({ T: 'success', msg: 'authenticated' })
  assert.deepEqual(ws.sent[1].trades, ['AAA'])
  ws.msg({ T: 'subscription', quotes: ['AAA'], bars: ['AAA'], trades: ['AAA'] }); ws.msg({ T: 't', S: 'AAA', p: 1, s: 2, t })
  assert.equal(got[0].type, 'trade'); stop.abort(); await p
})
test('historical bars: market-data endpoint only, split-adjusted, paginated', async () => {
  const calls = []
  const fetchImpl = async (url, opt) => {
    calls.push(url); assert.equal(url.origin, 'https://data.alpaca.markets'); assert.equal(url.pathname, '/v2/stocks/bars')
    assert.equal(url.searchParams.get('adjustment'), 'split'); assert.equal(opt.redirect, 'error'); assert.ok(!opt.method)
    const page = url.searchParams.get('page_token')
    return { ok: true, json: async () => page ? { bars: { AAA: [{ t: '2026-01-02T14:31:00Z', o: 2, h: 2, l: 2, c: 2, v: 5 }] }, next_page_token: null }
      : { bars: { AAA: [{ t: '2026-01-02T14:30:00Z', o: 1, h: 1, l: 1, c: 1, v: 5 }] }, next_page_token: 'n2' } }
  }
  const out = await fetchHistoricalBars({ key: 'k', secret: 's', symbols: ['AAA'], start: 'a', end: 'b', fetchImpl })
  assert.equal(calls.length, 2); assert.equal(out.AAA.length, 2); assert.equal(out.AAA[1].close, 2)
})
test('recording dataset replays v2 journals through the same backtest path', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dw-rec-'))
  try {
    for (const d of days.slice(-3)) {
      const rows = [{ kind: 'session', version: 2, date: d.session.date, session: { open: d.session.open, close: d.session.close }, symbols: [...market.symbols, 'SPY'], sectors: {}, feed: 'iex', fidelity: 'quotes+trades+bars' },
        ...d.events.filter(([e]) => ['AAA', 'BBB', 'SPY'].includes(e.symbol)).map(([event, receivedAt]) => ({ kind: 'event', event, receivedAt }))]
      await writeFile(join(dir, `s-${d.session.date}.ndjson`), rows.map(r => JSON.stringify(r)).join('\n'))
    }
    const ds = await recordingDataset(dir)
    assert.equal(ds.meta.survivorshipControlled, false)
    const rt = await runBacktest({ dataset: ds, warmupDays: 1, runtime: { gate: { mode: 'all' } } })
    assert.equal(rt.days.length, 2); assert.ok(rt.stats.events > 1000)
  } finally { await rm(dir, { recursive: true }) }
})

// ---------- dashboard ----------
test('dashboard is read-only and localhost-only', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dw-dash-'))
  await mkdir(join(dir, 'dashboard')); await mkdir(join(dir, 'state'))
  await writeFile(join(dir, 'dashboard', 'index.html'), '<p>ok</p>'); await writeFile(join(dir, 'state', 'latest.json'), '{"schema":1}')
  const port = 18000 + Math.floor(Math.random() * 1000)
  const server = await serveDashboard({ port, dir })
  try {
    const base = `http://127.0.0.1:${port}`
    assert.equal((await fetch(base + '/state')).status, 200)
    assert.deepEqual(await (await fetch(base + '/state')).json(), { schema: 1 })
    assert.equal((await fetch(base + '/state', { method: 'POST' })).status, 403)
    assert.equal((await fetch(base + '/../secrets')).status, 404)
  } finally { server.close(); await rm(dir, { recursive: true }) }
})

test('bar mode: orders and feed-silence limits outlive the 60 s bar interval', () => {
  const rt = new Runtime({ symbols: ['AAA'], mode: 'bars' })
  assert.ok(rt.book.x.orderTimeoutMs > 60_000, 'entry orders must survive until the next bar')
  assert.ok(rt.risk.cfg.feedSilenceMs > 60_000, 'feed must not read silent between bars')
  const q = new Runtime({ symbols: ['AAA'], mode: 'quotes' })
  assert.equal(q.book.x.orderTimeoutMs, 10_000)
  const o = new Runtime({ symbols: ['AAA'], mode: 'bars', exec: { orderTimeoutMs: 5_000 } })
  assert.equal(o.book.x.orderTimeoutMs, 5_000, 'explicit settings win')
})

test('yahoo: minute bars become causal bar-fidelity session recordings', async () => {
  const { writeYahooRecordings } = await import('../src/data/yahoo.mjs')
  const { sessionFor } = await import('../src/calendar.mjs')
  const s = { d: '2026-12-14' }, sess = sessionFor(s.d)
  const fetchImpl = async (url) => {
    const symbol = decodeURIComponent(url.pathname.split('/').pop())
    const p1 = +url.searchParams.get('period1') * 1000, p2 = +url.searchParams.get('period2') * 1000
    const ts = [], o = []
    for (let t = sess.open; t < sess.close; t += 60_000) if (t >= p1 && t < p2) { ts.push(t / 1000); o.push(100 + (t - sess.open) / 3.6e6) }
    ts.push(sess.open / 1000 + 30) ; o.push(1) // misaligned timestamp: must be dropped
    return { ok: true, json: async () => ({ chart: { result: [{ meta: { symbol, currency: 'USD' }, timestamp: ts,
      indicators: { quote: [{ open: o, high: o.map(x => x + 0.1), low: o.map(x => x - 0.1), close: o, volume: o.map(() => 1000) }] } }] } }) }
  }
  const dir = await mkdtemp(join(tmpdir(), 'dw-yahoo-'))
  try {
    const written = await writeYahooRecordings({ symbols: ['AAA', 'SPY'], dir, fetchImpl, now: sess.close + 3600_000 })
    assert.deepEqual(written, [s.d])
    const ds = await recordingDataset(dir)
    assert.equal(ds.meta.fidelity, 'bars')
    let n = 0, last = -Infinity
    for await (const day of ds.days()) for (const [ev, at] of day.events) {
      n++; assert.ok(at >= ev.ts + 60_000, 'a bar is only known after its minute closes')
      assert.ok(at >= last); last = at; assert.ok(ev.open > 50)
    }
    assert.equal(n, 2 * 390)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
