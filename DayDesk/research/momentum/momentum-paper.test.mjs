import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {poolFrom,watchList,barsFrom,pick,entryOrder,exitOco,tradeNet,run,modelDay} from './momentum-paper.mjs'
import {paper} from '../paper/short-paper.mjs'
import {openUtc} from '../daily/fetch.mjs'
import {Day} from './rules.mjs'

const DATE='2027-01-05',openTs=openUtc(DATE)
// Same gapper as momentum.test.mjs: prior close $4, high $5.00, two-bar pullback to $4.80, then a break.
const FIX=[[4.5,4.8,4.5,4.75],[4.75,5.0,4.7,4.95],[4.95,4.98,4.85,4.9],[4.9,4.95,4.8,4.92],[4.92,5.1,4.9,5.08],[5.08,5.2,5.0,5.15],[5.15,5.4,5.1,5.35]]
const yahooRows=FIX.map(([o,h,l,c],i)=>[openTs/1000+i*60,o,h,l,c,100000])
const days=n=>Array.from({length:n},(_,i)=>new Date(Date.parse('2026-11-20')+i*86400e3).toISOString().slice(0,10))
const series=(c,v,n=25)=>({d:days(n),o:Array(n).fill(c),c:Array(n).fill(c),v:Array(n).fill(v),ao:Array(n).fill(c),ac:Array(n).fill(c)})

test('pool: prior close in today\'s shares, 20-day volume split-adjusted, price cap',()=>{
  const split=series(4,1e6);split.ac=split.ac.map((x,i)=>i<20?x*2:x);split.v=split.v.map((x,i)=>i<20?x/2:x)   // 1:2 reverse split on day 20
  const p=poolFrom({A:series(4,1e6),B:series(19,1e6),C:series(4,1e6,10),S:split})
  assert.deepEqual(p.map(x=>x.k),['A','S'],'B above $18.18, C too short')
  assert.equal(p[0].av,1e6);assert.equal(p[1].av,Math.round((15*.25e6+5*1e6)/20))
})

test('watch list: ≥ 8% up on IEX, near the price band, biggest first, capped',()=>{
  const pool=[{k:'A',prev:4,av:1},{k:'B',prev:4,av:1},{k:'C',prev:4,av:1},{k:'D',prev:20,av:1}]
  const w=watchList(pool,{A:{latestTrade:{p:4.4}},B:{latestTrade:{p:5}},C:{minuteBar:{c:4.2}},D:{latestTrade:{p:25}}},2)
  assert.deepEqual(w.map(x=>x.k),['B','A'])
})

test('Yahoo rows become completed bars only, nulls dropped',()=>{
  const rows=[...yahooRows,[openTs/1000+7*60,null,null,null,null,null]]
  const b=barsFrom(rows,openTs,3);assert.equal(b.length,4);assert.deepEqual(b[3],{o:4.9,h:4.95,l:4.8,c:4.92,v:100000})
})

test('pick: the armed setup with the biggest gain, skipping traded stocks and missing bars',()=>{
  const b=barsFrom(yahooRows,openTs,3),day=new Day(25000)
  const watch=[{k:'A',prev:4,av:1e6},{k:'B',prev:4.2,av:1e6},{k:'C',prev:3.5,av:1e6}]
  const bars=k=>k==='C'?b.slice(0,3):b
  const got=pick(watch,bars,()=>true,3,day);assert.equal(got.k,'A');assert.deepEqual([got.ord.trigger,got.ord.stop,got.ord.target],[5.01,4.79,5.45])
  day.record('A',10);assert.equal(pick(watch,bars,()=>true,3,day).k,'B')
  assert.equal(pick(watch,bars,()=>false,3,day),null,'no headline, no trade')
})

