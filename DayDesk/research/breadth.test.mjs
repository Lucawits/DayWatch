import test from 'node:test'
import assert from 'node:assert/strict'
import {foldOf} from './penny-panel.mjs'
import {rankings,portfolio} from './breadth.mjs'
import {execute} from './forest.mjs'
import {features} from './prediction-data.mjs'

const ts=Date.parse('2026-12-01T15:30Z')
const row={symbol:'X',scores:{a:1},p:2,volume:1e6,entry:2,exit:2.1,liquid:1,change:.05,up:1}
test('hyphenated share classes stay in the same fold',()=>{
  assert.equal(foldOf('TEST-A'),foldOf('TEST-B'))
})
test('broad price screen includes sub-dime stocks but still requires history',()=>{
  const bars=Array.from({length:12},()=>({o:.08,h:.09,l:.07,c:.08,v:20}))
  assert.equal(features(bars,12,[]),undefined)
  assert.equal(features(bars,12,[],{broad:true}).p,.08)
  bars[8]=undefined
  assert.equal(features(bars,12,[],{broad:true}),undefined)
})
test('forecast winner with missing exit is not swapped out for a known winner',()=>{
  const missing={...row,symbol:'Z',scores:{a:2},up:null,exit:null,change:null}
  const windows=[{ts,rows:[row,missing,{...row,symbol:'W',up:0,change:-.01}]}]
  const [t]=rankings(windows,'a',true)
  assert.equal(t.pick,missing)
  assert.equal(t.base,.5)
  assert.equal(t.coverage,2)
  assert.equal(portfolio([t]).stats.halted,'Missing exit Z')
})
test('delayed exit price can cause a loss and blocks overlapping entries',()=>{
  const delayed={...row,exit:null,resume:1.7,delay:9}
  assert.ok(execute(delayed,ts).pnl<0)
  const a={ts,date:'2026-12-01',rows:[delayed],pick:delayed,score:1}
  const b={...a,ts:ts+3600000}
  const r=portfolio([a,b])
  assert.equal(r.stats.n,1)
  assert.equal(r.stats.delayed,1)
  assert.equal(r.stats.randomNet,r.stats.net)
})
test('failed limit orders count as zero in random comparison',()=>{
  const noFill={...row,entry:3}
  const r=portfolio([{ts,date:'2026-12-01',rows:[row,noFill],pick:row,score:1}])
  assert.ok(Math.abs(r.stats.randomNet-r.stats.net/2)<.011)
  assert.ok(r.stats.gross>r.stats.net)
})
