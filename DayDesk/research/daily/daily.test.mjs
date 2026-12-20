import test from 'node:test'
import assert from 'node:assert/strict'
import {rowsOf,triggers,trade,RULES,BENCH,stats,qualifies,holdoutPass} from './daily.mjs'
import {keep,openUtc} from './fetch.mjs'

const rule=id=>[...RULES,...BENCH].find(r=>r.id===id)

function series(n,{price=2,vol=1e6}={}){
  const s={d:[],o:[],c:[],v:[],ao:[],ac:[]}
  for(let i=0;i<n;i++){const d=new Date(Date.UTC(2017,0,2+i)).toISOString().slice(0,10);s.d.push(d);s.o.push(price);s.c.push(price);s.v.push(vol);s.ao.push(price);s.ac.push(price)}
  return s
}

test('universe rows use split-adjusted gaps and raw price and liquidity filters',()=>{
  const s=series(25)
  // 1:10 reverse split on day 22: raw jumps x10, adjusted does not
  for(let i=22;i<25;i++){s.o[i]=s.c[i]=20*(i===24?.25:1)}
  s.ao[23]=2.4;s.ac[23]=2.4
  const rows=rowsOf('X',s)
  assert.deepEqual(rows.map(r=>r[0]),[s.d[20],s.d[21],s.d[24]],'raw $20 opens are outside $0.50-$10')
  const last=rows.at(-1)
  assert.equal(+last[3].toFixed(4),round(2/2.4-1),'gap from adjusted closes')
  assert.equal(rows[0][3],0)
  // illiquid: $1M average dollar volume required
  assert.equal(rowsOf('Y',series(25,{vol:4e5})).length,0)
  // a long break leaves no gap
  const b=series(25);b.d[21]='2017-03-01';for(let i=22;i<25;i++)b.d[i]=`2017-03-0${i-20}`
  assert.equal(rowsOf('Z',b).find(r=>r[0]==='2017-03-01')[3],null)
})
const round=x=>+x.toFixed(4)

test('triggers take the five largest signals, deterministic random sample',()=>{
  const rows=Array.from({length:9},(_,i)=>[`S${i}`,2,i/10,null,null,2])
  assert.deepEqual(triggers(rule('gapfade-20'),rows,'2017-01-03').map(r=>r[0]),['S8','S7','S6','S5','S4'])
  assert.deepEqual(triggers(rule('dropbounce-10'),rows.map(r=>[r[0],2,-r[2],null,null,2]),'2017-01-03').map(r=>r[0]),['S8','S7','S6','S5','S4'])
  const a=triggers(rule('random-long'),rows,'2017-01-03'),b=triggers(rule('random-long'),rows,'2017-01-03')
  assert.deepEqual(a,b);assert.equal(a.length,5)
  assert.equal(RULES.length,38)
})

test('trade enters at the 09:30 bar close, never the open print, and honours stops',()=>{
  const bars=[[0,2,2.2,1.9,2,1e4],[1,2,2.1,1.9,2,1e4],[30,2,2.6,2,2.5,1e4],[389,1.6,1.6,1.6,1.6,1e4]]
  const t=trade(rule('gapfade-10'),bars,1.6,'2017-03-15')
  assert.equal(t.qty,500);assert.equal(t.entry,1.985);assert.equal(t.how,'close');assert.equal(t.exit,1.608)
  // 500*(1.985-1.608)=188.5 minus commission, SEC/TAF, borrow and locate
  assert.ok(t.net<188.5&&t.net>188.5-20,String(t.net))
  const s=trade(rule('gapfade-10-s'),bars,1.6,'2017-03-15')
  assert.equal(s.how,'stop');assert.equal(s.exit,2.5125,'stop at +25% = 2.50 plus slippage')
  const gapped=trade(rule('gapfade-10-s'),[[0,2,2,2,2,1],[5,3,3,3,3,1],[389,1.6,1.6,1.6,1.6,1]],1.6,'2017-03-15')
  assert.equal(gapped.exit,3.015,'a bar opening beyond the stop fills at its open')
  const l=trade(rule('gapgo-10-s'),[[0,2,2,2,2,1],[3,1.8,1.8,1.6,1.7,1],[389,3,3,3,3,1]],3,'2017-03-15')
  assert.equal(l.how,'stop');assert.equal(l.exit,1.6915)
  assert.equal(trade(rule('gapgo-10'),[[6,2,2,2,2,1]],3,'2017-03-15'),null,'no trade after 09:35')
  assert.ok(trade(rule('gapfade-10'),bars,1.6,'2017-03-15',{stress:2}).net<t.net)
  // Amendment 1: minute bars that contradict the daily bar are bad data, not trades
  assert.equal(trade(rule('gapgo-10'),[[0,.3,.32,.3,.315,1],[389,.3,.3,.3,.3,1]],26.36,'2017-01-11'),null,'AQB-style corrupt close')
  assert.equal(trade(rule('gapgo-10'),bars,1.6,'2017-03-15',{open:3}),null,'daily open far from the first minute bar')
  assert.ok(trade(rule('gapgo-10'),bars,1.6,'2017-03-15',{open:2.1}))
})

test('open time follows US daylight saving',()=>{
  assert.equal(new Date(openUtc('2017-03-10')).toISOString(),'2017-03-10T14:30:00.000Z')
  assert.equal(new Date(openUtc('2017-03-13')).toISOString(),'2017-03-13T13:30:00.000Z')
})

test('symbol filter keeps listed stocks and delisted ones, drops funds and warrants',()=>{
  assert.ok(keep({symbol:'ABC',exchange:'NASDAQ',status:'active',name:'ABC Inc. Common Stock'}))
  assert.ok(keep({symbol:'OLD',exchange:'OTC',status:'inactive',name:'Old Corp'}))
  assert.ok(!keep({symbol:'NEW',exchange:'OTC',status:'active',name:'Pink Corp'}))
  assert.ok(!keep({symbol:'ABCW',exchange:'NASDAQ',status:'active',name:'ABC Inc. Warrant'}))
  assert.ok(!keep({symbol:'SPY',exchange:'ARCA',status:'active',name:'SPDR S&P 500 ETF Trust'}))
})

test('selection and holdout criteria',()=>{
  const tr=(d,net)=>({d,net,how:'close'})
  const s=stats([tr('2016-02-01',10),tr('2016-02-02',-5),tr('2017-02-01',8)],{boot:200})
  assert.equal(s.net,13);assert.deepEqual(s.years,{2016:5,2017:8});assert.equal(s.ci95.length,2)
  const ok={n:200,net:100,perTrade:.5,years:{2016:1,2017:1,2018:1,2019:-1,2020:-1}}
  assert.ok(qualifies(ok,ok,{...ok,n:60},ok,{perTrade:0}).all)
  assert.ok(!qualifies(ok,ok,{...ok,n:60},ok,{perTrade:1}).all,'must beat random')
  assert.ok(!qualifies({...ok,years:{2016:1,2017:1}},ok,{...ok,n:60},ok,{perTrade:0}).all)
  const h={net:5,ci95:[1,9],years:{2023:1,2024:1,2025:-1,2026:1},withoutTop5:1,dd:.1}
  assert.ok(holdoutPass(h,{net:1}).all)
  assert.ok(!holdoutPass({...h,years:{2023:-3,2024:1,2025:1,2026:1}},{net:1}).all,'untouched years must be positive')
})
