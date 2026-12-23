import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {plan,before,holdingSince,cutoffOf,run,report,SESSIONS} from './meanrev-paper.mjs'
import {ETFS,SLOT,rsi2} from './meanrev.mjs'

const tmp=()=>pathToFileURL(fs.mkdtempSync(path.join(os.tmpdir(),'swing-'))+'/')
// 220 rising sessions, then (dip) two 3-point drops, then +0.1 a day
function series(sym,dip=true,n=240){const d=[],o=[],c=[];let p=100
  for(let i=0;i<n;i++){d.push(new Date(Date.UTC(2026,0,5)+i*86400e3).toISOString().slice(0,10))
    if(dip&&(i===220||i===221))p-=3;else p+=.1;o.push(+(p-.05).toFixed(2));c.push(+p.toFixed(2))}
  return {d,o,c,div:new Map(),splits:new Set(),sym}}
const book=(dip='XLK')=>Object.fromEntries(ETFS.map(k=>[k,series(k,k===dip)]))

test('plan: an entry from the last close only, sized at $11,111 / that close, market-on-open',()=>{
  const S=book(),date=S.XLK.d[221]
  assert.equal(before(S.XLK,date).d.at(-1),S.XLK.d[220],'sessions before today only')
  const p=plan(S,{},date)
  assert.deepEqual(p.orders,[{symbol:'XLK',qty:String(Math.floor(SLOT/S.XLK.c[220])),side:'buy',type:'market',time_in_force:'day',client_order_id:`mr-${date}-XLK`}])
  assert.equal(p.rows.find(r=>r.k==='XLB').signal,null,'a rising ETF has RSI(2) of 100: no entry')
  const r=rsi2(S.XLK.c),m=r.findIndex((x,i)=>i>221&&x>=10)
  assert.equal(plan(S,{},S.XLK.d[m+1]).orders.length,0,'only the last close counts: RSI(2) back above 10, no entry')
})
test('plan: an exit that fired on any close since entry is still sent',()=>{
  const S=book(),k='XLK',r=rsi2(S[k].c),since=S[k].d[221],j=r.findIndex((x,i)=>i>=221&&x>70)
  assert.ok(j>221);S[k].c[j+1]=S[k].c[j]-2;S[k].o[j+1]=S[k].c[j]-2;assert.ok(rsi2(S[k].c)[j+1]<=70,'the last close no longer signals')
  assert.equal(plan(S,{XLK:90},S[k].d[j+2]).orders.length,0,'checked at the last close only, nothing')
  assert.deepEqual(plan(S,{XLK:90},S[k].d[j+2],{XLK:since}).orders.map(o=>[o.symbol,o.side,o.qty]),[['XLK','sell','90']])
})
test('holding periods come from the journals; the cutoff is 09:27 ET',()=>{
  const ok=(symbol,side)=>({symbol,side,ok:true})
  assert.deepEqual(holdingSince([{date:'2026-12-22',rows:[{type:'submitted',orders:[ok('XLK','buy'),ok('XLE','buy')]}]},
    {date:'2026-12-28',rows:[{type:'submitted',orders:[ok('XLK','sell'),{symbol:'XLB',side:'buy',ok:false}]}]}]),{XLE:'2026-12-22'})
  assert.equal(cutoffOf('2026-12-22'),Date.parse('2026-12-22T14:27:00Z'))
})
function fakeApi(positions=[]){const sent=[]
  return {sent,api:{calendar:async(a)=>({ok:true,data:a==='2026-12-26'?[]:[{date:a}]}),positions:async()=>({ok:true,data:positions}),
    submit:async o=>{sent.push(o);return {ok:true,status:200,data:{id:'id-'+o.symbol}}}}}}
