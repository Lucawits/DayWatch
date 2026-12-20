// Frozen forward paper test of logistic configuration 88. See PLAN.md (written before any forward data).
// Paper only: nothing here can place an order. Uses the published decision, sizing and fill code unchanged
// (logistic-timing.mjs ranked, logistic-fill.mjs fill, logistic-refit.mjs probability; replay() is carried
// session by session in replaySession, checked against the published function).
//
//   node research/forward/forward.mjs collect     fetch the last 60 days of 5-minute bars into the local cache
//   node research/forward/forward.mjs start       once, before 2026-12-21: build results/state.json from history
//   node research/forward/forward.mjs run         process each newly completed session once; write results/
//   node research/forward/forward.mjs replicate   re-run the published test dates (a code check, not evidence)
import fs from 'node:fs'
import crypto from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {ranked} from '../logistic-timing.mjs'
import {exits,fill,money,step as fillStep} from '../logistic-fill.mjs'
import {probability} from '../logistic-refit.mjs'
import {features} from '../prediction-data.mjs'
import {decode} from '../hourly.mjs'
import {foldOf} from '../penny-panel.mjs'
import {sessionFor,tradingDays} from '../../quant/src/calendar.mjs'

const here=new URL('./',import.meta.url)
const snapshot=new URL('../snapshot/all-penny/',import.meta.url)
export const tapes=new URL('../../.automation/forward/tapes/',import.meta.url)
const step=300000
export const START='2026-12-21'
export const SESSIONS=40
const json=u=>JSON.parse(fs.readFileSync(u,'utf8'))
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')

// ---- the frozen rule -----------------------------------------------------------------------------
export function frozen(){
  const files=[0,1,2,3].flatMap(f=>[`logistic-${f}-2.json`,`timing-test-${f}.json`]).concat('symbols.json')
  const hash=sha(files.map(f=>sha(fs.readFileSync(new URL(f,snapshot)))).join(''))
  const books=[0,1,2,3].map(fold=>{
    const t=json(new URL(`timing-test-${fold}.json`,snapshot)).result[87]
    if(!t.highlight||t.spec.model!=='profit'||t.spec.index!==2||t.spec.entry!=='wide'||!t.spec.guard||!t.spec.selective)throw Error('Not configuration 88')
    return {fold,group:'ABCD'[fold],spec:t.spec,model:json(new URL(`logistic-${fold}-2.json`,snapshot)).profit}
  })
  // Universe: stocks with at least one liquid window before 2026-12-18. Chosen without forward data.
  const universe=json(new URL('symbols.json',snapshot)).filter(s=>s.liquid>0).map(s=>{
    if(foldOf(s.k)!==s.fold)throw Error('Fold mismatch '+s.k)
    return {k:s.k,fold:s.fold}
  })
  return {hash,books,universe}
}

