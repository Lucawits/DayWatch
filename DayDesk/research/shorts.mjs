import fs from 'node:fs'
import {load as hourly} from './hourly.mjs'
import {load as daily,dailyRules} from './daily.mjs'
import {select} from './models.mjs'
import {CostModel} from '../quant/src/costs.mjs'

const root=new URL('../.automation/',import.meta.url)
const read=f=>JSON.parse(fs.readFileSync(new URL(f,root)))
const cents=n=>Math.round(n*100)/100
const fees=new CostModel()
const penny={min:.10,max:5}
const paths=['hourly/under10-test.json','hourly/broad-test.json','daily/test.json']
const series=['Momentum','Rebound','Opening discount']
export function screen(row,spec,max){
  const isDaily=spec.openingOnly, {x}=row
  const unit=isDaily?100:10000
  const limit=isDaily?Math.floor(x.price*(1-spec.depth*x.range)*100)/100:
    Math.min(max-.0001,x.price*1.05)
  if(limit<=0)return null
  // Model at most $1,000 exposure per symbol and reserve at least $2.50
  // per share. Never reinvest short-sale proceeds.
  const dollars=isDaily?x.liq*.0001:x.liquidity*.001/7
  const qty=Math.floor(Math.min(1000/Math.max(2.50,limit),dollars/limit))
  const ref=isDaily?row.bar?.o:row.entry?.o
  if(!qty||!ref)return null
  // Both sides require the same reference buy opportunity. The short sale
  // is a hypothetical conditional fill, not an opening auction order.
  const buy=Math.ceil(ref*1.0005*unit)/unit
  if(ref<spec.minimum||buy>limit||ref>=max)return null
  return {qty,unit,ref}
}
export function fill(row,spec,max,side,stress=false){
  const order=screen(row,spec,max)
  if(!order)return {skip:'unfilled'}
  const short=side==='short'
  if(short&&row.restricted)return {skip:'restricted'}
  const {qty,ref,unit}=order
  const slippage=stress?.0015:.0005
  const buy=n=>Math.ceil(n*(1+slippage)*unit)/unit
  const sell=n=>Math.floor(n*(1-slippage)*unit)/unit
  const price=short?sell(ref):buy(ref)
  if(price<=0||price<spec.minimum||price>=max)return {skip:'unfilled'}
  const stop=price*(short?1.025:.975)
  const bars=spec.openingOnly?[row.bar]:row.path
  let out,stopped=false,indicativeStop=false
  for(const b of bars){
    if(!b)return {unresolved:row.k}
    if(b.v===0){
      // Zero volume never supplies an execution. If the quoted range
      // breaches the stop, defer until an observed open, at least as
      // adverse as the stop itself.
      if(short?b.h>=stop:b.l<=stop)indicativeStop=true
      continue
    }
    if(indicativeStop||(short?b.h>=stop:b.l<=stop)){
      out=short?Math.max(b.o,stop):Math.min(b.o,stop)
      stopped=true
      break
    }
  }
  const closingFallback=!stopped&&!spec.openingOnly&&!row.last&&!!row.dayClose
  if(!stopped){
    out=spec.openingOnly?row.bar.c:row.last?.o??row.dayClose
    if(indicativeStop&&out){out=short?Math.max(stop,out):Math.min(stop,out);stopped=true}
  }
  if(!out)return {unresolved:row.k}
  const exit=short?buy(out):sell(out)
  const sold=short?price:exit
  const charges=spec.openingOnly?2*Math.max(1,.005*qty)+.0003*qty+.00003*qty*sold:
    fees.fees('sell',qty,sold,row.entryTime)+fees.fees('buy',qty,short?exit:price,row.entryTime)
  const loan=short?qty*(price*(stress?1:.30)/360+(price<5?(stress?.02:.005):0)):0
  const gross=qty*(short?ref-out:out-ref)
  const pnl=cents(qty*(short?price-exit:exit-price)-charges-loan)
  return {k:row.k,price,exit,qty,stopped,closingFallback,indicativeStop,gross:cents(gross),charges:cents(charges),loan:cents(loan),pnl}
}
export function rank(days,spec){
  return days.map(day=>{
    let picks
    if(!spec.openingOnly)picks=select(day.rows[spec.slot],spec)
    else if(spec.bull&&!day.market.up)picks=[]
    else picks=day.rows.map(row=>({row,score:dailyRules[spec.rule](row.x)}))
      .filter(p=>Number.isFinite(p.score)).sort((a,b)=>b.score-a.score||a.row.k.localeCompare(b.row.k)).slice(0,2).map(p=>p.row)
    return {date:day.date,picks}
  })
}
export function replay(ranked,spec,max,side,stress=false){
  const trades=[],ledger=[],symbols=new Set(),years={}
  let cash=10000,peak=cash,dd=0,restricted=0,unfilled=0,reason=null
  for(const {date,picks} of ranked){
    const start=cash
    for(const row of picks){
      const t=fill(row,spec,max,side,stress)
      if(t.skip==='restricted'){restricted++;continue}
      if(t.skip){unfilled++;continue}
      if(t.unresolved){reason='Unresolved '+t.unresolved;break}
      trades.push({...t,date})
      symbols.add(t.k)
      cash=cents(cash+t.pnl)
    }
    const net=cents(cash-start)
    ledger.push({date,net})
    const year=date.slice(0,4)
    years[year]=cents((years[year]||0)+net)
    peak=Math.max(peak,cash)
    dd=Math.max(dd,100*(1-cash/peak))
    if(dd>=5&&!reason)reason='Drawdown'
    if(reason)break
  }
  const wins=trades.filter(t=>t.pnl>0).length
  const sum=k=>cents(trades.reduce((s,t)=>s+t[k],0))
  const summary={days:ledger.length,last:ledger.at(-1)?.date,trades:trades.length,symbols:symbols.size,
    gross:sum('gross'),loan:sum('loan'),fees:sum('charges'),net:cents(cash-10000),wins,
    winPct:trades.length?cents(wins*100/trades.length):null,dd:cents(dd),reason,restricted,unfilled,years,
    best:Math.max(0,...trades.map(t=>t.pnl))}
  if(sum('pnl')!==summary.net)throw Error('Ledger does not reconcile')
  return {summary,trades,ledger}
}

