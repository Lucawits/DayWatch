// Historical out-of-sample test of frozen configuration 88 (PLAN.md addendum): 2025-01-02 to 2026-09-24.
// Same rule, stocks and code path as the forward test; only the data source differs (Alpaca 5-minute SIP
// bars, unadjusted). Paper only.
//
//   NODE_USE_ENV_PROXY=1 node research/forward/history.mjs            the pre-registered test
//   NODE_USE_ENV_PROXY=1 node research/forward/history.mjs --check    Alpaca vs Yahoo on published dates
//
// Alpaca credentials: network secrets for data.alpaca.markets (APCA-API-KEY-ID, APCA-API-SECRET-KEY) in the
// cloud environment, or DAYWATCH_DATA_KEY / DAYWATCH_DATA_SECRET locally. They are never written to disk.
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {frozen,sessionWindows,newBook,replaySession,report} from './forward.mjs'
import {ranked} from '../logistic-timing.mjs'
import {probability} from '../logistic-refit.mjs'
import {tradingDays} from '../../quant/src/calendar.mjs'

export const FROM='2025-01-02',TO='2026-09-24'
const out=new URL('history/',import.meta.url)
const cache=new URL('../../.automation/forward/alpaca/',import.meta.url)

// One calendar month of 5-minute bars for many symbols. Returns {SYMBOL: [[sec,o,h,l,c,v],...]}.
export async function fetchMonth(symbols,month,{fetchImpl=fetch,headers=authHeaders(),log=()=>{},now=Date.now()}={}){
  // The free plan refuses SIP data from the last 15 minutes, so never ask for anything after now - 20 min.
  const start=month+'-01T00:00:00Z',end=new Date(Math.min(Date.UTC(+month.slice(0,4),+month.slice(5,7),1),now-20*60e3)).toISOString()
  const bars={}
  for(let i=0;i<symbols.length;i+=200){
    const batch=symbols.slice(i,i+200)
    let token=null,pages=0
    do{
      const u=new URL('https://data.alpaca.markets/v2/stocks/bars')
      for(const [k,v] of Object.entries({symbols:batch.join(','),timeframe:'5Min',start,end,limit:'10000',adjustment:'raw',feed:'sip',sort:'asc'}))u.searchParams.set(k,v)
      if(token)u.searchParams.set('page_token',token)
      let r
      for(let attempt=0;;attempt++){
        r=await fetchImpl(u,{headers,signal:AbortSignal.timeout(30000)})
        if(r.status!==429||attempt>=5)break
        await delay(2000*2**attempt)
      }
      if(r.status===401||r.status===403)throw Error('Alpaca refused the credentials ('+r.status+')')
      if(!r.ok)throw Error('Alpaca bars request failed ('+r.status+')')
      const body=await r.json()
      for(const [k,list] of Object.entries(body.bars??{}))for(const b of list){
        (bars[k]??=[]).push([Date.parse(b.t)/1000,b.o,b.h,b.l,b.c,b.v])
      }
      token=body.next_page_token
      if(++pages>5000)throw Error('Too many pages')
    }while(token)
    log(month,i+batch.length,'/',symbols.length)
  }
  return bars
}
function authHeaders(){
  const {DAYWATCH_DATA_KEY:key,DAYWATCH_DATA_SECRET:secret}=process.env
  return key&&secret?{'APCA-API-KEY-ID':key,'APCA-API-SECRET-KEY':secret}:{}
}

// Runs the frozen books over [from, to], one month at a time. getMonth(month) -> {SYMBOL: bars}.
export async function runHistory({from=FROM,to=TO,tradeFrom=from,getMonth,log=()=>{}}){
  const rule=frozen(),priors={}
  const books=Object.fromEntries(rule.books.map(b=>[b.group,{main:newBook(),stress:newBook()}]))
  const sessions=[],quarters={}
  const months=[...new Set(tradingDays(from,to).map(d=>d.date.slice(0,7)))]
  for(const month of months){
    const raw=await getMonth(month)
    const tapes=Object.fromEntries(Object.entries(raw).map(([k,bars])=>[k,{symbol:k,splits:[],bars}]))
    for(const day of tradingDays(from,to).filter(d=>d.date.startsWith(month))){
      const windows=sessionWindows(rule.universe,day,priors,k=>tapes[k])
      if(day.date<tradeFrom)continue // history only, as the published test did before its test dates
      const q=day.date.slice(0,4)+'Q'+Math.ceil(+day.date.slice(5,7)/3)
      for(const {group,fold,spec,model} of rule.books){
        const ws=windows.map(w=>({...w,rows:w.rows.filter(r=>r.fold===fold).map(r=>({...r,scores:{profit:probability(model,r)}}))}))
        const ranks=ranked(ws,spec)
        const before=books[group].main.cash
        replaySession(ranks,spec,books[group].main,{compare:true})
        replaySession(ranks,spec,books[group].stress,{stress:true})
        quarters[q]=Math.round(((quarters[q]??0)+books[group].main.cash-before)*100)/100
      }
      sessions.push(day.date)
    }
    log(month,'done',Object.fromEntries(Object.entries(books).map(([g,b])=>[g,Math.round(b.main.cash-10000)])))
  }
  const state={from,lastSession:sessions.at(-1),sessions,books,history:{first:from,last:from,sessions:0},updated:new Date().toISOString()}
  const result=report(state,'forward')
  result.kind='historical out-of-sample (PLAN.md addendum)'
  result.quarters=quarters
  result.evaluation.criteria.quarters=Object.values(quarters).filter(v=>v>0).length>=5
  result.evaluation.complete=true
  result.evaluation.verdict=Object.values(result.evaluation.criteria).every(Boolean)?'PASS':'FAIL'
  return result
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const symbols=frozen().universe.map(s=>s.k)
  fs.mkdirSync(cache,{recursive:true})
  const getMonth=async month=>{
    const f=new URL(month+'.json',cache)
    if(fs.existsSync(f))return JSON.parse(fs.readFileSync(f,'utf8'))
    const bars=await fetchMonth(symbols,month,{log:(...a)=>console.error(...a)})
    fs.writeFileSync(f,JSON.stringify(bars))
    return bars
  }
  // --check re-runs the published dates on Alpaca data to compare vendors; it is not evidence.
  const check=process.argv.includes('--check')
  const r=await runHistory({from:check?'2026-09-25':FROM,tradeFrom:check?'2026-11-20':FROM,to:check?'2026-12-18':TO,getMonth,log:(...a)=>console.error(...a)})
  const dir=check?new URL('history-vendor-check/',import.meta.url):out
  if(check)r.kind='vendor check: Alpaca data on the published dates (not evidence)'
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(new URL('summary.json',dir),JSON.stringify({...r,trades:undefined},null,1)+'\n')
  const cols=['book','date','symbol','entry','exit','qty','buy','sell','gross','fee','pnl','why']
  fs.writeFileSync(new URL('ledger.csv',dir),[cols.join(','),...r.trades.map(t=>cols.map(c=>t[c]).join(','))].join('\n')+'\n')
  console.table(Object.fromEntries(r.books.map(b=>[b.group,{trades:b.stats.n,net:b.stats.net,fees:b.stats.fees,withoutBest:b.stats.withoutBest,stress:b.stress.net,random:b.stats.randomNet,halt:b.stats.halt}])))
  console.log(JSON.stringify({quarters:r.quarters,evaluation:r.evaluation},null,1))
}
