// Live paper test of the round 9 trend rule (PAPER.md). Alpaca paper only: paper() refuses any other host.
//   node research/trend/trend-paper.mjs check             read-only: today's decision, targets and orders
//   node research/trend/trend-paper.mjs run               submit today's market-on-close orders, if any
//   node research/trend/trend-paper.mjs reconcile [DATE]  after 16:20 ET: fills vs the official close, signals vs replay
//   node research/trend/trend-paper.mjs report
// Keys: DAYWATCH_DATA_KEY / DAYWATCH_DATA_SECRET in the environment; never written anywhere.
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {ASSETS,SLOT,WITHHOLD,seriesOf,monthEnds,earlySignal} from './trend.mjs'
import {fees,auctionPrices} from '../overnight/overnight.mjs'
import {paper} from '../paper/short-paper.mjs'
import {get} from '../daily/fetch.mjs'
import {easternTime} from '../../quant/feed.mjs'

// the journal is committed with the results, so a run on one machine can be reconciled on another
const LIVE=new URL('results/live/',import.meta.url),STORE=new URL('journal/',LIVE)
export const REQUIRED=['2026-12-31','2027-01-29'],PREFIX='tr-'
// Alpaca paper does not fill market-on-close orders (2026-12-21: both expired unfilled; PAPER.md amendment), so on
// paper the bot sends plain market orders from 8 to 2 minutes before the close. Days before AMENDED ran the original
// method and are reported apart.
export const WINDOW_MIN=[8,2],AMENDED='2026-12-22'
const money=x=>Math.round(x*100)/100
const ET=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}),etDate=(t=Date.now())=>ET.format(new Date(t))
const addDays=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400e3).toISOString().slice(0,10)

// ---- pure pieces (tested) ---------------------------------------------------------------------------
// sessions: sorted session dates. Which month-end decision governs `date`, and is today a rebalance?
export function governing(date,sessions){
  const i=sessions.indexOf(date);if(i<0)return {action:'none',reason:'not a session'}
  const lastOf=m=>sessions.filter(d=>d.slice(0,7)===m).at(-1)
  const end=lastOf(date.slice(0,7))
  if(date===end)return {action:'rebalance',decision:date,signalDate:sessions[i-1],next:lastOf(addDays(date.slice(0,7)+'-01',40).slice(0,7))}
  const decision=sessions.filter(d=>d<date.slice(0,7)+'-01').at(-1)
  return {action:'hold',decision,signalDate:sessions[sessions.indexOf(decision)-1],next:end}
}
// S: {SYM: seriesOf(yahoo)}. Targets of the decision at month end `decision`, read from the close of `signalDate`.
export function targets(S,{decision,signalDate}){
  const start=decision.slice(0,7)+'-01'
  return ASSETS.map(a=>{
    const c=S[a]?.close,prev=c?.get(signalDate)
    const me=c?monthEnds([...c.keys()].filter(d=>d<start).sort()).slice(-9):[]
    const hold=me.length===9?earlySignal(c,[...me,decision],9,prev):null
    const mean=hold==null?null:+((prev+me.reduce((s,d)=>s+c.get(d),0))/10).toFixed(4)
    return {a,prevClose:prev??null,mean,hold,qty:hold?Math.floor(SLOT/prev):0}
  })
}
// orders that move the current positions ({SYM: qty}) to the targets; a null signal leaves the asset alone
export function orders(tg,positions,date){
  return tg.filter(t=>t.hold!=null).map(t=>({symbol:t.a,dq:t.qty-(positions[t.a]??0)})).filter(o=>o.dq)
    .map(o=>({symbol:o.symbol,qty:String(Math.abs(o.dq)),side:o.dq>0?'buy':'sell',type:'market',time_in_force:'day',client_order_id:`${PREFIX}${date}-${o.symbol}`}))
}
// the send window: from 8 to 2 minutes before the session's close, early closes included
export const windowOf=(date,close)=>({from:easternTime(date,close)-WINDOW_MIN[0]*60e3,to:easternTime(date,close)-WINDOW_MIN[1]*60e3})
// today's auction prices; the free data plan refuses the last 15 minutes of SIP data
export const auctionsUrl=(symbols,date,now=Date.now())=>`https://data.alpaca.markets/v2/stocks/auctions?symbols=${symbols.join(',')}&start=${date}&end=${new Date(Math.min(easternTime(date,'20:00'),now-20*60e3)).toISOString()}&feed=sip`
// paper P&L from all fills, marked at `closes` (SYM -> Map date->close), with dividends at 85% and IBKR fees
export function pnl(fills,S,asOf,assets=ASSETS){
  let net=0;const held={}
  for(const a of assets){const f=fills.filter(x=>x.symbol===a).sort((x,y)=>x.date<y.date?-1:1);if(!f.length)continue
    let q=0
    for(const x of f){const s=x.side==='buy'?1:-1;net-=s*x.qty*x.price;net-=fees(x.side,x.qty,x.price,Date.parse(x.date+'T21:00:00Z'))}
    for(const [d,amt] of S[a]?.div??[])if(d<=asOf){const hq=f.filter(x=>x.date<d).reduce((s,x)=>s+(x.side==='buy'?x.qty:-x.qty),0);net+=hq*amt*WITHHOLD}
    q=f.reduce((s,x)=>s+(x.side==='buy'?x.qty:-x.qty),0)
    const days=[...(S[a]?.close.keys()??[])].filter(d=>d<=asOf).sort(),last=S[a]?.close.get(days.at(-1))
    if(q&&last)net+=q*last;held[a]=q}
  return {net:money(net),held}
}

