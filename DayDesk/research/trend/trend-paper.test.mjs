import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {governing,targets,orders,cutoffOf,pnl,run,report,REQUIRED} from './trend-paper.mjs'
import {tradingDays} from '../../quant/src/calendar.mjs'

const sessions=tradingDays('2026-10-01','2027-02-28').map(s=>s.date)
const tmp=()=>pathToFileURL(fs.mkdtempSync(path.join(os.tmpdir(),'trend-'))+'/')

test('governing: month-end rebalance, mid-month catch-up, a missed month end, no session',()=>{
  assert.deepEqual(governing('2026-12-21',sessions),{action:'hold',decision:'2026-11-30',signalDate:'2026-11-27',next:'2026-12-31'})
  assert.deepEqual(governing('2026-12-31',sessions),{action:'rebalance',decision:'2026-12-31',signalDate:'2026-12-30',next:'2027-01-29'})
  assert.deepEqual(governing('2027-01-04',sessions),{action:'hold',decision:'2026-12-31',signalDate:'2026-12-30',next:'2027-01-29'},'a missed 12-31 is traded late')
  assert.equal(governing('2026-12-26',sessions).action,'none')
})
// ten month-ends Feb..Nov 2026 for one asset; others missing
const series=(prev,base=100)=>{const close=new Map();const me=['2026-02-27','2026-03-31','2026-04-30','2026-05-29','2026-06-30','2026-07-31','2026-08-31','2026-09-30','2026-10-30']
  for(const d of me)close.set(d,base);close.set('2026-11-27',prev);return {close,div:new Map(),splits:new Set()}}
test('targets: the close before month end against the mean of it and 9 month-ends; size $20k; null without data',()=>{
  const up=targets({VTI:series(111)},{decision:'2026-11-30',signalDate:'2026-11-27'})
  assert.deepEqual(up[0],{a:'VTI',prevClose:111,mean:101.1,hold:true,qty:Math.floor(20000/111)})
  assert.equal(up[1].hold,null,'EFA has no data: no signal')
  assert.equal(targets({VTI:series(100)},{decision:'2026-11-30',signalDate:'2026-11-27'})[0].hold,false,'equal to the mean is not above it')
  const short=series(111);short.close.delete('2026-02-27')
  assert.equal(targets({VTI:short},{decision:'2026-11-30',signalDate:'2026-11-27'})[0].hold,null,'fewer than 9 month-ends')
})
test('orders: target minus position, market-on-close, one client ID per day and symbol; no signal, no order',()=>{
  const tg=[{a:'VTI',hold:true,qty:55},{a:'EFA',hold:false,qty:0},{a:'IEF',hold:null,qty:0},{a:'VNQ',hold:true,qty:10}]
  assert.deepEqual(orders(tg,{VTI:50,EFA:30,IEF:40,VNQ:10},'2026-12-31'),[
    {symbol:'VTI',qty:'5',side:'buy',type:'market',time_in_force:'cls',client_order_id:'tr-2026-12-31-VTI'},
    {symbol:'EFA',qty:'30',side:'sell',type:'market',time_in_force:'cls',client_order_id:'tr-2026-12-31-EFA'}])
})
test('cutoff is 15 minutes before the close, early closes included',()=>{
  assert.equal(cutoffOf('2026-12-31','16:00'),Date.parse('2026-12-31T20:45:00Z'))
  assert.equal(cutoffOf('2026-12-24','13:00'),Date.parse('2026-12-24T17:45:00Z'))
})
test('paper P&L: fills, mark at the last close, dividends at 85%, IBKR fees',()=>{
  const S={VTI:{close:new Map([['2026-12-21',100],['2026-12-22',105]]),div:new Map([['2026-12-22',1]]),splits:new Set()}}
  const r=pnl([{symbol:'VTI',side:'buy',qty:10,price:100,date:'2026-12-21'}],S,'2026-12-22')
  assert.ok(r.net>58.49-1.01&&r.net<58.5-.99,'10 x 5 + 10 x 0.85 - $1 commission');assert.deepEqual(r.held,{VTI:10})
})

