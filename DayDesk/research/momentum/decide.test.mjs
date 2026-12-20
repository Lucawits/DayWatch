import test from 'node:test'
import assert from 'node:assert/strict'
import {arm,play,state} from './rules.mjs'
import {features,NAMES} from './features.mjs'
import {quarter,quarterStart,trainFor,cutoff,outcome,passes,dollarDrawdown,COMBOS,KEEP} from './decide.mjs'
import {fitLogistic,scoreLogistic} from '../../quant/src/ml/models.mjs'

const B=(o,h,l,c,v=100000)=>({o,h,l,c,v})
const head=[B(4.5,4.8,4.5,4.75),B(4.75,5.0,4.7,4.95),B(4.95,4.98,4.85,4.9),B(4.9,4.95,4.8,4.92)]   // armed at m=3
const ctx={prevClose:4,avgVol:1e6,news:true},one=()=>.01
const near=(a,b,e=1e-9)=>assert.ok(Math.abs(a-b)<e,`${a} vs ${b}`)

test('features at m=3 use bars 0..3 only',()=>{
  const ord=arm(head,3,ctx),spy=[B(400,401,399,400.5),B(400.5,401,400,400.8),null,B(400.8,402,400.7,401)]
  const x=features([...head,B(4.92,9,4.9,8)],3,ord,{pc:4,av:1e6,r1:.05,spy,iwm:null})
  assert.equal(x.length,NAMES.length)
  const f=Object.fromEntries(NAMES.map((n,j)=>[n,x[j]]))
  near(f.gapOpen,.125);near(f.upNow,.23);near(f.logRvol,Math.log(400000/(1e6*4/390)));assert.equal(f.minute,3)
  near(f.pbDepth,.04);near(f.riskPct,ord.risk/5.01);near(f.vwapDist,4.92/state(head,3).vwap-1);near(f.logPbVolRatio,0)
  assert.equal(f.newHighs,1);near(f.barRange,.15/4.92);near(f.prevRet,.05);near(f.spyRet,401/400-1);assert.equal(f.iwmRet,0)
  assert.deepEqual(x,features(head,3,ord,{pc:4,av:1e6,r1:.05,spy,iwm:null}),'a later bar changes nothing')
})

test('limit entry: buys inside the pullback at its low + ¼ of the range',()=>{
  const ord=arm(head,3,ctx,{entry:'limit'})
  assert.deepEqual([ord.kind,ord.limit,ord.stop,ord.target],['limit',4.85,4.79,4.97])
  assert.equal(play([...head,B(4.9,4.95,4.86,4.93)],3,ord,{slip:one}),null,'never traded below the limit')
  const r=play([...head,B(4.9,4.95,4.84,4.93),B(4.93,5.0,4.9,4.98)],3,ord,{slip:one})
  assert.deepEqual([r.fill,r.exit,r.how],[4.85,4.97,'target'],'passive fill at the limit, no slippage')
  assert.equal(play([...head,B(4.83,4.9,4.82,4.88)],3,ord,{slip:one}).fill,4.84,'marketable at the open: open + slippage')
  const amb=[...head,B(4.9,4.98,4.78,4.8)]
  assert.equal(play(amb,3,ord,{slip:one,prints:()=>[4.9,4.98,4.84,4.78]}).how,'stop-entry-bar','the high came before the fill')
  assert.equal(play(amb,3,ord,{slip:one,prints:()=>[4.9,4.84,4.98,4.78]}).how,'target-entry-bar')
  assert.equal(play(amb,3,ord,{slip:one}).how,'stop-entry-bar','no prints: worst case')
})

test('trail exit: 1.5R target, stop under the previous low once +1R is reached',()=>{
  const bars=[...head,B(4.92,5.1,4.9,5.08),B(5.08,5.25,5.0,5.2),B(5.2,5.3,5.15,5.28),B(5.25,5.3,5.1,5.2)]
  const ord=arm(bars,3,ctx,{rr:1.5});assert.equal(ord.target,5.34)
  const r=play(bars,3,ord,{slip:one,exit:'trail'})
  assert.deepEqual([r.fill,r.exit,r.how,r.exitBar],[5.02,5.13,'stop',7])
  const f=play(bars,3,arm(bars,3,ctx),{slip:one});assert.equal(f.how,'data-end','fixed exit still holding')
})

test('walk-forward: a quarter is scored by a model trained on earlier days only',()=>{
  assert.equal(quarter('2024-08-15'),'2024Q3');assert.equal(quarterStart('2025Q4'),'2025-10-01')
  const rows=['2024-03-29','2024-06-30','2024-07-01','2024-09-30'].map(d=>({d}))
  assert.deepEqual(trainFor(rows,'2024Q3').map(r=>r.d),['2024-03-29','2024-06-30'])
  assert.equal(cutoff([.1,.9,.5,.3,.7,.2,.8,.4,.6,0],.3),.7)
  assert.deepEqual(KEEP,[.5,.3,.15]);assert.equal(COMBOS[0].id,'stop-fixed');assert.equal(COMBOS.length*KEEP.length,12)
})

test('a frozen logistic model scores the same as the fitted one',()=>{
  const X=Array.from({length:200},(_,i)=>[Math.sin(i),i%7,(i*13)%11]),y=X.map(x=>x[0]+x[1]/7>.6?1:0)
  const m=fitLogistic(X,y,{l2:1,iters:200,lr:.3}),j=JSON.parse(JSON.stringify(m.toJSON()))
  for(const x of X.slice(0,20))near(scoreLogistic(j,x),m.predict(x),1e-12)
})

test('outcome: R after costs on the $25,000 book',()=>{
  const z=outcome({stop:4.79,risk:.22},{fill:5.02,exit:5.13,entryBar:4,exitBar:7},Date.parse('2026-12-21T14:30:00Z'))
  assert.equal(z.qty,996,'20% cap: 5,000 / 5.02');assert.ok(z.R>.49&&z.R<.5,String(z.R))
})

test('pass needs every criterion, including beating the current rules',()=>{
  const s=(net,lo,stress,years,dd)=>({base:{net,ci95:[lo,1],years,drawdownDollars:dd},stress:{net:stress}})
  const y5={2017:1,2018:1,2019:1,2020:1,2021:1,2022:-1,2023:-1}
  assert.equal(passes(s(5000,100,10,y5,3000),s(-100,0,0,{},0)).all,true)
  assert.equal(passes(s(5000,-100,10,y5,3000),s(-100,0,0,{},0)).ciAboveZero,false)
  assert.equal(passes(s(5000,100,10,{...y5,2021:-1},3000),s(-100,0,0,{},0)).years,false)
  assert.equal(passes(s(5000,100,10,y5,7000),s(-100,0,0,{},0)).drawdown,false)
  assert.equal(passes(s(5000,100,10,y5,3000),s(6000,0,0,{},0)).beatsBaseline,false)
  assert.equal(dollarDrawdown([{d:'a',net:100},{d:'b',net:-300},{d:'b',net:50},{d:'c',net:400}]),250)
})