// ---- data ----------------------------------------------------------------------------------------------
export async function yahooDaily(sym,fetchImpl=fetch){
  const r=await fetchImpl(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=2y&interval=1d&events=div,splits&includeAdjustedClose=false`,{headers:{'user-agent':'Mozilla/5.0'},signal:AbortSignal.timeout(20000)})
  if(!r.ok)throw Error(`Yahoo ${sym} ${r.status}`)
  const y=(await r.json()).chart?.result?.[0];if(y?.meta?.symbol!==sym)throw Error(`Yahoo ${sym} bad payload`)
  return seriesOf(y)
}
// Alpaca SIP daily closes (split-adjusted), the cross-check; the free plan cannot read the last 15 minutes
async function sipDaily(date,getImpl=get){
  const out={},end=new Date(Math.min(Date.parse(date+'T04:00:00Z'),Date.now()-20*60e3)).toISOString()
  let token=''
  do{const j=await getImpl(`https://data.alpaca.markets/v2/stocks/bars?symbols=${ASSETS.join(',')}&timeframe=1Day&start=${addDays(date,-500)}&end=${end}&adjustment=split&feed=sip&limit=10000${token?'&page_token='+token:''}`)
    for(const [k,v] of Object.entries(j.bars??{}))for(const b of v)((out[k]??={close:new Map(),div:new Map(),splits:new Set()}).close).set(etDate(Date.parse(b.t)),b.c)
    token=j.next_page_token}while(token)
  return out
}
async function sessionsAround(api,date){
  const r=await api.calendar(addDays(date,-70),addDays(date,70));if(!r.ok)throw Error('Alpaca calendar '+r.status)
  return r.data.map(x=>({date:x.date,close:x.close}))
}
const posMap=list=>Object.fromEntries((list??[]).filter(p=>ASSETS.includes(p.symbol)).map(p=>[p.symbol,+p.qty]))

