import test from 'node:test'
import assert from 'node:assert/strict'
import {fill,replay} from './shorts.mjs'
import {decode} from './hourly.mjs'
const x={price:3,liquidity:5e7}
const spec={minimum:.1,slot:1}
const entry={o:3,h:3.05,l:2.99,v:1e5}
const row={k:'TEST',x,entry,path:[entry],last:{o:2.80},entryTime:Date.parse('2026-05-01')}

test('falling prices profit the short after charging short costs',()=>{
  const t=fill(row,spec,5,'short')
  assert.ok(t.pnl>0&&t.pnl<t.gross)
  assert.ok(t.loan>0&&t.charges>0)
  assert.ok(fill(row,spec,5,'short',true).pnl<t.pnl)
  assert.ok(fill(row,spec,5,'long').pnl<0)
})
test('short stops cover at the adverse gap and exclude later reversals',()=>{
  const t=fill({...row,path:[entry,{o:3.5,h:3.7,l:3.4,v:45e3}]},spec,5,'short')
  assert.ok(t.exit>3.5&&t.stopped&&t.pnl<0)
})
test('short-only price restriction leaves long status unchanged',()=>{
  const restricted={...row,restricted:true}
  assert.equal(fill(restricted,spec,5,'short').skip,'restricted')
  assert.ok(fill(restricted,spec,5,'long').qty>0)
})
test('zero-volume stop defers and missing exit cannot become a win',()=>{
  const gap={o:3.2,h:3.3,l:3.1,v:0}
  assert.equal(fill({...row,last:null},spec,5,'short').unresolved,'TEST')
  const t=fill({...row,path:[entry,gap],last:null,dayClose:3.6},spec,5,'short')
  assert.ok(t.closingFallback&&t.indicativeStop&&t.exit>3.6)
})
test('raw intraday volume survives price split reconstruction',()=>{
  const tape={splits:[{date:2,numerator:1,denominator:10}],bars:[[1,30,31,29,30,400]]}
  const b=decode(tape,{rawVolume:true}).get(1000)
  assert.equal(b.v,400)
  assert.equal(b.o,3)
})
test('stopping the portfolio leaves later signals untraded',()=>{
  const y={...row,path:[entry,{o:6,h:7,l:6,v:1e4}]}
  const r=replay([{date:'2025-06-02',picks:[y]},{date:'2025-06-03',picks:[row]}],spec,5,'short')
  assert.equal(r.summary.reason,'Drawdown')
  assert.equal(r.summary.trades,1)
})