// ---- data ----------------------------------------------------------------------------------------
// The raw 5-minute cache is local and disposable. What persists (committed) is state.json: each stock's
// last ten same-time-of-day returns (the only cross-day input to the features) and each book's account
// state. Each completed session is processed exactly once, so a later vendor revision or a shorter Yahoo
// window cannot change a result after it was first recorded.
async function collect({fetchImpl=fetch,log=console.log}={}){
  fs.mkdirSync(tapes,{recursive:true})
  const pending=frozen().universe.map(s=>s.k),status={}
  async function worker(){
    while(pending.length){
      const k=pending.shift()
      try{
        const r=await fetchImpl('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(k)+'?range=60d&interval=5m&events=splits',{signal:AbortSignal.timeout(15000)})
        if(!r.ok)throw Error(String(r.status))
        const d=(await r.json()).chart.result[0],q=d.indicators.quote[0]
        if(d.meta.symbol!==k||d.meta.currency!=='USD')throw Error('unmatched')
        fs.writeFileSync(new URL(k+'.json',tapes),JSON.stringify({symbol:k,received:new Date(),splits:Object.values(d.events?.splits??{}),
          bars:(d.timestamp??[]).map((t,i)=>[t,q.open[i],q.high[i],q.low[i],q.close[i],q.volume[i]])}))
        status[k]='ok'
      }catch(e){status[k]=e.message;if(['429','403'].includes(e.message))pending.length=0}
      await delay(200)
    }
  }
  await Promise.all(Array.from({length:5},worker))
  const counts=Object.values(status).reduce((a,v)=>(a[v]=(a[v]||0)+1,a),{})
  log('collected',counts)
  if(!counts.ok||counts.ok<frozen().universe.length*.95)throw Error('Too few stocks fetched; nothing recorded')
  return counts
}
const loaded=new Map(),decoded=new WeakMap()
// The cache is read once per process; collect runs in a separate process before run.
const readTape=k=>{if(!loaded.has(k)){const f=new URL(k+'.json',tapes);loaded.set(k,fs.existsSync(f)?json(f):null)}return loaded.get(k)}

// One session's windows: the same construction as penny-panel.rowsFor + logistic-paths. `priors` holds
// each stock's earlier same-time-of-day 30-minute returns and is updated after the session.
export function sessionWindows(universe,day,priors,read=readTape){
  const windows=new Map()
  for(const {k,fold} of universe){
    const tape=read(k)
    if(!tape?.bars.length)continue
    let map=decoded.get(tape)
    if(!map)decoded.set(tape,map=decode(tape,{rawVolume:true}))
    const bars=Array.from({length:(day.close-day.open)/step},(_,i)=>map.get(day.open+i*step))
    const mine=priors[k]??={}
    for(let i=12;i+6<bars.length;i+=6){
      const prior=mine[i]??[]
      const f=features(bars,i,prior,{broad:true})
      if(f&&Math.exp(f.x[1])>=99999.999999&&bars[i-2].c*bars[i-2].v>=10000&&f.p>=.1){
        const ts=day.open+i*step,quotes=[]
        for(let t=ts;t<day.close;t+=step){
          const b=map.get(t)
          quotes.push(b?[b.o,b.h,b.l,b.v]:null)
          if(quotes.length>=13&&b)break
        }
        if(!windows.has(ts))windows.set(ts,{date:day.date,ts,rows:[]})
        windows.get(ts).rows.push({p:f.p,volume:f.volume,x:f.x,quotes,ts,fold,k,remaining:(day.close-ts)/step})
      }
      const entry=bars[i]?.o,exit=bars[i+6]?.o
      // features() reads only the last ten values, so ten are kept, at the 7 significant digits the
      // published panel used for stored features
      if(entry&&exit){prior.push(+Math.max(-.1,Math.min(.1,exit/entry-1)).toPrecision(7));mine[i]=prior.slice(-10)}
    }
  }
  return [...windows.values()].sort((a,b)=>a.ts-b.ts)
}

// Published replay() (logistic-timing.mjs) with its account state carried between sessions.
// A test checks that session-by-session results equal one published replay() over the whole period.
export function newBook(){return {cash:10000,peak:10000,dd:0,free:0,attempts:0,halt:null,randomNet:0,refMissing:0,hits:0,expectedHits:0,scored:0,trades:[]}}
export function replaySession(ranking,spec,b,{compare=false,stress=false}={}){
  const {entry,index,cut}=spec,exit=exits[index]
  for(const t of ranking){
    if(b.halt)break
    if(t.value<cut||b.free>t.ts+(entry==='confirm'?fillStep:-fillStep))continue
    b.attempts++
    const trade=fill(t.pick,entry,exit,b.cash,stress)
    if(compare){
      const samples=t.rows.map(r=>fill(r,entry,exit,b.cash,stress))
      const observed=samples.filter(x=>!x?.unresolved)
      b.refMissing+=samples.length-observed.length
      if(observed.length)b.randomNet+=observed.reduce((s,x)=>s+(x?.pnl??0),0)/observed.length
      const mark=r=>r.quotes[0]&&r.quotes[6]?Number(r.quotes[6][0]>r.quotes[0][0]):null
      const v=mark(t.pick),ref=t.rows.map(mark).filter(n=>n!==null)
      if(v!==null&&ref.length>=2&&entry!=='confirm'){b.hits+=v;b.expectedHits+=ref.reduce((s,n)=>s+n,0)/ref.length;b.scored++}
    }
    if(!trade)continue
    if(trade.unresolved){b.halt='Missing exit for '+t.pick.k;break}
    b.trades.push({...trade,k:t.pick.k,date:t.date})
    b.cash=money(b.cash+trade.pnl)
    b.free=trade.end
    b.peak=Math.max(b.cash,b.peak)
    b.dd=Math.max(b.dd,1-b.cash/b.peak)
    if(b.dd>=.05){b.halt='Drawdown';break}
  }
  return b
}
export function bookStats(b){
  const sum=(a,f)=>a.reduce((s,t)=>s+f(t),0)
  const net=money(b.cash-10000)
  return {n:b.trades.length,attempts:b.attempts,net,dd:b.dd,halt:b.halt,winners:b.trades.filter(t=>t.pnl>0).length,
    symbols:new Set(b.trades.map(t=>t.k)).size,fees:money(sum(b.trades,t=>t.fee)),gross:money(sum(b.trades,t=>t.gross)),
    randomNet:money(b.randomNet),refMissing:b.refMissing,hits:b.hits,expectedHits:b.expectedHits,scored:b.scored,
    withoutBest:money(net-Math.max(0,...b.trades.map(t=>t.pnl)))}
}

// ---- evaluation ----------------------------------------------------------------------------------
function rng(seed){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
export function evaluate(books,sessions){
  const trades=books.flatMap(b=>b.trades.map(t=>({...t,book:b.group})))
  const net=books.reduce((s,b)=>s+b.stats.net,0)
  const days={};for(const t of trades)days[t.book+t.date]=(days[t.book+t.date]||0)+t.pnl
  const v=Object.values(days),R=rng(7),bs=[]
  if(v.length)for(let i=0;i<20000;i++){let s=0;for(let j=0;j<v.length;j++)s+=v[Math.floor(R()*v.length)];bs.push(s)}
  bs.sort((a,b)=>a-b)
  const m=x=>Math.round(x*100)/100
  const c={
    trades:trades.length>=60,
    net:net>0,
    withoutBest:books.reduce((s,b)=>s+b.stats.withoutBest,0)>0,
    booksPositive:books.filter(b=>b.stats.net>0).length>=3,
    stress:books.reduce((s,b)=>s+b.stress.net,0)>0,
    beatsRandom:net>books.reduce((s,b)=>s+(b.stats.randomNet??0),0),
    bootstrap:bs.length>0&&bs[Math.floor(.025*bs.length)]>0,
    noHalt:books.every(b=>!b.stats.halt&&!b.stress.halt)
  }
  const complete=sessions>=SESSIONS
  return {sessions,required:SESSIONS,complete,verdict:complete?(Object.values(c).every(Boolean)?'PASS':'FAIL'):'IN PROGRESS',
    criteria:c,pooled:{trades:trades.length,net:m(net),fees:m(books.reduce((s,b)=>s+b.stats.fees,0)),
    withoutBest:m(books.reduce((s,b)=>s+b.stats.withoutBest,0)),stress:m(books.reduce((s,b)=>s+b.stress.net,0)),
    random:m(books.reduce((s,b)=>s+(b.stats.randomNet??0),0)),ci95:bs.length?[m(bs[Math.floor(.025*bs.length)]),m(bs[Math.floor(.975*bs.length)])]:null}}
}

// Builds the starting state from sessions before `from` (history only, no trades).
export function initialState(from,{read=readTape,now=Date.now()}={}){
  const rule=frozen(),priors={}
  const first=Math.min(...rule.universe.map(({k})=>read(k)?.bars[0]?.[0]??Infinity))*1000
  if(!Number.isFinite(first))throw Error('No price cache; run collect first')
  const days=tradingDays(new Date(first-5*3600e3).toISOString().slice(0,10),from).filter(d=>d.date<from)
  for(const day of days)sessionWindows(rule.universe,day,priors,read)
  return {frozenSha256:rule.hash,from,history:{first:days[0].date,last:days.at(-1).date,sessions:days.length},
    lastSession:days.at(-1).date,sessions:[],priors,books:Object.fromEntries(rule.books.map(b=>[b.group,{main:newBook(),stress:newBook()}])),created:new Date(now).toISOString()}
}

// Processes every completed session after state.lastSession and returns the updated state.
export function advance(state,{read=readTape,now=Date.now(),to}={}){
  const rule=frozen()
  if(state.frozenSha256!==rule.hash)throw Error('Frozen files changed; record a deviation and start a new test')
  const today=new Date(now-5*3600e3).toISOString().slice(0,10)
  const next=new Date(Date.parse(state.lastSession+'T12:00:00Z')+86400e3).toISOString().slice(0,10)
  const pending=next>today?[]:tradingDays(next,to&&to<today?to:today).filter(d=>d.close+30*60e3<=now)
  for(const day of pending){
    const windows=sessionWindows(rule.universe,day,state.priors,read)
    if(!windows.length)throw Error('No data for '+day.date+'; the cache does not cover it')
    for(const {group,fold,spec,model} of rule.books){
      const ws=windows.map(w=>({...w,rows:w.rows.filter(r=>r.fold===fold).map(r=>({...r,scores:{profit:probability(model,r)}}))}))
      const ranks=ranked(ws,spec)
      replaySession(ranks,spec,state.books[group].main,{compare:true})
      replaySession(ranks,spec,state.books[group].stress,{stress:true})
    }
    state.sessions.push(day.date)
    state.lastSession=day.date
  }
  state.updated=new Date(now).toISOString()
  return state
}

export function report(state,kind){
  const rule=frozen()
  const books=rule.books.map(({group,fold,spec})=>{
    const b=state.books[group]
    return {group,fold,cut:spec.cut,stats:bookStats(b.main),stress:bookStats(b.stress),
      trades:b.main.trades.map(t=>({date:t.date,symbol:t.k,entry:new Date(t.at).toISOString(),exit:new Date(t.end).toISOString(),
        qty:t.qty,buy:t.buy,sell:t.sell,gross:t.gross,fee:t.fee,pnl:t.pnl,why:t.why}))}
  })
  return {rule:'logistic configuration 88 (profit model, 60-minute clock exit, 5% entry cap, liquidity guard, top 30% of validation scores)',
    frozenSha256:rule.hash,kind,from:state.from,lastSession:state.lastSession,sessions:state.sessions.length,history:state.history,updated:state.updated,
    universe:rule.universe.length,evaluation:kind==='forward'?evaluate(books,state.sessions.length):null,
    books:books.map(({trades,...b})=>b),trades:books.flatMap(b=>b.trades.map(t=>({book:b.group,...t})))}
}

function save(dir,state,out){
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(new URL('state.json',dir),JSON.stringify(state)+'\n')
  fs.writeFileSync(new URL('summary.json',dir),JSON.stringify({...out,trades:undefined},null,1)+'\n')
  const cols=['book','date','symbol','entry','exit','qty','buy','sell','gross','fee','pnl','why']
  fs.writeFileSync(new URL('ledger.csv',dir),[cols.join(','),...out.trades.map(t=>cols.map(c=>t[c]).join(','))].join('\n')+'\n')
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [cmd,...rest]=process.argv.slice(2),o={}
  for(let i=0;i<rest.length;i++)if(rest[i].startsWith('--'))o[rest[i].slice(2)]=rest[i+1]?.startsWith('--')||rest[i+1]===undefined?true:rest[++i]
  const show=out=>{
    console.table(Object.fromEntries(out.books.map(b=>[b.group,{trades:b.stats.n,net:b.stats.net,fees:b.stats.fees,withoutBest:b.stats.withoutBest,stress:b.stress.net,random:b.stats.randomNet,halt:b.stats.halt}])))
    console.log(out.lastSession,out.sessions+' sessions',JSON.stringify(out.evaluation,null,1)??out.kind)
  }
  if(cmd==='collect')await collect()
  else if(cmd==='start'){
    const dir=new URL('results/',here)
    if(fs.existsSync(new URL('state.json',dir))&&!o.force)throw Error('Forward state exists; it is never rebuilt')
    const state=initialState(START)
    save(dir,state,report(state,'forward'))
    console.log('history',state.history)
  }else if(cmd==='run'){
    const dir=new URL('results/',here),state=advance(json(new URL('state.json',dir)))
    const out=report(state,'forward');save(dir,state,out);show(out)
  }else if(cmd==='replicate'){
    const from=o.from??'2026-11-20',to=o.to??'2026-12-18'
    const state=advance(initialState(from),{to,now:sessionFor(to).close+3600e3})
    const out=report(state,'replication of published dates (not evidence)')
    save(new URL('replication/',here),{...state,priors:undefined},out);show(out)
  }else console.log('Use: collect | start | run | replicate [--from D --to D]')
}