function journal(date,store=STORE){
  const file=new URL(date+'.ndjson',store)
  const rows=fs.existsSync(file)?fs.readFileSync(file,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)):[]
  return {rows,add:r=>{fs.mkdirSync(store,{recursive:true});const row={at:new Date().toISOString(),...r};rows.push(row);fs.appendFileSync(file,JSON.stringify(row)+'\n');console.log(JSON.stringify(row))}}
}
const decisionsFile=store=>new URL('decisions.json',store)
const readDecisions=store=>fs.existsSync(decisionsFile(store))?JSON.parse(fs.readFileSync(decisionsFile(store),'utf8')):{}

// The decision that governs today, with its targets (stored ones first) and the orders it needs.
export async function decide({api=paper(),yahoo=yahooDaily,sip=sipDaily,getImpl=get,date=etDate(),store=STORE}={}){
  const cal=await sessionsAround(api,date),gov=governing(date,cal.map(x=>x.date))
  if(gov.action==='none')return {date,gov}
  const stored=readDecisions(store)[gov.decision]
  let tg=stored?.targets,cross=stored?.cross,filled,missing=[]
  if(!tg){const S={};for(const a of ASSETS)S[a]=await yahoo(a)
    // the signal needs the close of signalDate; a close Yahoo lacks comes from the official auction, or nothing is sent
    const gap=ASSETS.filter(a=>!(S[a].close.get(gov.signalDate)>0))
    if(gap.length){const oc=await officialCloses(gap,gov.signalDate,getImpl);filled=Object.keys(oc)
      for(const a of filled)S[a].close.set(gov.signalDate,oc[a]);missing=gap.filter(a=>!oc[a])}
    if(missing.length)return {date,gov,missing,filled}
    tg=targets(S,gov)
    try{const x=targets(await sip(date),gov);cross=ASSETS.filter((a,i)=>x[i].hold!==tg[i].hold).map(a=>({a,sip:x.find(t=>t.a===a).hold,yahoo:tg.find(t=>t.a===a).hold}))}
    catch(e){cross={error:e.message}}}
  const pos=await api.positions();if(!pos.ok)throw Error('Alpaca positions '+pos.status)
  const positions=posMap(pos.data)
  return {date,gov,targets:tg,cross,filled,stored:!!stored,positions,orders:orders(tg,positions,date),window:windowOf(date,cal.find(x=>x.date===date).close)}
}