function fakeApi({positions=[]}={}){
  const sent=[]
  return {sent,api:{calendar:async()=>({ok:true,data:sessions.map(date=>({date,close:'16:00'}))}),positions:async()=>({ok:true,data:positions}),
    submit:async o=>{sent.push(o);return {ok:true,status:200,data:{id:'id-'+o.symbol}}}}}
}
const yahoo=async a=>a==='VNQ'?series(111):series(90)
test('run: catch-up orders once a day, never after the cutoff, nothing when holdings match',async()=>{
  const store=tmp(),{api,sent}=fakeApi(),at=t=>()=>Date.parse(t)
  await run({api,yahoo,sip:async()=>{throw Error('offline')},now:at('2026-12-21T15:00:00Z'),date:'2026-12-21',store})
  assert.deepEqual(sent.map(o=>[o.symbol,o.side,o.qty,o.time_in_force]),[['VNQ','buy',String(Math.floor(20000/111)),'cls']])
  await run({api,yahoo,sip:async()=>({}),now:at('2026-12-21T16:00:00Z'),date:'2026-12-21',store})
  assert.equal(sent.length,1,'a second start the same day sends nothing')
  const late=fakeApi()
  await run({api:late.api,yahoo,sip:async()=>({}),now:at('2026-12-22T20:46:00Z'),date:'2026-12-22',store})
  assert.equal(late.sent.length,0,'after 15:45 ET nothing is sent')
  const held=fakeApi({positions:[{symbol:'VNQ',qty:String(Math.floor(20000/111))},{symbol:'XYZ',qty:'5'}]})
  await run({api:held.api,yahoo:async()=>{throw Error('stored targets are used, not refetched')},now:at('2026-12-23T15:00:00Z'),date:'2026-12-23',store})
  assert.equal(held.sent.length,0)
  const j=fs.readFileSync(new URL('2026-12-23.ndjson',store),'utf8');assert.match(j,/holdings already match/)
})
test('report: in progress until the last required month end, then all four checks',()=>{
  const live=tmp(),w=(d,o)=>fs.writeFileSync(new URL(d+'.json',live),JSON.stringify({date:d,signalsMatch:true,positionsMatch:true,executed:true,pnl:{net:10},
    fills:[{qty:5,ordered:5,slipBp:1}],...o}))
  w('2026-12-21',{action:'hold'})
  assert.equal(report({live,today:'2026-12-22'}).decision,'IN PROGRESS')
  w(REQUIRED[0],{action:'rebalance'})
  assert.equal(report({live,today:'2027-01-05'}).decision,'IN PROGRESS')
  assert.equal(report({live,today:'2027-02-01'}).decision,'FAIL','the 2027-01-29 rebalance was missed')
  w(REQUIRED[1],{action:'rebalance',fills:[{qty:5,ordered:5,slipBp:-3}]})
  const r=report({live,today:'2027-02-01'});assert.equal(r.decision,'PASS (paper only)');assert.equal(r.medianSlipBp,1);assert.equal(r.worstSlipBp,3)
  w(REQUIRED[1],{action:'rebalance',fills:[{qty:5,ordered:5,slipBp:25}]})
  assert.equal(report({live,today:'2027-02-01'}).criteria.fills,false,'one fill 25 bp from the close')
})
test('another machine: an order already at Alpaca is not sent again; reconcile rebuilds a lost journal',async()=>{
  const {reconcile}=await import('./trend-paper.mjs')
  const orders={},{api,sent}=fakeApi()
  api.submit=async o=>{sent.push(o);orders[o.client_order_id]={id:'id-'+o.symbol,client_order_id:o.client_order_id,side:o.side,qty:o.qty,status:'new',filled_qty:'0'};return {ok:true,status:200,data:orders[o.client_order_id]}}
  api.orderByClientId=async cid=>orders[cid]?{ok:true,data:orders[cid]}:{ok:false,status:404,data:{}}
  const now=()=>Date.parse('2026-12-21T15:00:00Z')
  await run({api,yahoo,sip:async()=>({}),now,date:'2026-12-21',store:tmp()})
  await run({api,yahoo,sip:async()=>({}),now,date:'2026-12-21',store:tmp()})
  assert.equal(sent.length,1,'the second machine finds tr-2026-12-21-VNQ and sends nothing')
  // the close: filled; reconcile on a third machine with an empty journal
  const q=String(Math.floor(20000/111));Object.assign(orders['tr-2026-12-21-VNQ'],{status:'filled',filled_qty:q,filled_avg_price:'111.02'})
  api.positions=async()=>({ok:true,data:[{symbol:'VNQ',qty:q}]})
  const live=tmp(),out=await reconcile('2026-12-21',{api,yahoo,getImpl:async()=>({auctions:{VNQ:[{c:[{p:111,x:'P',c:['M']}]}]}}),store:tmp(),live})
  assert.equal(out.recovered,true);assert.equal(out.executed,true);assert.equal(out.positionsMatch,true)
  assert.deepEqual(out.fills.map(f=>[f.symbol,f.side,f.qty]),[['VNQ','buy',+q]])
  const none=await reconcile('2026-12-26',{api,yahoo,getImpl:async()=>({}),store:tmp(),live})
  assert.equal(none.action,'none','no session, no file');assert.ok(!fs.existsSync(new URL('2026-12-26.json',live)))
})
