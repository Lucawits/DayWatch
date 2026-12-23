// Live paper test of the round 10 swing rule (PAPER.md). Alpaca paper only: paper() refuses any other host.
//   node research/meanrev/meanrev-paper.mjs check             read-only: signals at the last close, orders for the next open
//   node research/meanrev/meanrev-paper.mjs run               submit market-on-open orders, before 09:28 ET
//   node research/meanrev/meanrev-paper.mjs reconcile [DATE]  after 16:20 ET: fills vs the official opening print
//   node research/meanrev/meanrev-paper.mjs report
// Keys: DAYWATCH_DATA_KEY / DAYWATCH_DATA_SECRET in the environment; never written anywhere.
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {ETFS,GRID,SLOT,seriesOf,rsi2,sma,signalAt} from './meanrev.mjs'
import {auctionPrices} from '../overnight/overnight.mjs'
import {pnl as markPnl,existing,recoverOrders,auctionsUrl,officialCloses,AMENDED} from '../trend/trend-paper.mjs'
import {paper} from '../paper/short-paper.mjs'
import {get} from '../daily/fetch.mjs'
import {easternTime} from '../../quant/feed.mjs'

// the journal is committed with the results, so a run on one machine can be reconciled on another
const LIVE=new URL('results/live/',import.meta.url),STORE=new URL('journal/',LIVE)
export const CAND=GRID.find(g=>g.id==='r10-rsi70'),PREFIX='mr-',SESSIONS=20,MIN_FILLS=2,MAX_SESSIONS=60
const money=x=>Math.round(x*100)/100
const ET=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}),etDate=(t=Date.now())=>ET.format(new Date(t))
const addDays=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400e3).toISOString().slice(0,10)

// ---- pure pieces (tested) ---------------------------------------------------------------------------
// Alpaca paper does not fill auction orders reliably (PAPER.md amendment of 2026-12-21), so on paper the bot sends
// day market orders before the open; Alpaca queues them and fills them once the market opens. Sent by 09:27 ET.
export const cutoffOf=date=>easternTime(date,'09:27')
// sessions before `date` only
export const before=(s,date)=>{const n=s.d.findIndex(d=>d>=date),k=n<0?s.d.length:n;return {...s,d:s.d.slice(0,k),o:s.o.slice(0,k),c:s.c.slice(0,k)}}
// Today's orders. positions: {SYM: qty}; since: {SYM: first session held} (an exit that fired on any close since
// then and was not acted on is still due). Entries use the last close only.
export function plan(S,positions,date,since={}){
  const rows=[],orders=[]
  for(const k of ETFS){const s=before(S[k],date),i=s.d.length-1,r=rsi2(s.c),held=(positions[k]??0)>0
    let sig=null
    if(held){for(let j=Math.max(0,s.d.indexOf(since[k]??s.d[i]));j<=i;j++)if(j>=0&&signalAt(s,r,j,CAND,true)==='sell'){sig='sell';break}}
    else sig=signalAt(s,r,i,CAND,false)
    rows.push({k,asOf:s.d[i],close:s.c[i],rsi:r[i]==null?null:+r[i].toFixed(2),sma200:sma(s.c,i,200)==null?null:+sma(s.c,i,200).toFixed(4),held,signal:sig})
    if(sig)orders.push({symbol:k,qty:String(sig==='sell'?positions[k]:Math.floor(SLOT/s.c[i])),side:sig,type:'market',time_in_force:'day',client_order_id:`${PREFIX}${date}-${k}`})}
  return {rows,orders:orders.filter(o=>+o.qty>0)}
}
// first session of each current holding, from the journals' buy orders (no later sell)
export function holdingSince(journals){const out={}
  for(const {date,rows} of journals.sort((a,b)=>a.date<b.date?-1:1))for(const r of rows)if(r.type==='submitted')for(const o of r.orders)if(o.ok){if(o.side==='buy')out[o.symbol]=date;else delete out[o.symbol]}
  return out}
const same=(a,b)=>a.length===b.length&&a.every(x=>b.some(y=>y.symbol===x.symbol&&y.side===x.side))

