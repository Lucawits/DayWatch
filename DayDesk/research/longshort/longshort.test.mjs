import test from 'node:test'
import assert from 'node:assert/strict'
import {universe,legs,position,costModel,GRID,BOOK} from './longshort.mjs'
import {bars} from './yahoo.mjs'

const R={sym:[0,1,2,3,4,5],px:[50,9,30,20,15,100],dv:[6e8,9e8,5e8,4e8,3e8,2e8],r1:[.02,-.01,-.03,.04,.01,-.02],vr:[1,5,3,2,.5,4]}
for(const k of ['r5','r20'])R[k]=R.r1

test('universe ranks by dollar volume and drops prices under $10', () => {
  assert.deepEqual(universe(R,0,6,3),[0,2,3])
  assert.deepEqual(universe(R,0,6,10),[0,2,3,4,5])
})

test('reversal legs: long the lowest, short the highest; attention shorts high volume on up days', () => {
  const ids=universe(R,0,6,10)
  assert.deepEqual(legs(R,ids,{signal:'r1',N:2}),{longs:[2,5],shorts:[0,3]})
  assert.deepEqual(legs(R,ids,{signal:'att',N:1}),{longs:[4],shorts:[3]})
  assert.equal(GRID.length,16)
})

test('auction positions at Alpaca costs, with stress', () => {
  // Long 100 shares at $100 -> $101 on 2026-06-01. Fees on the sell: SEC 20.60/M of $10,100 = $0.21 (rounded up);
  // TAF 100 × 0.000195 = $0.02; CAT 2 × 100 × 0.00003 = $0.006. Net 100 - 0.23 - 0.006 = 99.764 -> 99.76.
  const l=position('2026-06-01','long',100,101,BOOK/10)
  assert.equal(l.qty,100);assert.equal(l.net,99.76)
  // Short 100 at $100 -> $99: same fees on the opening sell.
  assert.equal(position('2026-06-01','short',100,99,10000).net,99.76)
  // Stress: buy at 100.03, sell at 100.9697; qty floor(10000/100.03) = 99.
  const s=position('2026-06-01','long',100,101,10000,{stress:1})
  assert.equal(s.qty,99);assert.ok(Math.abs(s.net-(99*(101*(1-3e-4)-100.03)-0.21-0.02-0.006))<0.02)
  // Old commission model: $1 minimum on each side.
  assert.equal(position('2026-06-01','long',100,101,10000,{cost:costModel(.005)}).net,97.76)
})

test('Yahoo bars: raw prices rebuilt from later splits; bad bars dropped', () => {
  const ts=d=>Date.parse(d+'T14:30:00Z')/1000
  const r={timestamp:[ts('2005-02-24'),ts('2005-02-25'),ts('2005-02-28')],
    indicators:{quote:[{open:[10,10,22],high:[11,9,23],low:[9,8,21],close:[10.5,8.5,22.5],volume:[200,300,400]}]}}
  const x=bars(r,{a:{date:ts('2005-02-28'),numerator:2,denominator:1},b:{date:ts('2014-06-09'),numerator:7,denominator:1}})
  assert.deepEqual(x.d,['2005-02-24','2005-02-28'])            // 02-25: open above high, dropped
  assert.deepEqual([x.o[0],x.c[0],x.v[0]],[140,147,200/14])   // ×2 ×7 before 2005-02-28
  assert.deepEqual([x.o[1],x.c[1],x.ac[1]],[154,157.5,22.5])   // ×7 only
})
