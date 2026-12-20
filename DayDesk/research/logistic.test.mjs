import test from 'node:test'
import assert from 'node:assert/strict'
import {exits,eligible,fill,step} from './logistic-fill.mjs'
import {fitPayoff} from './logistic-refit.mjs'
import {ranked,replay} from './logistic-timing.mjs'
const ts=Date.parse('2026-12-10T15:30:00Z')
const bar=[3,3.01,2.99,100000]
const sample={p:3,volume:800000,k:'T',ts,remaining:30,quotes:Array(13).fill(bar),scores:{original:.51}}

test('missed buy limits cannot become cheap fills',()=>{
  const r={...sample,quotes:[[3.06,3.07,3.03,100000],...sample.quotes.slice(1)]}
  assert.equal(fill(r,'tight',exits[1]),null)
  assert.ok(fill(r,'wide',exits[1]).buy>=3.06)
})
test('delayed decision uses a completed confirmation bar, then waits',()=>{
  const r={...sample,quotes:[[3,3.02,2.99,1e5],null,...sample.quotes.slice(2)]}
  assert.ok(eligible(r,'confirm',exits[0],false))
  assert.equal(fill(r,'confirm',exits[0]).at,ts+2*step)
  assert.ok(!eligible(sample,'confirm',exits[0],false))
})
test('bracket stop takes priority and respects an adverse gap',()=>{
  const r={...sample,quotes:[bar,[2.7,3.2,2.6,50000]]}
  const t=fill(r,'wide',exits[3])
  assert.equal(t.why,'Stop')
  assert.ok(t.sell<2.7)
})
test('stop cannot use the high of its own bar before it closes',()=>{
  const r={...sample,quotes:[[3,3.3,2.99,1e5],[3.24,3.25,3.20,1e5]]}
  const t=fill(r,'tight',exits[4])
  assert.ok(t.pnl>0)
  assert.equal(t.end,ts+2*step)
})
test('unavailable scheduled prices delay the exit, with no invented trade',()=>{
  const r={...sample,quotes:[bar,bar,null,null,[2.6,2.8,2.4,10000]]}
  const t=fill(r,'tight',exits[0])
  assert.equal(t.end,ts+4*step)
  assert.equal(t.why,'Delayed exit')
  assert.ok(t.sell<2.6)
  assert.ok(fill({...r,quotes:[bar,bar,null]},'tight',exits[0]).unresolved)
})
test('a weighted logistic intercept recognizes a few large losses',()=>{
  const a=fitPayoff([.001,.001,.001,-.04].map(y=>({x:[1],y})))
  assert.ok(a.profit.w[0]>0)
  assert.ok(a.magnitude.w[0]<0)
})
test('later prices do not select the winner or reopen occupied slots',()=>{
  const spec={entry:'tight',index:2,model:'original',cut:-1}
  const rows=[sample,...['X','Y'].map(k=>({...sample,k,scores:{original:.4}}))]
  const ranks=ranked([0,6].map(n=>({date:'2026-12-10',ts:ts+n*step,rows})),spec)
  assert.equal(ranks[0].pick.k,'T')
  assert.equal(replay(ranks,spec).stats.n,1)
})
