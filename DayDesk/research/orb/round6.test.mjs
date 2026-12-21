import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {trade} from './orb.mjs'
import {GRID,CASES,fillFor,feesOf,spreadOf,pick,verdict,guardOnce,qualifies} from './round6.mjs'

const OR=[[0,10,10.2,9.9,10.1],[1,10.1,10.3,10,10.2],[2,10.2,10.5,10.1,10.4],[3,10.4,10.45,10.3,10.4],[4,10.4,10.45,10.35,10.4]]
const UP=[...OR,[5,10.4,10.48,10.4,10.45],[6,10.45,10.7,10.44,10.6],[20,10.6,10.9,10.6,10.8]]
const STOPPED=[...OR,[6,10.45,10.6,10.45,10.55],[7,10.5,10.5,10.2,10.25]]

test('defaults are the original model; a zero-cost fill is the gross',()=>{
  assert.deepEqual(trade(UP,2,11,390,'2024-03-05',{stopMult:.1}),trade(UP,2,11,390,'2024-03-05'))
  const g=trade(UP,2,11,390,'2024-03-05',{fill:fillFor({h:.02},CASES.gross,'ibkr')}),s0=trade(UP,2,11,390,'2024-03-05',{stress:0})
  assert.equal(g.entry,10.5);assert.equal(g.net,s0.net);assert.equal(g.net,+(g.qty*(11-10.5)).toFixed(2))
})
test('base: entry and stop pay the half-spread plus 1 bp; the close is the auction print',()=>{
  const q={h:.02},t=trade(UP,2,11,390,'2024-03-05',{fill:fillFor(q,CASES.base,'alpaca')})
  assert.equal(t.entry,+(10.5+(.02+10.5*1e-4)).toFixed(4));assert.equal(t.exit,11)
  const s=trade(STOPPED,2,11,390,'2024-03-05',{fill:fillFor(q,CASES.base,'alpaca')}),stop=10.5+(.02+10.5*1e-4)-.2
  assert.equal(s.how,'stop');assert.equal(s.exit,+(stop-(.02+stop*1e-4)).toFixed(4))
  const x=trade(UP,2,11,390,'2024-03-05',{fill:fillFor(q,CASES.stress,'alpaca')})
  assert.equal(x.entry,+(10.5+(.04+10.5*3e-4)).toFixed(4));assert.equal(x.exit,+(11-11*2e-4).toFixed(4))
})
test('commission: IBKR fixed $0.005/share, $1 minimum, 1% cap; Alpaca none; SEC/TAF on sells; CAT on all',()=>{
  const ts=Date.parse('2024-03-05T15:00:00Z'),ib=feesOf('ibkr'),al=feesOf('alpaca')
  assert.ok(Math.abs(ib('buy',1000,50,ts)-(5+.03))<1e-9)
  assert.ok(Math.abs(ib('buy',100,50,ts)-(1+.003))<1e-9,'minimum $1')
  assert.ok(Math.abs(ib('buy',1000,.5,ts)-(5+.03))<1e-9,'1% of $500 is $5')
  assert.ok(Math.abs(al('buy',1000,50,ts)-.03)<1e-9)
  assert.ok(al('sell',1000,50,ts)>al('buy',1000,50,ts),'regulatory fees on sells')
})
test('stop width: 25% of ATR, sizing min(1% risk, 20% of book)',()=>{
  const t=trade(STOPPED,2,11,390,'2024-03-05',{stopMult:.25,fill:fillFor({h:0},CASES.gross,'ibkr')})
  assert.equal(t.qty,Math.floor(Math.min(1000/.5,20000/10.5)));assert.equal(t.how,'close','a 0.50 stop survives the dip to 10.20')
})
test('spread at 09:35 uses only quotes strictly before the cutoff and skips crossed ones',()=>{
  const cut=Date.parse('2024-03-01T14:35:00Z')
  const qs=[{t:'2024-03-01T14:34:57.123456789Z',bp:10,ap:10.02},{t:'2024-03-01T14:34:58Z',bp:10,ap:10.04},{t:'2024-03-01T14:34:59.9Z',bp:10.05,ap:10.01},
    {t:'2024-03-01T14:34:59.999999999Z',bp:10,ap:10.06},{t:'2024-03-01T14:35:00Z',bp:10,ap:11},{t:'2024-03-01T14:35:00.5Z',bp:10,ap:12}]
  const s=spreadOf(qs,cut);assert.equal(s.n,3);assert.equal(s.h,.02);assert.ok(Math.abs(s.hbp-.04/20.04*1e4)<1e-3)
  assert.equal(spreadOf([{t:'2024-03-01T14:35:01Z',bp:10,ap:10.02}],cut),null)
})
test('grid of 12; selection needs >= 1,000 trades and stress > 0 at IBKR costs',()=>{
  assert.equal(GRID.length,12);assert.equal(new Set(GRID.map(g=>g.id)).size,12)
  const r=(n,base,stress)=>({ibkr:{base:{n,net:base},stress:{net:stress}},alpaca:{base:{n,net:base*9},stress:{net:9}}})
  assert.equal(pick({a:r(2000,500,-1),b:r(999,900,5),c:r(1500,300,1),d:r(1200,400,2)}),'d')
  assert.equal(pick({a:r(2000,500,-1)}),null);assert.ok(!qualifies(r(999,9,9).ibkr))
})
test('test verdict: net, CI, stress, 5 of 7 years, drawdown; the test runs once',()=>{
  const years={2016:1,2017:1,2018:1,2019:1,2020:-1,2021:1,2022:-1}
  assert.equal(verdict({base:{net:5,ci95:[1,9],years,dd:.1},stress:{net:1}}).all,true)
  assert.equal(verdict({base:{net:5,ci95:[-1,9],years,dd:.1},stress:{net:1}}).all,false)
  assert.equal(verdict({base:{net:5,ci95:[1,9],years:{...years,2019:-1},dd:.1},stress:{net:1}}).all,false)
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'r6-')),f=pathToFileURL(path.join(dir,'t.json'))
  guardOnce(f);fs.writeFileSync(f,'{}');assert.throws(()=>guardOnce(f),/runs once/)
})
