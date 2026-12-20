// Frozen forward paper test of logistic configuration 88. See PLAN.md (written before any forward data).
// Paper only: nothing here can place an order. Uses the published decision, sizing and fill code unchanged
// (logistic-timing.mjs ranked/replay, logistic-fill.mjs fill, logistic-refit.mjs probability).
//
//   node research/forward/forward.mjs collect          fetch 5-minute bars, append newly completed sessions
//   node research/forward/forward.mjs run              score forward sessions, write results/ (committed)
//   node research/forward/forward.mjs run --from 2026-11-20 --to 2026-12-18 --replicate
//                                                      re-run the published test dates (a code check, not evidence)
import fs from 'node:fs'
import crypto from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {ranked,replay} from '../logistic-timing.mjs'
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
// Completed sessions already stored are never overwritten, so later vendor revisions cannot change
// a result after it was first recorded. Only sessions that closed before the fetch are appended.
export function merge(old,fresh,now){
  const sessionOf=s=>new Date(s*1000-5*3600e3).toISOString().slice(0,10)
  const stored=new Set((old?.bars??[]).map(b=>sessionOf(b[0])))
  const add=fresh.bars.filter(b=>{
    const day=sessionOf(b[0]),s=sessionFor(day)
    return s&&s.close+30*60e3<=now&&!stored.has(day)
  })
  const splits=[...(old?.splits??[])]
  for(const s of fresh.splits)if(!splits.some(x=>x.date===s.date))splits.push(s)
  return {symbol:fresh.symbol,splits,bars:[...(old?.bars??[]),...add].sort((a,b)=>a[0]-b[0]),updated:new Date(now).toISOString()}
}

async function collect({fetchImpl=fetch,now=Date.now(),log=console.log}={}){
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
        const fresh={symbol:k,splits:Object.values(d.events?.splits??{}),
          bars:(d.timestamp??[]).map((t,i)=>[t,q.open[i],q.high[i],q.low[i],q.close[i],q.volume[i]])}
        const file=new URL(k+'.json',tapes)
        const tape=merge(fs.existsSync(file)?json(file):null,fresh,now)
        fs.writeFileSync(file,JSON.stringify(tape))
        status[k]='ok'
      }catch(e){status[k]=e.message;if(['429','403'].includes(e.message))pending.length=0}
      await delay(200)
    }
  }
  await Promise.all(Array.from({length:5},worker))
  const counts=Object.values(status).reduce((a,v)=>(a[v]=(a[v]||0)+1,a),{})
  log('collected',counts)
  return counts
}

// ---- windows: the same construction as penny-panel.rowsFor + logistic-paths ----------------------
export function windowsFor(universe,{from,to,read=k=>{const f=new URL(k+'.json',tapes);return fs.existsSync(f)?json(f):null}}){
  const days=new Map()
  for(const {k,fold} of universe){
    const tape=read(k)
    if(!tape?.bars.length)continue
    const map=decode(tape,{rawVolume:true})
    const first=new Date(tape.bars[0][0]*1000-5*3600e3).toISOString().slice(0,10)
    const history=new Map()
    for(const day of tradingDays(first,to)){
      const bars=Array.from({length:(day.close-day.open)/step},(_,i)=>map.get(day.open+i*step))
      for(let i=12;i+6<bars.length;i+=6){
        const prior=history.get(i)??[]
        const f=features(bars,i,prior,{broad:true})
        if(f&&day.date>=from){
          const liquid=Math.exp(f.x[1])>=99999.999999&&bars[i-2].c*bars[i-2].v>=10000
          if(liquid&&f.p>=.1){
            const ts=day.open+i*step,quotes=[]
            for(let t=ts;t<day.close;t+=step){
              const b=map.get(t)
              quotes.push(b?[b.o,b.h,b.l,b.v]:null)
              if(quotes.length>=13&&b)break
            }
            if(!days.has(ts))days.set(ts,{date:day.date,ts,rows:[]})
            days.get(ts).rows.push({p:f.p,volume:f.volume,x:f.x,quotes,ts,fold,k,remaining:(day.close-ts)/step})
          }
        }
        const entry=bars[i]?.o,exit=bars[i+6]?.o
        if(entry&&exit){prior.push(Math.max(-.1,Math.min(.1,exit/entry-1)));history.set(i,prior)}
      }
    }
  }
  return [...days.values()].sort((a,b)=>a.ts-b.ts)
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

export function run({from=START,to,replicate=false,read,now=Date.now(),write=true}={}){
  const rule=frozen()
  const today=new Date(now-5*3600e3).toISOString().slice(0,10)
  to??=tradingDays(from<today?from:today,today).filter(s=>s.close+30*60e3<=now).at(-1)?.date??from
  if(!replicate&&from<START)throw Error('Forward results start on '+START+'; use --replicate for earlier dates')
  const windows=windowsFor(rule.universe,{from,to,read})
  const sessions=new Set(windows.map(w=>w.date)).size
  const books=rule.books.map(({fold,group,spec,model})=>{
    const ws=windows.map(w=>({...w,rows:w.rows.filter(r=>r.fold===fold).map(r=>({...r,scores:{profit:probability(model,r)}}))}))
    const ranks=ranked(ws,spec)
    const {stats,trades}=replay(ranks,spec,{compare:true})
    const stress=replay(ranks,spec,{stress:true}).stats
    return {group,fold,cut:spec.cut,stats,stress,trades:trades.map(t=>({date:t.date,symbol:t.k,entry:new Date(t.at).toISOString(),
      exit:new Date(t.end).toISOString(),qty:t.qty,buy:t.buy,sell:t.sell,gross:t.gross,fee:t.fee,pnl:t.pnl,why:t.why}))}
  })
  const out={rule:'logistic configuration 88 (profit model, 60-minute clock exit, 5% entry cap, liquidity guard, top 30% of validation scores)',
    frozenSha256:rule.hash,kind:replicate?'replication of published dates (not evidence)':'forward',from,to,generated:new Date(now).toISOString(),
    universe:rule.universe.length,evaluation:replicate?null:evaluate(books,sessions),
    books:books.map(({trades,...b})=>b),trades:books.flatMap(b=>b.trades.map(t=>({book:b.group,...t})))}
  if(write){
    const dir=new URL(replicate?'replication/':'results/',here)
    fs.mkdirSync(dir,{recursive:true})
    fs.writeFileSync(new URL('summary.json',dir),JSON.stringify({...out,trades:undefined},null,1)+'\n')
    const cols=['book','date','symbol','entry','exit','qty','buy','sell','gross','fee','pnl','why']
    fs.writeFileSync(new URL('ledger.csv',dir),[cols.join(','),...out.trades.map(t=>cols.map(c=>t[c]).join(','))].join('\n')+'\n')
  }
  return out
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [cmd,...rest]=process.argv.slice(2),o={}
  for(let i=0;i<rest.length;i++)if(rest[i].startsWith('--'))o[rest[i].slice(2)]=rest[i+1]?.startsWith('--')||rest[i+1]===undefined?true:rest[++i]
  if(cmd==='collect')await collect()
  else if(cmd==='run'){
    const r=run({from:o.from??START,to:o.to,replicate:!!o.replicate})
    console.table(Object.fromEntries(r.books.map(b=>[b.group,{trades:b.stats.n,net:b.stats.net,fees:b.stats.fees,withoutBest:b.stats.withoutBest,stress:b.stress.net,random:b.stats.randomNet,halt:b.stats.halt}])))
    console.log(JSON.stringify(r.evaluation,null,1)??r.kind)
  }else console.log('Use: collect | run [--from D --to D --replicate]')
}
