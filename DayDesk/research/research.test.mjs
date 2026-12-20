import test from 'node:test'
import assert from 'node:assert/strict'
import {priorAttention,decode} from './hourly.mjs'
import {select,trade,simulate} from './models.mjs'
import {bid,sentimentAt} from './daily.mjs'
import {CostModel} from '../quant/src/costs.mjs'

// Fixtures for implementation checks only. The report reads actual cached observations.
test('Reddit features omit the trade day and the previous day',()=>{
  const date='2025-05-01'
  const counts=new Map(Array.from({length:17},(_,i)=>[Date.parse(date)-i*86400000,i<2?500:2]))
  assert.deepEqual(priorAttention(counts,date),{mentions:2,ratio:1})
  assert.equal(priorAttention(new Map(),date),null)
})
test('StockTwits tags are delayed and insufficient observations do not signal',()=>{
  const counts={'2020-01-09 X':[0,1000],'2020-01-08 X':[5,0]}
  assert.equal(sentimentAt(counts,'X','2020-01-10'),1/3)
  assert.equal(sentimentAt(counts,'Y','2020-01-10'),null)
})
test('split adjustments preserve historic dollar volume',()=>{
  const rows=decode({splits:[{date:2,numerator:2,denominator:1}],bars:[[1,5,6,4,5,80],[2,5,6,4,5,80]]})
  assert.equal(rows.get(1000).c,10)
  assert.equal(rows.get(2000).c,5)
  assert.equal(rows.get(1000).v,40)
})
const spec={rule:'drift',minimum:4,count:1,slot:1}
const row={k:'X',entryTime:Date.parse('2025-05-01'),entry:{o:5,l:4.99},exit:{o:5.15},
  x:{price:5,liquidity:5e7,move:.05,volume:2}}
test('selection cannot replace an unfilled order with a hindsight winner',()=>{
  const missing={...row,entry:null}
  const runner={...row,x:{...row.x,move:.04},exit:{o:10}}
  const rows=[runner,missing]
  assert.equal(select(rows,spec)[0],missing)
  const r=simulate([{date:'2025-05-01',rows:[[],rows]}],spec)
  assert.equal(r.summary.trades,0)
  assert.equal(r.summary.missed,1)
})
test('hourly exits respect intervening gaps and flag missing bars',()=>{
  const costs=new CostModel()
  const gap={o:4.5,l:4.4}
  const p=trade({...row,path:[row.entry,gap],last:{o:6}},costs,{longer:true})
  assert.ok(p.stopped&&p.sale<4.5)
  assert.equal(trade({...row,path:[row.entry,undefined]},costs,{longer:true}).unresolved,'X')
})
test('opening orders cannot fill on a later low and stops precede ambiguous targets',()=>{
  const r={k:'X',x:{price:20,liq:5e7,range:.02},bar:{o:20,h:24,l:16,c:22}}
  assert.equal(bid(r,1,false,true),null)
  r.bar.o=19
  assert.ok(bid(r,1,false,true,.025).pnl<0)
})
