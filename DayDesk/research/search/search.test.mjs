import test from 'node:test'
import assert from 'node:assert/strict'
import {simulate,rules,slip} from './search.mjs'
import {sessionFor} from '../../quant/src/calendar.mjs'

test('the search runs the 23 pre-registered rules plus one benchmark', () => {
  const rs = rules()
  assert.equal(rs.filter(r => !r.benchmark).length, 23)
  assert.equal(rs.filter(r => r.benchmark).length, 1)
})

test('a trade enters at the next bar open and pays slippage and fees both ways', () => {
  const day = sessionFor('2025-03-03')
  const bars = Array.from({length: 78}, (_, i) => ({o: 2, h: 2.01, l: 1.99, c: 2, v: 100000}))
  bars[11] = {o: 2.2, h: 2.2, l: 2.2, c: 2.2, v: 100000} // entry bar after signal at j = 10
  const t = simulate(bars, 10, 30, day)
  assert.equal(t.buy, +(2.2 + slip(2.2)).toFixed(4))
  assert.equal(t.entryTs, day.open + 11 * 300000)
  assert.equal(t.exitTs, day.open + 17 * 300000, '30 minutes = six bars after entry')
  assert.ok(t.pnl < t.gross, 'costs reduce profit')
  assert.ok(t.qty * t.buy <= 1000)
})
