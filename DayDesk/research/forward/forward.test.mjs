import test from 'node:test'
import assert from 'node:assert/strict'
import {frozen,merge,windowsFor,evaluate,run,START} from './forward.mjs'
import {sessionFor,tradingDays} from '../../quant/src/calendar.mjs'

// Synthetic 5-minute tape: a $2 stock with enough dollar volume to pass the liquidity rules.
function tape(symbol, days, bump = () => 1) {
  const bars = []
  for (const d of days) for (let t = d.open, i = 0; t < d.close; t += 300000, i++) {
    const p = 2 * (1 + 0.002 * Math.sin(i + d.open / 1e8)) * bump(t)
    bars.push([t / 1000, p, p * 1.003, p * 0.997, p * 1.001, 200000])
  }
  return {symbol, splits: [], bars}
}

test('the frozen rule is configuration 88 for all four groups', () => {
  const f = frozen()
  assert.equal(f.books.length, 4)
  assert.equal(f.universe.length, 1505)
  for (const b of f.books) assert.deepEqual([b.spec.model, b.spec.index, b.spec.entry, b.spec.guard, b.spec.selective], ['profit', 2, 'wide', true, true])
})

test('stored sessions are never rewritten and open sessions are not stored', () => {
  const days = tradingDays('2026-12-14', '2026-12-16')
  const first = tape('ZZZ', days.slice(0, 2))
  const now = days[2].open + 3600e3 // during the third session
  const stored = merge(null, tape('ZZZ', days), now)
  assert.equal(stored.bars.length, first.bars.length, 'the session in progress is excluded')
  const revised = tape('ZZZ', days, () => 1.5)
  const again = merge(stored, revised, days[2].close + 3600e3)
  assert.deepEqual(again.bars.slice(0, first.bars.length), stored.bars, 'earlier sessions keep their first recorded values')
  assert.equal(again.bars.length, revised.bars.length)
})

test('decisions use only bars before the entry bar', () => {
  const days = tradingDays('2026-11-02', '2026-12-18')
  const last = days.at(-1)
  const base = tape('ZZZ', days)
  const future = tape('ZZZ', days, t => (t >= last.open + 17 * 300000 ? 3 : 1)) // change bar 17 onward
  const w = s => windowsFor([{k: 'ZZZ', fold: 0}], {from: last.date, to: last.date, read: () => s}).find(x => x.ts === last.open + 18 * 300000)
  const a = w(base), b = w(future)
  assert.ok(a && b, 'window at bar 18 exists')
  assert.deepEqual(a.rows[0].x, b.rows[0].x, 'features ignore the bar just before entry and everything after')
  assert.notDeepEqual(a.rows[0].quotes, b.rows[0].quotes, 'outcomes do use later bars')
})

test('evaluation stays IN PROGRESS before 40 sessions and requires every criterion', () => {
  const book = (net, best) => ({stats: {net, withoutBest: net - best, fees: 1, randomNet: -10, halt: null}, stress: {net: net - 5, halt: null}, trades: []})
  assert.equal(evaluate([book(10, 1), book(10, 1), book(10, 1), book(10, 1)], 39).verdict, 'IN PROGRESS')
  assert.equal(evaluate([book(10, 1), book(10, 1), book(10, 1), book(10, 1)], 40).verdict, 'FAIL', 'too few trades')
})

test('forward runs refuse dates before the start', () => {
  assert.throws(() => run({from: '2026-12-18', write: false, read: () => null}), /start on/)
  assert.equal(sessionFor(START).date, START)
})