// ---- data ----------------------------------------------------------------------------------------------
export async function yahooDaily(k,fetchImpl=fetch){
  const r=await fetchImpl(`https://query1.finance.yahoo.com/v8/finance/chart/${k}?range=2y&interval=1d&events=div,splits&includeAdjustedClose=false`,{headers:{'user-agent':'Mozilla/5.0'},signal:AbortSignal.timeout(20000)})
  if(!r.ok)throw Error(`Yahoo ${k} ${r.status}`)
  const y=(await r.json()).chart?.result?.[0];if(y?.meta?.symbol!==k)throw Error(`Yahoo ${k} bad payload`)
  return {...seriesOf(y),sym:k}
}
async function sipDaily(date,getImpl=get){
  const out={},end=new Date(Math.min(Date.parse(date+'T04:00:00Z'),Date.now()-20*60e3)).toISOString();let token=''
  do{const j=await getImpl(`https://data.alpaca.markets/v2/stocks/bars?symbols=${ETFS.join(',')}&timeframe=1Day&start=${addDays(date,-500)}&end=${end}&adjustment=split&feed=sip&limit=10000${token?'&page_token='+token:''}`)
    for(const [k,v] of Object.entries(j.bars??{}))for(const b of v){const s=out[k]??={d:[],o:[],c:[],div:new Map(),splits:new Set(),sym:k};s.d.push(etDate(Date.parse(b.t)));s.o.push(b.o);s.c.push(b.c)}
    token=j.next_page_token}while(token)
  return out
}
const posMap=list=>Object.fromEntries((list??[]).filter(p=>ETFS.includes(p.symbol)).map(p=>[p.symbol,+p.qty]))
function journal(date,store=STORE){
  const file=new URL(date+'.ndjson',store)
  const rows=fs.existsSync(file)?fs.readFileSync(file,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)):[]
  return {rows,add:r=>{fs.mkdirSync(store,{recursive:true});const row={at:new Date().toISOString(),...r};rows.push(row);fs.appendFileSync(file,JSON.stringify(row)+'\n');console.log(JSON.stringify(row))}}
}
const journals=(store,upTo)=>fs.existsSync(store)?fs.readdirSync(store).filter(f=>/^\d{4}-\d\d-\d\d\.ndjson$/.test(f)&&f.slice(0,10)<upTo).map(f=>({date:f.slice(0,10),rows:journal(f.slice(0,10),store).rows})):[]

// for Penny: holding periods and what this morning's run did
export function status(date=etDate(),store=STORE){const js=journals(store,addDays(date,1)),today=js.find(j=>j.date===date)?.rows??[]
  return {since:holdingSince(js),checked:today.some(r=>r.type==='plan'),skip:today.findLast(r=>r.type==='skip')?.reason??null,
    sent:today.find(r=>r.type==='submitted')?.orders?.map(o=>({symbol:o.symbol,side:o.side,qty:+o.qty,ok:o.ok}))??[]}}

export async function decide({api=paper(),yahoo=yahooDaily,sip=sipDaily,getImpl=get,date=etDate(),store=STORE}={}){
  const cal=await api.calendar(date,date);if(!cal.ok)throw Error('Alpaca calendar '+cal.status)
  if(!cal.data.some(x=>x.date===date))return {date,session:false}
  const S={};for(const k of ETFS)S[k]=await yahoo(k)
  // signals need the last session's close; one Yahoo has not published yet comes from the official auction, or nothing is sent
  const pc=await api.calendar(addDays(date,-10),addDays(date,-1)),prev=pc.ok?pc.data.map(x=>x.date).filter(d=>d<date).at(-1):null
  let filled=[],missing=[]
  if(prev){const gap=ETFS.filter(k=>!S[k].d.includes(prev)&&S[k].d.at(-1)<prev)
    if(gap.length){const oc=await officialCloses(gap,prev,getImpl);filled=Object.keys(oc)
      for(const k of filled)S[k]={...S[k],d:[...S[k].d,prev],o:[...S[k].o,null],c:[...S[k].c,oc[k]]}
      missing=gap.filter(k=>!oc[k])}}
  if(missing.length)return {date,session:true,prev,missing,filled}
  const pos=await api.positions();if(!pos.ok)throw Error('Alpaca positions '+pos.status)
  const positions=posMap(pos.data),since=holdingSince(journals(store,date)),p=plan(S,positions,date,since)
  let cross
  try{const x=plan(await sip(date),positions,date,since);cross=ETFS.filter(k=>x.rows.find(r=>r.k===k)?.signal!==p.rows.find(r=>r.k===k).signal).map(k=>({k,sip:x.rows.find(r=>r.k===k)?.signal??null,yahoo:p.rows.find(r=>r.k===k).signal}))}
  catch(e){cross={error:e.message}}
  return {date,session:true,prev,positions,since,...p,cross,filled,cutoff:cutoffOf(date)}
}

