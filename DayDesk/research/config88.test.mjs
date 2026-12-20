import test from 'node:test'
import assert from 'node:assert/strict'
import {diagnose} from './config88-diagnosis.mjs'

test('config 88 diagnosis reconciles with the published group results', () => {
  const d = diagnose()
  assert.deepEqual(Object.values(d.groups).map(g => g.net), [501, 262.84, 346.86, -70.22])
  for (const g of Object.values(d.groups)) assert.deepEqual(g.exitReasons, ['Time'])
  assert.equal(d.selection.configs, 192)
  assert.equal(d.selection.rankOf88, 1, 'config 88 is the best of 192 after the fact')
  assert.equal(d.pooled.trades, 69)
  assert.ok(d.pooled.restNet < 0, 'the trades other than the four largest lose money')
  assert.ok(d.pooled.ci95[0] < 0, 'even before multiple-testing correction the interval includes a loss')
  assert.ok(d.selection.validationChosenTotal < 0, 'the rules chosen in advance lose money overall')
})