test('order bodies: day stop-limit entry, OCO exit (Alpaca docs: type limit, order_class oco)',()=>{
  const ord={trigger:5.01,limit:5.04,stop:4.79,target:5.45}
  assert.deepEqual(entryOrder(DATE,'A',3,ord,992),{symbol:'A',qty:'992',side:'buy',type:'stop_limit',time_in_force:'day',stop_price:'5.01',limit_price:'5.04',client_order_id:`mom-${DATE}-A-3`})
  assert.deepEqual(exitOco(DATE,'A',992,ord),{symbol:'A',qty:'992',side:'sell',type:'limit',time_in_force:'day',order_class:'oco',
    take_profit:{limit_price:'5.45'},stop_loss:{stop_price:'4.79'},client_order_id:`momx-${DATE}-A`})
})

test('trade net: proceeds minus cost minus sell-side fees',()=>{
  const n=tradeNet(1000,5,[{qty:600,price:5.5},{qty:400,price:5.2}],openTs,openTs+600e3)
  assert.ok(n<380&&n>379,String(n))
})

test('the runner refuses any non-paper trading host',()=>{
  assert.throws(()=>paper(fetch,'https://api.alpaca.markets'),/non-paper/)
})

function fakeWorld({rejectStop=false}={}){
  let t=openTs-60e3
  const orders=[],calls=[]
  const getImpl=async url=>{
    if(url.includes('/v2/assets'))return [{symbol:'MOMO',exchange:'NASDAQ',status:'active',tradable:true,name:'Momo Inc'},{symbol:'MOMOW',exchange:'NASDAQ',status:'active',tradable:true,name:'Momo Warrants'}]
    if(url.includes('timeframe=1Day'))return {bars:{MOMO:days(25).map(d=>({t:d+'T05:00:00Z',o:4,h:4,l:4,c:4,v:1e6}))}}
    if(url.includes('/snapshots'))return {MOMO:{latestTrade:{p:4.9}}}
    if(url.includes('/news'))return {news:[{created_at:new Date(openTs-3600e3).toISOString(),symbols:['MOMO']}]}
    throw Error('unexpected '+url)
  }
  const st={entry:null,tp:null}
  const api={
    positions:async()=>({ok:true,data:[{symbol:'OLD',qty:'50'}]}),
    submit:async o=>{orders.push(o)
      if(o.type==='stop_limit'&&rejectStop)return {ok:false,status:422,data:{message:'stop price must be greater than current price'}}
      if(o.order_class==='oco'){st.tp=t;return {ok:true,data:{id:'tp1',legs:[{id:'sl1',stop_price:'4.79'}]}}}
      if(o.side==='buy'){st.entry=t;return {ok:true,data:{id:'e1'}}}
      return {ok:true,data:{id:'x'+orders.length}}},
    order:async id=>{calls.push(['order',id])
      if(id==='e1')return {ok:true,data:{status:'filled',filled_qty:'992',filled_avg_price:'5.02',filled_at:new Date(st.entry+5e3).toISOString()}}
      if(id==='tp1')return {ok:true,data:t>=openTs+8*60e3?{status:'filled',filled_qty:'992',filled_avg_price:'5.45',filled_at:new Date(openTs+8*60e3).toISOString()}:{status:'new',filled_qty:'0'}}
      return {ok:true,data:{status:t>=openTs+8*60e3?'canceled':'new',filled_qty:'0'}}},
    cancel:async id=>{calls.push(['cancel',id]);return {ok:true,status:204}},
    replace:async(id,body)=>{calls.push(['replace',id,body]);return {ok:true,data:{id:'sl2'}}}
  }
  return {orders,calls,getImpl,api,yahoo:async()=>yahooRows,now:()=>t,wait:async ms=>{t+=ms}}
}