export async function run({api=paper(),yahoo=yahooDaily,sip=sipDaily,getImpl=get,now=()=>Date.now(),date=etDate(now()),store=STORE}={}){
  const J=journal(date,store)
  if(J.rows.some(r=>r.type==='submitted'))return J.add({type:'skip',reason:'orders already sent today'})
  if(now()>=cutoffOf(date))return J.add({type:'skip',reason:'after 09:27 ET: the orders must be in before the open'})
  const d=await decide({api,yahoo,sip,getImpl,date,store})
  if(!d.session)return J.add({type:'skip',reason:'not a session'})
  if(d.missing?.length)return J.add({type:'skip',reason:`no close for ${d.prev} yet (${d.missing.join(', ')}); nothing sent`})
  J.add({type:'plan',rows:d.rows,orders:d.orders,positions:d.positions,since:d.since,cross:d.cross,...(d.filled.length?{filledFromAuction:d.filled}:{})})
  if(!d.orders.length)return J.add({type:'done',reason:'no signal at the last close'})
  if(now()>=d.cutoff)return J.add({type:'skip',reason:'after 09:27 ET: the orders must be in before the open'})
  const sent=[]
  for(const o of d.orders){const ex=await existing(api,o.client_order_id)
    if(ex){sent.push({...o,ok:true,status:ex.status,id:ex.id,existing:true});continue}
    const r=await api.submit(o);sent.push({...o,ok:r.ok,status:r.status,id:r.data?.id??null,detail:r.ok?undefined:r.data?.message??r.data})}
  J.add({type:'submitted',orders:sent})
  return J.add({type:'done',sent:sent.filter(o=>o.ok).length,rejected:sent.filter(o=>!o.ok).length})
}

// ---- reconcile after the close: one file per session, with or without a run ----------------------------
export async function reconcile(date,{api=paper(),yahoo=yahooDaily,getImpl=get,store=STORE,live=LIVE,today=etDate()}={}){
  // positions are read live, so a past day that was already reconciled is never redone
  if(date<today&&fs.existsSync(new URL(date+'.json',live)))throw Error(date+' is already reconciled; positions are live, so it is not redone')
  const cal=await api.calendar(date,date);if(!cal.ok)throw Error('Alpaca calendar '+cal.status)
  if(!cal.data.some(x=>x.date===date))return {date,session:false}
  const J=journal(date,store),pl=J.rows.findLast(r=>r.type==='plan')
  const sub=J.rows.find(r=>r.type==='submitted')?.orders??(pl&&!pl.orders.length?[]:await recoverOrders(api,date,ETFS,PREFIX))
  const prev=fs.existsSync(live)?fs.readdirSync(live).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)&&f.slice(0,10)<date).sort().map(f=>JSON.parse(fs.readFileSync(new URL(f,live),'utf8'))):[]
  const positionsBefore=pl?.positions??prev.at(-1)?.positionsAfter??{}
  const S={};for(const k of ETFS)S[k]=await yahoo(k)
  const model=plan(S,positionsBefore,date,pl?.since??holdingSince(journals(store,date)))
  const au=await getImpl(auctionsUrl(ETFS,date))
  const fills=[]
  for(const o of sub.filter(o=>o.ok)){const r=await api.orderByClientId(o.client_order_id),q=r.ok?+r.data.filled_qty:0
    const official=auctionPrices(au.auctions?.[o.symbol]?.find(a=>a.d===date)??{}).o,px=q?+r.data.filled_avg_price:null
    fills.push({symbol:o.symbol,side:o.side,ordered:+o.qty,qty:q,price:px,status:r.data?.status??r.status,official,
      slipBp:px&&official?+((o.side==='buy'?1:-1)*(px-official)/official*1e4).toFixed(2):null})}
  const positionsAfter=posMap((await api.positions()).data)
  const expected={...positionsBefore};for(const o of model.orders)expected[o.symbol]=o.side==='buy'?+o.qty:0
  const sentModel=sub.filter(o=>o.ok)
  const out={date,ran:!!pl||sub.length>0,recovered:sub.some(o=>o.recovered),signalsMatch:!pl||same(model.orders,pl.orders),model:model.orders.map(o=>({symbol:o.symbol,side:o.side,qty:+o.qty})),
    missed:model.orders.filter(o=>!sentModel.some(x=>x.symbol===o.symbol&&x.side===o.side)).map(o=>o.symbol+' '+o.side),
    fills,positionsBefore,positionsAfter,
    positionsMatch:ETFS.every(k=>(positionsAfter[k]??0)===(sentModel.some(x=>x.symbol===k)?(fills.find(f=>f.symbol===k)?.qty===+sentModel.find(x=>x.symbol===k).qty?(expected[k]??0):-1):(positionsBefore[k]??0))),
    rows:model.rows}
  const all=[...prev,out],S2=Object.fromEntries(ETFS.map(k=>{const s=S[k];return [k,{close:new Map(s.d.map((d,i)=>[d,s.c[i]])),div:s.div}]}))
  out.pnl=markPnl(all.flatMap(r=>r.fills.filter(f=>f.qty>0).map(f=>({...f,date:r.date}))),S2,date,ETFS)
  fs.mkdirSync(live,{recursive:true});fs.writeFileSync(new URL(date+'.json',live),JSON.stringify(out,null,1)+'\n')
  return out
}

