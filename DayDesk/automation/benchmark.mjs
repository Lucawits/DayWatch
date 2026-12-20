import fs from 'node:fs'
import {AutomationEngine,normalizeBars,BAR_MS,validateConfig} from './engine.mjs'
import {sessionFor} from '../quant/src/calendar.mjs'

const dir=new URL('../.automation/',import.meta.url)
const independent=process.argv.includes('--independent')
const prefix=independent?'check-':'history-'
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
function run(strategy,period){
  const config=validateConfig({...settings,symbols,strategy},new Set(symbols),'replay')
  const e=new AutomationEngine({config,mode:'replay',session:period[0].session})
  for(const {session,bars} of period){
    if(e.sessionFinished)e.beginSession(session)
    for(const b of bars){
      e.receive(b,b.ts+BAR_MS)
      if(e.halted==='Maximum drawdown reached'&&!e.broker.positions.size)break
    }
    e.finish(session.close)
    if(e.broker.positions.size||e.halted==='Maximum drawdown reached')break
  }
  const daily=e.sessions.map(s=>100*s.pnl/s.startingEquity)
  const result={strategy,days:daily.length,trades:e.broker.closedTrades.length,
    net:+(e.broker.equity-config.capital).toFixed(2),wins:daily.filter(x=>x>0).length,
    mean:daily.reduce((a,b)=>a+b,0)/daily.length,complete:!e.broker.positions.size&&daily.length===period.length&&e.halted!=='Maximum drawdown reached'}
  console.log(period[0].session.date,period.at(-1).session.date,JSON.stringify(result))
  return result
}
const split=Math.floor(days.length/2)
console.log(symbols.length,days.length)
const chosen='recovery'
if(!independent)run(chosen,days.slice(0,split))
const test=independent?days:days.slice(split)
const full=run(chosen,test)
const blocks=Array.from({length:3},(_,i)=>run(chosen,test.slice(Math.floor(i*test.length/3),Math.floor((i+1)*test.length/3))))
console.log('Positive across all test windows:',[full,...blocks].every(r=>r.complete&&r.mean>0))
for(const id of ['orb','continuous'])if(id!==chosen)run(id,test)