test('a mocked morning: stop-limit entry, OCO exit, stop to breakeven at +1R, target, then no repeat',async()=>{
  const file=new URL(`../../.automation/momentum-paper/${DATE}.ndjson`,import.meta.url);fs.rmSync(file,{force:true})
  const prior=new URL('../../.automation/momentum-paper/2027-01-04.ndjson',import.meta.url),hadPrior=fs.existsSync(prior)
  fs.mkdirSync(new URL('.',prior),{recursive:true})
  if(!hadPrior)fs.writeFileSync(prior,JSON.stringify({type:'entry-filled',k:'OLD',qty:50,price:3})+'\n')
  const w=fakeWorld()
  try{
    const rows=await run({...w,date:DATE})
    assert.equal(rows.find(r=>r.type==='pool').size,1,'warrant dropped')
    assert.deepEqual(w.orders.shift(),{symbol:'OLD',qty:'50',side:'sell',client_order_id:`momlo-${DATE}-OLD`},'leftover from an earlier session')
    assert.deepEqual(w.orders,[
      {symbol:'MOMO',qty:'992',side:'buy',type:'stop_limit',time_in_force:'day',stop_price:'5.01',limit_price:'5.04',client_order_id:`mom-${DATE}-MOMO-3`},
      {symbol:'MOMO',qty:'992',side:'sell',type:'limit',time_in_force:'day',order_class:'oco',take_profit:{limit_price:'5.45'},stop_loss:{stop_price:'4.79'},client_order_id:`momx-${DATE}-MOMO`}])
    assert.deepEqual(w.calls.find(c=>c[0]==='replace'),['replace','sl1',{stop_price:'5.02'}],'bar 6 reached 5.01 + 0.22')
    const exit=rows.find(r=>r.type==='exit');assert.equal(exit.how,'target');assert.ok(exit.net>420&&exit.net<427,String(exit.net))
    assert.equal(rows.at(-1).type,'done');assert.equal(rows.at(-1).trades,1)
    const again=await run({...fakeWorld(),date:DATE});assert.equal(again.length,rows.length,'nothing new after done')
  }finally{fs.rmSync(file,{force:true});if(!hadPrior)fs.rmSync(prior,{force:true})}
})

test('stop already passed: falls back to a marketable limit at the same cap',async()=>{
  const file=new URL(`../../.automation/momentum-paper/${DATE}.ndjson`,import.meta.url);fs.rmSync(file,{force:true})
  const w=fakeWorld({rejectStop:true})
  try{
    const rows=await run({...w,date:DATE})
    const buys=w.orders.filter(o=>o.side==='buy');assert.equal(buys.length,2)
    assert.deepEqual(buys[1],{symbol:'MOMO',qty:'992',side:'buy',type:'limit',time_in_force:'day',limit_price:'5.04',client_order_id:`moml-${DATE}-MOMO-3`})
    assert.ok(rows.some(r=>r.type==='stop-passed'))
  }finally{fs.rmSync(file,{force:true})}
})

test('reconcile model: the replay rules on SIP bars for the journal pool',async()=>{
  const getImpl=async url=>{
    if(url.includes('timeframe=1Day'))return {bars:{MOMO:[{t:DATE+'T05:00:00Z',o:4.5,h:5.4,l:4.5,c:5.35,v:2e6}],FLAT:[{t:DATE+'T05:00:00Z',o:4,h:4.1,l:3.9,c:4,v:2e6}]}}
    if(url.includes('timeframe=1Min')){assert.ok(!url.includes('FLAT'),'not a candidate')
      const rows=[...FIX,[5.35,5.5,5.3,5.45]].map(([o,h,l,c],i)=>({t:new Date(openTs+i*60e3).toISOString(),o,h,l,c,v:100000}))
      return {bars:{MOMO:rows}}}
    if(url.includes('/news'))return {news:[{created_at:new Date(openTs-3600e3).toISOString(),symbols:['MOMO']}]}
    throw Error('unexpected '+url)
  }
  const m=await modelDay(DATE,[{k:'MOMO',prev:4,av:1e6},{k:'FLAT',prev:4,av:1e6}],{getImpl})
  assert.equal(m.candidates,1);assert.equal(m.trades.length,1)
  assert.equal(m.trades[0].k,'MOMO');assert.equal(m.trades[0].m,3);assert.equal(m.trades[0].how,'target')
})
