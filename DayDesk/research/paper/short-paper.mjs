// Live PAPER test of the frozen fade-15-60 rule (research/paper/PLAN.md). Alpaca paper account only.
//
//   node research/paper/short-paper.mjs check        read-only: account, clock, rvol history, one IEX sweep
//   node research/paper/short-paper.mjs run          trade the current session (restartable mid-day)
//   node research/paper/short-paper.mjs reconcile [DATE]   exact rule on SIP bars after the close
//   node research/paper/short-paper.mjs report       summary of all sessions against the go/no-go criteria
//
// Credentials: APCA keys from DAYWATCH_DATA_KEY / DAYWATCH_DATA_SECRET (or proxy-injected network secrets).
// They are never written to disk. Node behind a proxy needs NODE_USE_ENV_PROXY=1.
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import {shortRules,simulateShort} from '../search/search.mjs'
import {CostModel} from '../../quant/src/costs.mjs'
import {sessionFor,tradingDays} from '../../quant/src/calendar.mjs'

export const PAPER_HOST='paper-api.alpaca.markets'
const DATA='https://data.alpaca.markets'
const STEP=300000
const here=new URL('./',import.meta.url)
const store=new URL('../../.automation/paper-short/',import.meta.url)
export const RULE=shortRules().find(r=>r.id==='fade-15-60')
const LOCATE=.02,BOOK=10000,MAX_OPEN=5
const ibkr=new CostModel({borrowFeeAnnual:1})
const money=x=>Math.round(x*100)/100
const etDate=(t=Date.now())=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(new Date(t))
export const universe=()=>JSON.parse(fs.readFileSync(new URL('../snapshot/all-penny/symbols.json',import.meta.url),'utf8')).filter(s=>s.liquid>0).map(s=>s.k)

// ---- the frozen rule on one stock-day: the same logic as scan() in search.mjs --------------------
// bars: array of n slots ({o,h,l,c,v} or null). h: Map(slot -> last ten 30-minute volumes), updated.
// Returns the first signal {j, s} or null. With trading=false it only updates the volume history.
export function dayScan(k,bars,h,{date,n,trading,rule=RULE}){
  const open=bars.find(Boolean)?.o
  if(open===undefined)return null
  let pv=0,vv=0,prevVwap=null,prevClose=null,hi=-Infinity,first=null
  for(let j=0;j<n;j++){
    const b=bars[j]
    if(!b)continue
    pv+=b.c*b.v;vv+=b.v
    const vwap=pv/vv
    const win=j>=5?bars.slice(j-5,j+1):null
    if(win&&win.every(Boolean)){
      const vol30=win.reduce((a,x)=>a+x.v,0),dollars=win.reduce((a,x)=>a+x.c*x.v,0)
      const past=h.get(j)??[]
      if(trading&&!first&&b.c>=1&&b.c<5&&dollars>=250000&&j+1>=3&&j+1<=n-7&&past.length>=10){
        const s={k,date,j,n,c:b.c,r30:b.c/win[0].o-1,rvol:vol30/(past.reduce((a,x)=>a+x,0)/past.length),
          newHigh:b.c>hi,vwap,prevBelowVwap:prevClose!==null&&prevVwap!==null&&prevClose<prevVwap,dayRet:b.c/open-1,vol30}
        if((rule.lastEntry===null||j+1<=rule.lastEntry)&&rule.signal(s))first={j,s}
      }
      past.push(vol30);h.set(j,past.slice(-10))
    }
    prevVwap=vwap;prevClose=b.c;hi=Math.max(hi,b.h)
  }
  return first
}
export function slots(list,day,{before=Infinity}={}){
  const n=(day.close-day.open)/STEP,bars=new Array(n).fill(null)
  for(const [sec,o,h,l,c,v] of list){
    const t=sec*1000,i=(t-day.open)/STEP
    if(t>=day.open&&t<day.close&&Number.isInteger(i)&&i<before&&v>0&&[o,h,l,c].every(x=>Number.isFinite(x)&&x>0))bars[i]={o,h,l,c,v}
  }
  return bars
}