// wait: started before the send window (Penny), sleep until it opens instead of skipping
export async function run({api=paper(),yahoo=yahooDaily,sip=sipDaily,getImpl=get,now=()=>Date.now(),date=etDate(now()),store=STORE,wait=false,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
  const J=journal(date,store)
  if(J.rows.some(r=>r.type==='submitted'))return J.add({type:'skip',reason:'orders already sent today'})
  let d=await decide({api,yahoo,sip,getImpl,date,store})
  if(wait&&d.window&&now()<d.window.from){await sleep(d.window.from-now());d=await decide({api,yahoo,sip,getImpl,date,store})}
  if(d.gov.action==='none')return J.add({type:'skip',reason:d.gov.reason})
  if(d.missing?.length)return J.add({type:'skip',reason:`no close for ${d.gov.signalDate} yet (${d.missing.join(', ')}); nothing sent`})
  if(!d.stored){const all=readDecisions(store);all[d.gov.decision]={signalDate:d.gov.signalDate,firstUsed:date,targets:d.targets,cross:d.cross}
    fs.mkdirSync(store,{recursive:true});fs.writeFileSync(decisionsFile(store),JSON.stringify(all,null,1))}
  J.add({type:'decision',action:d.gov.action,decision:d.gov.decision,signalDate:d.gov.signalDate,next:d.gov.next,targets:d.targets,cross:d.cross,positions:d.positions,...(d.filled?.length?{filledFromAuction:d.filled}:{})})
  if(!d.orders.length)return J.add({type:'done',reason:'holdings already match the targets'})
  if(now()<d.window.from)return J.add({type:'skip',reason:'before the send window (8 to 2 minutes before the close)'})
  if(now()>=d.window.to)return J.add({type:'skip',reason:'after the send window (8 to 2 minutes before the close)'})
  const sent=[]
  for(const o of d.orders){const ex=await existing(api,o.client_order_id)
    if(ex){sent.push({...o,ok:true,status:ex.status,id:ex.id,existing:true});continue}
    const r=await api.submit(o)
    sent.push({...o,ok:r.ok,status:r.status,id:r.data?.id??null,detail:r.ok?undefined:r.data?.message??r.data})}
  J.add({type:'submitted',orders:sent})
  return J.add({type:'done',sent:sent.filter(o=>o.ok).length,rejected:sent.filter(o=>!o.ok).length})
}

// an order this bot already sent under this client ID (from any machine), or null
export async function existing(api,cid){
  if(!api.orderByClientId)return null
  const r=await api.orderByClientId(cid);return r.ok&&r.data?.client_order_id===cid?{id:r.data.id,status:r.data.status}:null
}
// orders sent for `date` under this bot's client IDs, read back from Alpaca when the journal lacks them
export async function recoverOrders(api,date,symbols,prefix){const out=[]
  for(const k of symbols){const cid=`${prefix}${date}-${k}`,r=await api.orderByClientId(cid)
    if(r.ok&&r.data?.client_order_id===cid)out.push({symbol:k,qty:String(r.data.qty),side:r.data.side,client_order_id:cid,ok:true,id:r.data.id,recovered:true})}
  return out}

// Official closing prices for `date` from Alpaca's auctions. They fill a close Yahoo has not published yet: on
// 2026-12-23 at 08:14 ET Yahoo still showed 2026-12-22 with a null close.
export async function officialCloses(symbols,date,getImpl=get){
  let au;try{au=await getImpl(auctionsUrl(symbols,date))}catch{return {}}
  return Object.fromEntries(symbols.map(k=>[k,auctionPrices(au.auctions?.[k]?.find(a=>a.d===date)??{}).c]).filter(([,c])=>c>0))
}

// ---- reconcile after the close -------------------------------------------------------------------------
export async function reconcile(date,{api=paper(),yahoo=yahooDaily,getImpl=get,store=STORE,live=LIVE,today=etDate()}={}){
  // positions are read live, so a past day that was already reconciled is never redone
  if(date<today&&fs.existsSync(new URL(date+'.json',live)))throw Error(date+' is already reconciled; positions are live, so it is not redone')
  const J=journal(date,store)
  const S={};for(const a of ASSETS)S[a]=await yahoo(a)
  let dec=J.rows.findLast(r=>r.type==='decision')
  if(!dec){// no run journaled here: rebuild the governing decision; its targets are the stored ones or the replay
    const cal=await sessionsAround(api,date),gov=governing(date,cal.map(x=>x.date))
    if(gov.action==='none')return {date,action:'none',reason:gov.reason}
    const st=readDecisions(store)[gov.decision]
    dec={action:gov.action,decision:gov.decision,signalDate:gov.signalDate,targets:st?.targets??targets(S,gov),cross:st?.cross??null,recovered:true}}
  const sub=J.rows.find(r=>r.type==='submitted')?.orders??await recoverOrders(api,date,ASSETS,PREFIX)
  const replay=targets(S,{decision:dec.decision,signalDate:dec.signalDate})
  const signalsMatch=replay.every(t=>t.hold===dec.targets.find(x=>x.a===t.a).hold)
  const au=await getImpl(auctionsUrl(ASSETS,date))
  const fills=[]
  for(const o of sub){const r=await api.orderByClientId(o.client_order_id),q=r.ok?+r.data.filled_qty:0
    const official=auctionPrices(au.auctions?.[o.symbol]?.find(a=>a.d===date)??{}).c,px=q?+r.data.filled_avg_price:null
    fills.push({symbol:o.symbol,side:o.side,ordered:+o.qty,qty:q,price:px,status:r.data?.status??r.status,official,
      slipBp:px&&official?+((o.side==='buy'?1:-1)*(px-official)/official*1e4).toFixed(2):null})}
  const pos=posMap((await api.positions()).data)
  const positionsMatch=dec.targets.every(t=>t.hold==null||(pos[t.a]??0)===t.qty)
  const executed=sub.length>0||J.rows.some(r=>r.type==='done'&&r.reason==='holdings already match the targets')||(!!dec.recovered&&positionsMatch)
  const out={date,action:dec.action,executed,recovered:!!dec.recovered||sub.some(o=>o.recovered),decision:dec.decision,signalDate:dec.signalDate,signalsMatch,replay:replay.map(t=>({a:t.a,hold:t.hold,prevClose:t.prevClose,mean:t.mean})),
    cross:dec.cross,fills,positions:pos,positionsMatch}
  // paper P&L since the first fill, at IBKR fees, marked at today's Yahoo close (reported, not a criterion)
  const all=[...fs.existsSync(live)?fs.readdirSync(live).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)&&f.slice(0,10)<date).map(f=>JSON.parse(fs.readFileSync(new URL(f,live),'utf8'))):[],out]
  out.pnl=pnl(all.flatMap(r=>r.fills.filter(f=>f.qty>0).map(f=>({...f,date:r.date}))),S,date)
  fs.mkdirSync(live,{recursive:true});fs.writeFileSync(new URL(date+'.json',live),JSON.stringify(out,null,1)+'\n')
  return out
}

