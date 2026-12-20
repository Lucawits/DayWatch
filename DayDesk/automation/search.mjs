import fs from 'node:fs'
import {AutomationEngine,normalizeBars,BAR_MS,validateConfig} from './engine.mjs'
import {sessionFor} from '../quant/src/calendar.mjs'

const dir=new URL('../.automation/',import.meta.url)
const independent=process.argv.includes('--independent')
const prefix=process.argv.includes('--blind')?'blind-':independent?'check-':'history-'
const files=fs.readdirSync(dir).filter(f=>f.startsWith(prefix)&&f.endsWith('.json'))
const symbols=[], groups=new Map()
for(const file of files){
  const symbol=decodeURIComponent(file.slice(prefix.length,-5))
  symbols.push(symbol)
  for(const b of normalizeBars(symbol,JSON.parse(fs.readFileSync(new URL(file,dir))))){
    const date=new Date(b.ts).toISOString().slice(0,10)
    if(!groups.has(date))groups.set(date,[])
    groups.get(date).push(b)
  }
}
const days=[]
for(const date of [...groups.keys()].sort()){
  const session=sessionFor(date)
  if(!session || session.close>Date.now())continue
  const bars=groups.get(date).filter(b=>b.ts>=session.open&&b.ts+BAR_MS<=session.close)
    .sort((a,b)=>a.ts-b.ts||a.symbol.localeCompare(b.symbol))
  if(bars.length)days.push({session,bars})
}
if(days.length<20)throw Error('Need at least 20 completed sessions')
const settings=JSON.parse(fs.readFileSync(new URL('latest.json',dir))).config
// Compute signals once from completed bars. Only skip symbol-days with no
// signals at all. Positions never carry overnight in a valid run.
const families=['washout','pullback','surge','reclaim','fade','trend']
function prepare(period){
  return period.map(({session,bars})=>{
    const state=new Map(), hits=new Map()
    for(const b of bars){
      const x=state.get(b.symbol)??{v:0,pv:0,h:[]}
      state.set(b.symbol,x)
      const h=x.h
      x.v+=b.volume
      x.pv+=b.volume*(b.high+b.low+b.close)/3
      const prev=h.at(-1)
      h.push(b)
      if(h.length<7||b.ts!==session.open+(h.length-1)*BAR_MS||b.close<settings.minPrice||b.close>=settings.maxPrice||b.close<3||b.volume*b.close<75000||b.ts+BAR_MS>=session.close-1800000)continue
      const mean=x.pv/x.v, dev=b.close/mean-1, recent=h.slice(-7,-1)
      const high=Math.max(...recent.map(t=>t.high)),low=Math.min(...recent.map(t=>t.low))
      const rv=b.volume*6/recent.reduce((n,t)=>n+t.volume,0)
      const strong=b.close>b.open&&b.close>prev.high
      for(const level of [1,2,3]){
        const rules=[
          strong&&dev<-.015*level,
          strong&&dev>0&&prev.low<=mean*1.002&&high>mean*(1+.01*level),
          b.close>high&&dev>0&&rv>level+1,
          prev.close<mean&&b.close>mean&&rv>level,
          b.low<low&&b.close>prev.close&&dev<-.01*level,
          b.close>high&&dev>.01*level&&b.close>h[0].open&&rv>1.5
        ]
        rules.forEach((ok,i)=>{
          if(!ok)return
          const key=families[i]+level
          if(!hits.has(key))hits.set(key,new Set())
          hits.get(key).add(b)
        })
      }
    }
    const streams=new Map()
    for(const [key,set] of hits){
      const active=new Set([...set].map(b=>b.symbol))
      streams.set(key,bars.filter(b=>active.has(b.symbol)))
    }
    return {session,hits,streams}
  })
}
function run(data,key,stopPct,rewardRisk){
  const config=validateConfig({...settings,symbols},new Set(symbols),'replay')
  let signals
  const evaluate=h=>{
    const b=h.at(-1)
    return signals?.has(b)?{stop:Math.floor(b.close*(1-stopPct/100)*10000)/10000,rewardRisk,reason:key}:null
  }
  const e=new AutomationEngine({config,session:data[0].session,mode:'replay',evaluate})
  let dd=0
  for(const {session,hits,streams} of data){
    if(e.sessionFinished)e.beginSession(session)
    signals=hits.get(key)
    for(const b of streams.get(key)??[]){
      e.receive(b,b.ts+BAR_MS)
      dd=Math.max(dd,1-e.broker.equity/e.peakEquity)
      if(e.halted==='Maximum drawdown reached'&&!e.broker.positions.size)break
    }
    e.finish(session.close)
    if(e.broker.positions.size||e.halted==='Maximum drawdown reached')break
  }
  const trades=e.broker.closedTrades,wins=trades.filter(t=>t.pnl>0).length
  return {key,stopPct,rewardRisk,trades:trades.length,wins,rate:+(100*wins/(trades.length||1)).toFixed(2),
    net:+(e.broker.equity-config.capital).toFixed(2),dd:+(100*dd).toFixed(2),positiveDays:e.sessions.filter(s=>s.pnl>0).length,
    days:e.sessions.length,complete:!e.broker.positions.size&&e.sessions.length===data.length&&e.halted!=='Maximum drawdown reached'}
}
const data=prepare(days)
console.log(symbols.length,days.length,days[0].session.date,days.at(-1).session.date)
const args=process.argv.slice(2).filter(x=>!x.startsWith('--'))
if(args.length){
  const [key,d,r]=args
  console.log(run(data,key,+d,+r))
  for(let i=0;i<data.length;i+=20)console.log(run(data.slice(i,i+20),key,+d,+r))
}else{
  const results=[]
  for(const f of families)for(const l of [1,2,3])for(const d of [0.8,1.5,2.5])for(const r of [.1,.15,.2,.25,.5,1,1.5,2,3])
    results.push(run(data,f+l,d,r))
  const eligible=results.filter(x=>x.complete&&x.trades>=30)
  console.log(results.length,eligible.length,eligible.filter(x=>x.net>0).length)
  console.table(eligible.sort((a,b)=>b.net-a.net).slice(0,5))
  console.table(eligible.sort((a,b)=>b.rate-a.rate).slice(0,3))
  fs.writeFileSync(new URL('search-'+prefix+'results.json',dir),JSON.stringify(results))
}