test('run: sends before 09:27 ET once a day; nothing late or on a holiday',async()=>{
  const S=book(),date=S.XLK.d[221],yahoo=async k=>S[k],sip=async()=>({}),store=tmp(),{api,sent}=fakeApi()
  await run({api,yahoo,sip,now:()=>Date.parse(date+'T13:00:00Z'),date,store})
  assert.deepEqual(sent.map(o=>[o.symbol,o.side,o.time_in_force]),[['XLK','buy','day']])
  await run({api,yahoo,sip,now:()=>Date.parse(date+'T13:05:00Z'),date,store});assert.equal(sent.length,1,'a second start the same day sends nothing')
  const late=fakeApi();await run({api:late.api,yahoo,sip,now:()=>Date.parse(date+'T14:28:00Z'),date,store:tmp()});assert.equal(late.sent.length,0)
  const hol=fakeApi();await run({api:hol.api,yahoo,sip,now:()=>Date.parse('2026-12-26T13:00:00Z'),date:'2026-12-26',store:tmp()});assert.equal(hol.sent.length,0)
})
test('report: 20 sessions from the first run, extended until 2 fills; all four checks',()=>{
  const live=tmp(),w=(i,o={})=>{const d=new Date(Date.UTC(2027,0,4)+i*86400e3).toISOString().slice(0,10)
    fs.writeFileSync(new URL(d+'.json',live),JSON.stringify({date:d,ran:true,signalsMatch:true,positionsMatch:true,model:[],missed:[],fills:[],pnl:{net:0},...o}))}
  w(0,{model:[{}],fills:[{qty:5,slipBp:2}]});for(let i=1;i<SESSIONS;i++)w(i)
  assert.equal(report({live}).decision,'IN PROGRESS','one fill so far: the window extends')
  w(SESSIONS,{model:[{}],fills:[{qty:5,slipBp:-4}]})
  const r=report({live});assert.equal(r.decision,'PASS (paper only)');assert.equal(r.sessions,SESSIONS+1);assert.equal(r.worstSlipBp,4)
  fs.writeFileSync(new URL('2026-12-21.json',live),JSON.stringify({date:'2026-12-21',ran:false,signalsMatch:true,positionsMatch:true,model:[],missed:[],fills:[],pnl:{net:0}}))
  const r2=report({live});assert.equal(r2.sessions,SESSIONS+1,'the original-method day is reported apart');assert.deepEqual(r2.original.map(d=>d.date),['2026-12-21'])
  w(3,{missed:['XLK buy']});assert.equal(report({live}).decision,'FAIL')
})
test('another machine: an order already at Alpaca is not sent again; reconcile recovers it without the journal',async()=>{
  const {reconcile}=await import('./meanrev-paper.mjs')
  const S=book(),date=S.XLK.d[221],yahoo=async k=>S[k],sip=async()=>({}),orders={},{api,sent}=fakeApi()
  api.submit=async o=>{sent.push(o);orders[o.client_order_id]={id:'id-'+o.symbol,client_order_id:o.client_order_id,side:o.side,qty:o.qty,status:'new',filled_qty:'0'};return {ok:true,status:200,data:orders[o.client_order_id]}}
  api.orderByClientId=async cid=>orders[cid]?{ok:true,data:orders[cid]}:{ok:false,status:404,data:{}}
  const now=()=>Date.parse(date+'T13:00:00Z')
  await run({api,yahoo,sip,now,date,store:tmp()});await run({api,yahoo,sip,now,date,store:tmp()})
  assert.equal(sent.length,1,'the second machine finds the mr- order and sends nothing')
  const o=orders[`mr-${date}-XLK`];Object.assign(o,{status:'filled',filled_qty:o.qty,filled_avg_price:'90'})
  api.positions=async()=>({ok:true,data:[{symbol:'XLK',qty:o.qty}]})
  const out=await reconcile(date,{api,yahoo,getImpl:async()=>({}),store:tmp(),live:tmp()})
  assert.equal(out.ran,true);assert.equal(out.recovered,true);assert.deepEqual(out.missed,[])
  assert.deepEqual(out.fills.map(f=>[f.symbol,f.side,f.qty]),[['XLK','buy',+o.qty]])
  const hol=await reconcile('2026-12-26',{api,yahoo,getImpl:async()=>({}),store:tmp(),live:tmp()})
  assert.equal(hol.session,false,'no file on a market holiday')
})
test('a last close Yahoo has not published yet comes from the official auction; without it nothing is sent',async()=>{
  const S=book(),date=S.XLK.d[221],prev=S.XLK.d[220]
  const cut=Object.fromEntries(ETFS.map(k=>[k,{...S[k],d:S[k].d.slice(0,220),o:S[k].o.slice(0,220),c:S[k].c.slice(0,220)}]))
  const cal=async(a,b)=>({ok:true,data:a===b?[{date:a}]:[{date:S.XLK.d[219]},{date:prev}]})
  const au={auctions:Object.fromEntries(ETFS.map(k=>[k,[{d:prev,c:[{c:'6',p:S[k].c[220],s:10}]}]]))}
  const one=fakeApi(),st=tmp();one.api.calendar=cal
  await run({api:one.api,yahoo:async k=>cut[k],sip:async()=>({}),getImpl:async()=>au,now:()=>Date.parse(date+'T13:00:00Z'),date,store:st})
  assert.deepEqual(one.sent.map(o=>[o.symbol,o.side]),[['XLK','buy']],'the entry from the filled close')
  assert.match(fs.readFileSync(new URL(date+'.ndjson',st),'utf8'),/filledFromAuction/)
  const two=fakeApi(),s2=tmp();two.api.calendar=cal
  await run({api:two.api,yahoo:async k=>cut[k],sip:async()=>({}),getImpl:async()=>({auctions:{}}),now:()=>Date.parse(date+'T13:00:00Z'),date,store:s2})
  assert.equal(two.sent.length,0);assert.match(fs.readFileSync(new URL(date+'.ndjson',s2),'utf8'),/no close for .* yet/)
})
