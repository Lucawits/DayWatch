import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {poolFrom,flagged,confirm,liveNet,run,RULE} from './gap-paper.mjs'
import {openUtc} from '../daily/fetch.mjs'

const DATE='2027-01-05',openTs=openUtc(DATE)
const series=(price,vol,n=25)=>({d:Array.from({length:n},(_,i)=>`2026-12-${String(i+1).padStart(2,'0')}`),o:Array(n).fill(price),c:Array(n).fill(price),v:Array(n).fill(vol),ao:Array(n).fill(price),ac:Array(n).fill(price)})

test('the frozen rule is gapfade-40 with no stop',()=>{
  assert.equal(RULE.id,'gapfade-40');assert.equal(RULE.side,'short');assert.equal(RULE.x,.4);assert.equal(RULE.stop,null)
})

test('pool, IEX flag and Yahoo confirmation follow the backtest rule',()=>{
  const pool=poolFrom({A:series(2,1e6),THIN:series(2,1e5),HIGH:series(9,1e6),NEW:series(2,1e6,10)})
  assert.deepEqual(pool.map(p=>p.k),['A'],'liquid, 20+ bars, prior close <= $7.15')
  assert.deepEqual(flagged(pool,{A:{dailyBar:{o:2.5},latestTrade:{p:2.7}}}).map(f=>f.k),['A'])
  assert.equal(flagged(pool,{A:{dailyBar:{o:2.4},latestTrade:{p:2.5}}}).length,0)
  const p=pool[0]
  assert.deepEqual(confirm(p,[[openTs/1000,2.9,3,2.8,2.95,1]],openTs),{k:'A',prev:2,open:2.9,base:2.95,g:.45})
  assert.equal(confirm(p,[[openTs/1000,2.7,3,2.6,2.9,1]],openTs),null,'35% gap is below 40%')
  assert.equal(confirm(p,[[openTs/1000+60,2.9,3,2.8,2.95,1]],openTs),null,'needs the 09:30 bar')
})

test('daily requests never ask for the last 15 minutes',async()=>{
  const urls=[];const {dailySeries}=await import('./gap-paper.mjs')
  await dailySeries(['A'],'2026-11-01','2026-12-21T21:30:00Z',{getImpl:async u=>{urls.push(u);return {bars:{}}},now:Date.parse('2026-12-21T21:20:00Z')})
  assert.ok(urls.every(u=>u.includes('end=2026-12-21T21:00:00.000Z')),urls[0])
})

test('live net matches round-3 short costs',()=>{
  const n=liveNet(338,2.95,2.5,openTs+60e3,openTs+390*60e3)
  assert.ok(n<338*.45&&n>338*.45-15,String(n))
})

test('a mocked session shorts after 09:31 and covers market-on-close on the paper account',async()=>{
  const file=new URL(`../../.automation/gap-paper/${DATE}.ndjson`,import.meta.url);fs.rmSync(file,{force:true})
  const prior=new URL('../../.automation/gap-paper/2027-01-04.ndjson',import.meta.url),hadPrior=fs.existsSync(prior)
  if(!hadPrior)fs.writeFileSync(prior,JSON.stringify({type:'entry-filled',k:'OLD',qty:100,price:3})+'\n')
  const daily=k=>series(2,1e6).d.map(d=>({t:d+'T05:00:00Z',o:2,h:2,l:2,c:2,v:1e6}))
  const getImpl=async url=>{
    if(url.includes('/v2/assets'))return [{symbol:'GAPR',exchange:'NASDAQ',status:'active',tradable:true,name:'Gap Corp'},{symbol:'CALM',exchange:'NYSE',status:'active',tradable:true,name:'Calm Inc'},{symbol:'GAPRW',exchange:'NASDAQ',status:'active',tradable:true,name:'Gap Corp Warrant'}]
    if(url.includes('timeframe=1Day'))return {bars:{GAPR:daily(),CALM:daily()}}
    if(url.includes('/snapshots'))return {GAPR:{dailyBar:{o:2.9},latestTrade:{p:3}},CALM:{dailyBar:{o:2},latestTrade:{p:2.01}}}
    throw Error('unexpected '+url)
  }
  const orders=[]
  const api={positions:async()=>({ok:true,data:[{symbol:'OLD',qty:'-40'},{symbol:'FADE',qty:'-10'}]}),asset:async()=>({ok:true,data:{shortable:true,easy_to_borrow:true}}),
    submit:async o=>{orders.push(o);return {ok:true,data:{id:'id'+orders.length}}},
    order:async()=>({ok:true,data:{status:'filled',filled_qty:'338',filled_avg_price:'2.94',filled_at:new Date(openTs+70e3).toISOString()}})}
  try{
    const rows=await run({api,getImpl,yahoo:async k=>{assert.equal(k,'GAPR');return [[openTs/1000,2.9,3,2.8,2.95,1]]},now:()=>openTs+66e3,wait:async()=>{},date:DATE})
    assert.equal(rows.find(r=>r.type==='pool').size,2)
    assert.deepEqual(orders.shift(),{symbol:'OLD',qty:'40',side:'buy',client_order_id:`g40x-${DATE}-OLD`},'leftover from a partial MOC fill; FADE is not ours')
    assert.deepEqual(orders,[{symbol:'GAPR',qty:'338',side:'sell',client_order_id:`g40-${DATE}-GAPR`},
      {symbol:'GAPR',qty:'338',side:'buy',time_in_force:'cls',client_order_id:`g40c-${DATE}-GAPR`}])
    // restart after done places nothing
    await run({api,getImpl,now:()=>openTs+66e3,wait:async()=>{},date:DATE});assert.equal(orders.length,2,'nothing new after done')
  }finally{fs.rmSync(file,{force:true});if(!hadPrior)fs.rmSync(prior,{force:true})}
})