// ---- HTTP clients -----------------------------------------------------------------------------------
function headers(){
  const {DAYWATCH_DATA_KEY:key,DAYWATCH_DATA_SECRET:secret}=process.env
  return key&&secret?{'APCA-API-KEY-ID':key,'APCA-API-SECRET-KEY':secret}:{}
}
async function http(url,{method='GET',body,fetchImpl=fetch}={}){
  for(let attempt=0;;attempt++){
    const r=await fetchImpl(url,{method,headers:{...headers(),...(body?{'content-type':'application/json'}:{})},body:body&&JSON.stringify(body),signal:AbortSignal.timeout(20000)})
    if(r.status===429&&attempt<4){await sleep(1500*2**attempt);continue}
    const text=await r.text()
    let data=null;try{data=text?JSON.parse(text):null}catch{data={raw:text.slice(0,200)}}
    return {ok:r.ok,status:r.status,data}
  }
}
export function paper(fetchImpl=fetch,base='https://'+PAPER_HOST){
  if(new URL(base).hostname!==PAPER_HOST)throw Error('Refusing a non-paper trading host')
  const call=(path,o={})=>http(base+path,{...o,fetchImpl})
  return {
    account:()=>call('/v2/account'),clock:()=>call('/v2/clock'),asset:k=>call('/v2/assets/'+encodeURIComponent(k)),
    positions:()=>call('/v2/positions'),order:id=>call('/v2/orders/'+id),
    orderByClientId:cid=>call('/v2/orders:by_client_order_id?client_order_id='+encodeURIComponent(cid)),
    submit:o=>call('/v2/orders',{method:'POST',body:{type:'market',time_in_force:'day',...o}}),
    cancel:id=>call('/v2/orders/'+id,{method:'DELETE'}),
    replace:(id,body)=>call('/v2/orders/'+id,{method:'PATCH',body}),
    calendar:(start,end)=>call(`/v2/calendar?start=${start}&end=${end}`),
    openOrders:()=>call('/v2/orders?status=open&limit=500')
  }
}
// Alpaca 5-minute bars for many symbols. Returns {SYMBOL: [[sec,o,h,l,c,v],...]}.
export async function bars(symbols,{start,end,feed,fetchImpl=fetch}){
  const out={}
  for(let i=0;i<symbols.length;i+=200){
    let token=null
    do{
      const u=new URL(DATA+'/v2/stocks/bars')
      for(const [k,v] of Object.entries({symbols:symbols.slice(i,i+200).join(','),timeframe:'5Min',start,end,limit:'10000',adjustment:'raw',feed,sort:'asc'}))u.searchParams.set(k,v)
      if(token)u.searchParams.set('page_token',token)
      const r=await http(u,{fetchImpl})
      if(!r.ok)throw Error(`Alpaca ${feed} bars failed (${r.status})`)
      for(const [k,list] of Object.entries(r.data.bars??{}))for(const b of list)(out[k]??=[]).push([Date.parse(b.t)/1000,b.o,b.h,b.l,b.c,b.v])
      token=r.data.next_page_token
    }while(token)
  }
  return out
}
export async function yahoo(k,fetchImpl=fetch){
  const r=await http(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(k)}?range=1d&interval=5m&includePrePost=false`,{fetchImpl})
  const a=r.data?.chart?.result?.[0]
  if(!r.ok||!a||a.meta?.symbol!==k)throw Error(`Yahoo ${k} (${r.status})`)
  const q=a.indicators.quote[0]
  return (a.timestamp??[]).map((t,i)=>[t,q.open[i],q.high[i],q.low[i],q.close[i],q.volume[i]])
}

// ---- volume history from the previous ten sessions (SIP, so it matches the backtest) ------------
export async function history(symbols,date,{fetchImpl=fetch}={}){
  const prior=tradingDays(new Date(Date.parse(date+'T12:00:00Z')-40*86400e3).toISOString().slice(0,10),date).filter(d=>d.date<date).slice(-20)
  const raw=await bars(symbols,{start:new Date(prior[0].open).toISOString(),end:new Date(prior.at(-1).close).toISOString(),feed:'sip',fetchImpl})
  const hist=new Map()
  for(const k of symbols){
    const h=new Map();hist.set(k,h)
    for(const d of prior)dayScan(k,slots(raw[k]??[],d),h,{date:d.date,n:(d.close-d.open)/STEP,trading:false})
  }
  return {hist,prior:prior.map(d=>d.date)}
}
const cloneHist=h=>new Map([...(h??new Map())].map(([j,v])=>[j,[...v]]))

// ---- journal (restartable) -----------------------------------------------------------------------
function journal(date){
  fs.mkdirSync(store,{recursive:true})
  const file=new URL(date+'.ndjson',store)
  const rows=fs.existsSync(file)?fs.readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(l=>JSON.parse(l)):[]
  return {rows,add:r=>{const row={at:new Date().toISOString(),...r};rows.push(row);fs.appendFileSync(file,JSON.stringify(row)+'\n');console.log(JSON.stringify(row))}}
}
// Realized realistic P&L across every session, in order; the 5% halt never resets. Earlier sessions come from
// the committed results (containers are temporary); the current session from its local journal.
export function drawdown(today,todayRows=[]){
  const dir=new URL('results/',here)
  const days=fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)&&f.slice(0,10)<today).sort():[]
  const series=days.map(f=>JSON.parse(fs.readFileSync(new URL(f,dir),'utf8')).realistic)
  for(const r of todayRows)if(r.type==='cover-filled')series.push(r.realistic)
  let cum=0,peak=0,dd=0
  for(const x of series){cum+=x;peak=Math.max(peak,cum);dd=Math.max(dd,peak-cum)}
  return {cum:money(cum),dd:money(dd),halted:dd>=.05*BOOK}
}
export function bookFrom(rows){
  const fired=new Set(),open=new Map();let realistic=0
  for(const r of rows){
    if(r.type==='signal')fired.add(r.k)
    if(r.type==='entry-filled')open.set(r.k,{k:r.k,qty:r.qty,price:r.price,coverAt:r.coverAt,entryTs:r.entryTs})
    if(r.type==='cover-filled'){open.delete(r.k);realistic+=r.realistic}
  }
  return {fired,open,realistic}
}
export function realisticNet(qty,sell,buy,entryTs,exitTs){
  const fee=ibkr.fees('sell',qty,sell,entryTs)+ibkr.fees('buy',qty,buy,exitTs)+ibkr.borrow(qty*sell,exitTs-entryTs)+LOCATE*qty
  return money(qty*(sell-buy)-fee)
}

async function waitFill(api,id,{tries=30}={}){
  for(let i=0;i<tries;i++){
    const r=await api.order(id)
    if(r.ok&&['filled','canceled','rejected','expired'].includes(r.data.status))return r.data
    await sleep(2000)
  }
  return (await api.order(id)).data
}

// ---- live session ----------------------------------------------------------------------------------
export async function run({api=paper(),fetchImpl=fetch,now=()=>Date.now(),stopAt=Infinity}={}){
  const date=etDate(now()),day=sessionFor(date)
  if(!day)return console.log('No session today')
  const n=(day.close-day.open)/STEP,symbols=universe(),J=journal(date)
  const acct=await api.account()
  if(!acct.ok)throw Error('Alpaca paper account not reachable ('+acct.status+')')
  const {hist,prior}=await history(symbols,date,{fetchImpl})
  J.add({type:'start',prior:prior.length,...drawdown(date,J.rows)})
  // A restart can lose the record of a fill made just before it; recover it from Alpaca.
  const pos=await api.positions(),book0=bookFrom(J.rows)
  for(const p of pos.ok?pos.data:[]){
    if(+p.qty>=0||book0.open.has(p.symbol))continue
    const o=await api.orderByClientId(`f15-${date}-${p.symbol}`)
    if(!o.ok||!o.data.filled_at){J.add({type:'unknown-position',k:p.symbol,qty:p.qty});continue}
    // the entry bar is the one in which the short filled
    const entryTs=day.open+Math.floor((Date.parse(o.data.filled_at)-day.open)/STEP)*STEP
    J.add({type:'entry-filled',k:p.symbol,qty:-p.qty,price:+o.data.filled_avg_price,filledAt:o.data.filled_at,entryTs,coverAt:entryTs+60*60e3,recovered:true})
  }
  let lastSweep=-1
  while(now()<Math.min(day.close+60e3,stopAt)){
    const t=now(),book=bookFrom(J.rows)
    // covers due, and flatten by 15:55 ET
    for(const p of book.open.values()){
      if(t<p.coverAt&&t<day.close-5*60e3)continue
      const cid=`f15c-${date}-${p.k}`
      let o=(await api.orderByClientId(cid))
      if(!o.ok)o=await api.submit({symbol:p.k,qty:String(p.qty),side:'buy',client_order_id:cid})
      if(!o.ok){J.add({type:'cover-error',k:p.k,status:o.status,detail:o.data});continue}
      const f=await waitFill(api,o.data.id)
      if(f.status!=='filled'){J.add({type:'cover-unfilled',k:p.k,status:f.status});continue}
      const buy=+f.filled_avg_price,exitTs=Date.parse(f.filled_at)
      J.add({type:'cover-filled',k:p.k,qty:p.qty,price:buy,raw:money(p.qty*(p.price-buy)),realistic:realisticNet(p.qty,p.price,buy,p.entryTs,exitTs)})
    }
    const J5=Math.floor((t-day.open)/STEP)-1 // last completed bar
    if(J5>lastSweep&&J5>=5&&t>=day.open+(J5+1)*STEP+25e3&&J5+1<=n-7){
      lastSweep=J5
      try{await sweep({J:J5,day,n,date,symbols,hist,api,fetchImpl,journal:J})}catch(e){J.add({type:'sweep-error',j:J5,error:e.message})}
    }
    await sleep(5000)
  }
  J.add({type:'stop',...summaryOf(J.rows)})
}
export async function sweep({J,day,n,date,symbols,hist,api,fetchImpl,journal}){
  const book=bookFrom(journal.rows)
  const iex=await bars(symbols,{start:new Date(day.open+(J-6)*STEP).toISOString(),end:new Date(day.open+(J+1)*STEP-1).toISOString(),feed:'iex',fetchImpl})
  const cands=[]
  for(const [k,list] of Object.entries(iex)){
    if(book.fired.has(k))continue
    const b=slots(list,day,{before:J+1}),last=b[J],firstBar=b.slice(J-5,J+1).find(Boolean)
    if(last&&firstBar&&last.c>=1&&last.c<5&&last.c/firstBar.o-1>=.10)cands.push(k)
  }
  journal.add({type:'sweep',j:J,iexSymbols:Object.keys(iex).length,candidates:cands.slice(0,25)})
  for(const k of cands.slice(0,25)){
    let list;try{list=await yahoo(k,fetchImpl)}catch(e){journal.add({type:'yahoo-error',k,j:J,error:e.message});continue}
    const sig=dayScan(k,slots(list,day,{before:J+1}),cloneHist(hist.get(k)),{date,n,trading:true})
    if(!sig)continue
    if(sig.j<J){journal.add({type:'missed-earlier',k,j:sig.j,now:J});continue}
    const a=await api.asset(k)
    const s=sig.s,qty=Math.floor(Math.min(1000/s.c,.01*s.vol30))
    const entry={type:'signal',k,j:J,c:s.c,r30:+s.r30.toFixed(4),rvol:+s.rvol.toFixed(2),qty,shortable:!!a.data?.shortable,easyToBorrow:!!a.data?.easy_to_borrow}
    const fresh=bookFrom(journal.rows)
    if(fresh.open.size>=MAX_OPEN)entry.skipped='max-open'
    else if(drawdown(date,journal.rows).halted)entry.skipped='drawdown-halt'
    else if(qty<1)entry.skipped='size'
    journal.add(entry)
    if(entry.skipped)continue
    const cid=`f15-${date}-${k}`
    const o=await api.submit({symbol:k,qty:String(qty),side:'sell',client_order_id:cid})
    if(!o.ok){journal.add({type:'entry-rejected',k,status:o.status,detail:o.data?.message??o.data});continue}
    const f=await waitFill(api,o.data.id)
    if(f.status!=='filled'||!+f.filled_qty){journal.add({type:'entry-unfilled',k,status:f.status});continue}
    const entryTs=day.open+(J+1)*STEP
    journal.add({type:'entry-filled',k,qty:+f.filled_qty,price:+f.filled_avg_price,filledAt:f.filled_at,entryTs,coverAt:entryTs+60*60e3})
  }
}

// ---- after the close: the exact rule on SIP bars, compared with what happened live -----------------
export async function reconcile(date,{fetchImpl=fetch}={}){
  const day=sessionFor(date),symbols=universe(),n=(day.close-day.open)/STEP
  if(Date.now()<day.close+20*60e3)throw Error('SIP bars are delayed 15 minutes; reconcile after 16:20 ET')
  const {hist}=await history(symbols,date,{fetchImpl})
  const raw=await bars(symbols,{start:new Date(day.open).toISOString(),end:new Date(day.close).toISOString(),feed:'sip',fetchImpl})
  const live=fs.existsSync(new URL(date+'.ndjson',store))?journal(date).rows:[]
  const signals=[]
  for(const k of symbols){
    const b=slots(raw[k]??[],day),sig=dayScan(k,b,hist.get(k),{date,n,trading:true})
    if(!sig)continue
    const m=simulateShort(b,sig.j,60,day),ml=simulateShort(b,sig.j,60,day,{locate:LOCATE})
    const l=live.find(r=>r.type==='signal'&&r.k===k),fill=live.find(r=>r.type==='entry-filled'&&r.k===k)
    const modelOpen=b[sig.j+1]?.o??null
    signals.push({k,j:sig.j,model:m?.pnl??null,modelWithLocate:ml?.pnl??null,detectedLive:!!l&&l.j===sig.j,
      shortable:l?.shortable??null,easyToBorrow:l?.easyToBorrow??null,filled:!!fill,
      entryGapPct:fill&&modelOpen?+((fill.price/modelOpen-1)*100).toFixed(3):null})
  }
  const out={date,signals,liveRows:live.length,...summaryOf(live)}
  fs.mkdirSync(new URL('results/',here),{recursive:true})
  fs.writeFileSync(new URL(`results/${date}.json`,here),JSON.stringify(out,null,1)+'\n')
  return out
}
function summaryOf(rows){
  const covers=rows.filter(r=>r.type==='cover-filled')
  return {entries:rows.filter(r=>r.type==='entry-filled').length,rejected:rows.filter(r=>r.type==='entry-rejected').length,
    covers:covers.length,raw:money(covers.reduce((a,r)=>a+r.raw,0)),realistic:money(covers.reduce((a,r)=>a+r.realistic,0))}
}
export function report(){
  const dir=new URL('results/',here)
  const days=fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().map(f=>JSON.parse(fs.readFileSync(new URL(f,dir),'utf8'))):[]
  const sig=days.flatMap(d=>d.signals),known=sig.filter(s=>s.shortable!==null)
  const gaps=sig.map(s=>s.entryGapPct).filter(x=>x!==null).sort((a,b)=>a-b)
  let peak=0,cum=0,dd=0;for(const d of days){cum+=d.realistic;peak=Math.max(peak,cum);dd=Math.max(dd,peak-cum)}
  const m={sessions:days.length,signals:sig.length,detectedLive:sig.filter(s=>s.detectedLive).length,
    shortableShare:known.length?+(known.filter(s=>s.shortable).length/known.length).toFixed(3):null,
    medianEntryGapPct:gaps.length?gaps[Math.floor(gaps.length/2)]:null,
    raw:money(days.reduce((a,d)=>a+d.raw,0)),realistic:money(cum),maxDrawdown:money(dd),
    modelAllSignals:money(sig.reduce((a,s)=>a+(s.model??0),0)),modelWithLocate:money(sig.reduce((a,s)=>a+(s.modelWithLocate??0),0))}
  const go={signals:m.signals>=40,shortable:(m.shortableShare??0)>=.5,entryGap:m.medianEntryGapPct!==null&&m.medianEntryGapPct>=-.5,
    realistic:m.realistic>0,noHalt:dd<.05*BOOK}
  // A short fills better when its price is HIGHER than the model, so the gap test is gap >= -0.5%.
  return {...m,complete:m.sessions>=20,decision:m.sessions<20?'IN PROGRESS':Object.values(go).every(Boolean)?'GO (paper only; see PLAN)':'NO-GO',criteria:go}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [cmd,arg]=process.argv.slice(2)
  if(cmd==='check'){
    const api=paper(),a=await api.account(),c=await api.clock()
    console.log('account',a.status,a.ok?{status:a.data.status,equity:a.data.equity,shorting_enabled:a.data.shorting_enabled,multiplier:a.data.multiplier,pattern_day_trader:a.data.pattern_day_trader}:a.data)
    console.log('clock',c.data)
    const t=Date.now(),{hist,prior}=await history(universe(),etDate(),{})
    console.log('rvol history sessions',prior.length,prior[0],prior.at(-1),'stocks with 10 sessions at slot 30:',[...hist.values()].filter(h=>(h.get(30)?.length??0)>=10).length,'in',Math.round((Date.now()-t)/1000)+'s')
    const s=await api.asset('SNDL');console.log('asset SNDL',s.status,{shortable:s.data?.shortable,easy_to_borrow:s.data?.easy_to_borrow})
  }else if(cmd==='run'){
    await run({stopAt:arg?Date.now()+Number(arg)*60e3:Infinity})
  }else if(cmd==='reconcile'){
    const r=await reconcile(arg??etDate());console.log(JSON.stringify({...r,signals:r.signals.length},null,1))
  }else if(cmd==='report')console.log(JSON.stringify(report(),null,1))
  else console.log('Use: check | run [minutes] | reconcile [DATE] | report')
}
