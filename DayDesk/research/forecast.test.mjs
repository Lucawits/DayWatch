import test from 'node:test'
import assert from 'node:assert/strict'
import {features} from './prediction-data.mjs'
import {rank,evaluate} from './predictors.mjs'
import {paper} from './forecast-test.mjs'

test('forecast ignores gap, entry and later bars',()=>{
  const bars=Array.from({length:20},()=>({c:2,o:2,h:2.1,l:1.9,v:15000}))
  const x=features(bars,12,[])
  assert.ok(x)
  for(let i=11;i<20;i++)bars[i]=undefined
  assert.deepEqual(features(bars,12,[]),x)
  bars[10]=undefined
  assert.equal(features(bars,12,[]),undefined)
})
test('missing returns never promote the next ranked stock',()=>{
  const rows=[{symbol:'A',ret:.08,up:null,change:null},{symbol:'B',ret:.05,up:1,change:.02},{symbol:'C',ret:.02,up:0,change:0}]
  const r=rank([{rows},{rows:rows.slice(1)}],'momentum',{})
  assert.equal(r[0].pick.symbol,'A')
  const s=evaluate(r)
  assert.equal(s.n,1)
  assert.equal(s.skipped,1)
  assert.equal(s.base,.5)
})
test('paper strategy blocks thin gains before checking the outcome',()=>{
  const t={ts:Date.parse('2026-12-09T16:00Z'),pick:{symbol:'A',p:2,volume:1e6,entry:2,exit:2.1},score:.51}
  const band={n:15,estimate:.001}
  const a=paper([t],band,'guarded')
  assert.equal(a.trades.length,0)
  assert.equal(a.blocked,1)
  assert.equal(a.cash,10000)
  const b=paper([t,{...t,ts:t.ts+1800000}],band,'all')
  assert.equal(b.trades.length,1)
  assert.ok(b.net<b.gross&&b.net>0)
})