export function report({live=LIVE,today=etDate(),from=AMENDED}={}){
  const every=fs.existsSync(live)?fs.readdirSync(live).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().map(f=>JSON.parse(fs.readFileSync(new URL(f,live),'utf8'))):[]
  const days=every.filter(d=>d.date>=from)
  const fills=days.flatMap(d=>d.fills).filter(f=>f.qty>0&&f.slipBp!=null),abs=fills.map(f=>Math.abs(f.slipBp)).sort((a,b)=>a-b)
  const ran=new Set(days.filter(d=>d.action==='rebalance'&&d.executed).map(d=>d.date))
  const due=REQUIRED.filter(d=>d<today||ran.has(d))
  const m={executions:days.length,fills:fills.length,medianSlipBp:abs.length?abs[abs.length>>1]:null,worstSlipBp:abs.at(-1)??null,
    pnl:every.at(-1)?.pnl?.net??0,lastDate:every.at(-1)?.date??null,
    unfilled:days.flatMap(d=>d.fills).filter(f=>f.qty<f.ordered).length}
  const go={noMissed:due.every(d=>ran.has(d)),signalsMatch:days.every(d=>d.signalsMatch),positionsMatch:days.every(d=>d.positionsMatch),
    fills:m.medianSlipBp!=null&&m.medianSlipBp<=5&&m.worstSlipBp<=20}
  const complete=days.length>0&&REQUIRED.every(d=>ran.has(d)||d<today)
  // the original method (market-on-close, before `from`): reported, never dropped
  const original=every.filter(d=>d.date<from).map(d=>({date:d.date,action:d.action,positionsMatch:d.positionsMatch,signalsMatch:d.signalsMatch,
    fills:d.fills.map(f=>`${f.side} ${f.symbol} ${f.qty}/${f.ordered} ${f.status}`)}))
  return {...m,from,required:REQUIRED,decision:!complete?'IN PROGRESS':Object.values(go).every(Boolean)?'PASS (paper only)':'FAIL',criteria:go,original}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [cmd,arg]=process.argv.slice(2)
  const go=async()=>{
    if(cmd==='check')console.log(JSON.stringify(await decide(),null,1))
    else if(cmd==='run')await run({wait:arg==='--wait'})
    else if(cmd==='reconcile')console.log(JSON.stringify(await reconcile(arg??etDate()),null,1))
    else if(cmd==='report')console.log(JSON.stringify(report(),null,1))
    else console.log('Use: check | run | reconcile [DATE] | report')
  }
  go().catch(e=>{console.error(e);process.exit(1)})
}