function run(dailyStudy){
  const name=dailyStudy?'short-daily':'short-hourly'
  const source=new URL(name+'/',root)
  const groups=read(name+'/universe.json')
  const prior=new Set([...Object.keys(read('../bars.json')),...fs.readdirSync(root).flatMap(f=>f.match(/^(?:history|blind|check)-([A-Z]+)\.json$/)?.slice(1)??[]),
    ...Object.values(read('daily/universe.json')).flat(),...Object.values(read('hourly/universe.json')).flat(),...read('hourly/social.json')])
  if(dailyStudy)for(const k of Object.values(read('short-hourly/universe.json')).flat())prior.add(k)
  for(const k of Object.values(groups).flat()){
    if(prior.has(k))throw Error('Repeated symbol '+k)
    prior.add(k)
  }
  const results=[]
  for(const fold of Object.keys(groups)){
    for(const cheap of [false,true]){
      const min=cheap?penny.min:4,max=cheap?penny.max:500
      const sample=dailyStudy?daily(fold,['2018-01-01','2026-12-18'],{source,min,max}):
        hourly(groups[fold],'2025-02-01','2026-12-18',{source,shortStudy:true,min,max})
      const files=sample.info?.files??sample.files
      if(files<groups[fold].length*.9)throw Error('Incomplete download')
      for(const i of dailyStudy?[2]:[0,1]){
        const spec={...read(paths[i]).spec,minimum:min}
        const ceiling=!cheap&&i===0?10:max
        const days=sample.days.map(d=>dailyStudy?d:{...d,rows:d.rows.map(rs=>rs.filter(r=>r.x.price<ceiling))})
        const ranked=rank(days,spec)
        const short=replay(ranked,spec,ceiling,'short')
        const long=replay(ranked,spec,ceiling,'long')
        const stressed=replay(ranked,spec,ceiling,'short',true)
        const r={name:series[i],spec,fold,cheap,files,from:days[0].date,to:days.at(-1).date,max:ceiling,
          short,long,stressed}
        results.push(r)
        const s=short.summary
        console.log(r.name,fold,cheap?'penny':'original',files,s.trades,s.winPct,s.gross,s.net,s.dd,s.reason,long.summary.net,stressed.summary.net)
      }
    }
  }
  fs.writeFileSync(new URL(name+'/outcome.json',root),JSON.stringify(results))
}
if(import.meta.main)run(process.argv.includes('--daily'))