export function report({live=LIVE,from=AMENDED}={}){
  const every=fs.existsSync(live)?fs.readdirSync(live).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().map(f=>JSON.parse(fs.readFileSync(new URL(f,live),'utf8'))):[]
  const all=every.filter(d=>d.date>=from)
  // the original method (opening-auction orders, before `from`): reported, never dropped
  const original=every.filter(d=>d.date<from).map(d=>({date:d.date,ran:d.ran,model:d.model,missed:d.missed,positionsMatch:d.positionsMatch}))
  // the window: 20 sessions from the first run, extended until at least 2 fills, at most 60 sessions
  const first=all.findIndex(d=>d.ran),days=[];let complete=false
  if(first>=0)for(const d of all.slice(first)){days.push(d);const n=days.flatMap(x=>x.fills).filter(f=>f.qty>0).length
    if((days.length>=SESSIONS&&n>=MIN_FILLS)||days.length>=MAX_SESSIONS){complete=true;break}}
  const fills=days.flatMap(d=>d.fills).filter(f=>f.qty>0&&f.slipBp!=null),abs=fills.map(f=>Math.abs(f.slipBp)).sort((a,b)=>a-b)
  const m={sessions:days.length,signals:days.reduce((a,d)=>a+d.model.length,0),missed:days.flatMap(d=>d.missed.map(x=>d.date+' '+x)),
    fills:fills.length,medianSlipBp:abs.length?abs[abs.length>>1]:null,worstSlipBp:abs.at(-1)??null,pnl:days.at(-1)?.pnl?.net??0}
  const go={noMissed:m.missed.length===0,signalsMatch:days.every(d=>d.signalsMatch),positionsMatch:days.every(d=>d.positionsMatch),
    fills:m.fills===0?null:m.medianSlipBp<=5&&m.worstSlipBp<=20}
  return {...m,from,decision:!complete?'IN PROGRESS':Object.values(go).every(x=>x===true)?'PASS (paper only)':'FAIL',criteria:go,original}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [cmd,arg]=process.argv.slice(2)
  const go=async()=>{
    if(cmd==='check')console.log(JSON.stringify(await decide(),null,1))
    else if(cmd==='run')await run()
    else if(cmd==='reconcile')console.log(JSON.stringify(await reconcile(arg??etDate()),null,1))
    else if(cmd==='report')console.log(JSON.stringify(report(),null,1))
    else console.log('Use: check | run | reconcile [DATE] | report')
  }
  go().catch(e=>{console.error(e);process.exit(1)})
}
