import fs from 'node:fs'
import {root,read} from './prediction-data.mjs'
import {calendar,decode} from './hourly.mjs'
import {get,foldOf,write} from './penny-panel.mjs'
import {fitPayoff,probability} from './logistic-refit.mjs'
import {fill,exits,slip} from './logistic-fill.mjs'
import {ranked,replay} from './logistic-timing.mjs'

const hour=3600000
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length
const sources=['hourly','short-hourly']
const allowed=new Set(get('symbols').map(s=>s.k))
export function chronological(){
  const windows=new Map(),seen=new Set(),eligibleTickers=new Set()
  const dates=calendar.filter(d=>!d.early&&d.date<='2026-09-24')
  for(const source of sources){
    const keys=Object.values(read(source+'/universe.json')).flat()
    for(const k of keys){
      const path=source+'/'+k+'.json'
      if(!allowed.has(k)||!fs.existsSync(new URL(path,root)))continue
      if(seen.has(k))throw Error('Duplicate ticker')
      seen.add(k)
      const bars=decode(read(path),{rawVolume:true})
      const history=new Map()
      for(const day of dates){
        const session=Array.from({length:7},(_,i)=>bars.get(day.open+i*hour))
        for(const i of [2,3,4]){
          const b=session[i-2],entry=session[i],exit=session[i+1]
          const prior=history.get(i)??[]
          if(b&&session[0]&&b.c>=1&&b.c<5&&b.v*b.c>=250000&&b.h/b.l-1<=.1&&day.date>='2025-01-02'){
            const ts=day.open+i*hour,p=b.c,volume=b.v,ret=p/b.o-1,range=b.h/b.l-1
            const slotHistory=prior.slice(-10)
            const x=[Math.log(p),Math.log(p*volume),volume/session[0].v,ret,Math.abs(ret),p/session[0].o-1,
              session[0].c/session[0].o-1,range,b.h===b.l?.5:(p-b.l)/(b.h-b.l),i,
              slotHistory.length?mean(slotHistory):0,slotHistory.length,
              ret/(range+.001),Math.abs(ret)/(range+.001)]
            // Place the known hourly opens on a 5-minute grid only for the
            // shared clock exit. There are no artificial intermediate prices.
            const quotes=[]
            for(let j=i;j<session.length;j++){
              const q=session[j]
              quotes[(j-i)*12]=q?[q.o,q.h,q.l,q.v]:null
            }
            const r={k,ts,p,volume,x,fold:foldOf(k),quotes,remaining:12*(7-i)}
            if(!windows.has(ts))windows.set(ts,{ts,date:day.date,rows:[]})
            windows.get(ts).rows.push(r)
            eligibleTickers.add(k)
          }
          if(entry&&exit){
            prior.push(Math.min(.1,Math.max(-.1,exit.o/entry.o-1)))
            history.set(i,prior)
          }
        }
      }
    }
  }
  const data=[...windows.values()].sort((a,b)=>a.ts-b.ts)
  console.log('Universe',seen.size,eligibleTickers.size)
  return {data,files:seen.size,eligible:eligibleTickers.size}
}

function run(){
  const {data,files,eligible}=chronological()
  const results=[]
  for(const fold of [0,1,2,3]){
    const split=(from,to,test)=>data.filter(w=>w.date>=from&&w.date<=to).map(w=>({...w,rows:w.rows.filter(r=>(r.fold===fold)===test)}))
    const train=split('2025-01-02','2025-09-30',false)
    const validation=split('2025-10-01','2025-12-31',false)
    const test=split('2026-01-01','2026-09-24',true)
    const fit=[]
    const spec={entry:'wide',index:2,model:'profit',guard:false}
    for(const w of train)for(const r of w.rows){
      const t=fill(r,'wide',exits[2])
      if(t&&!t.unresolved)fit.push({x:extra(r),y:t.pnl/(t.qty*t.buy)})
    }
    const m=fitPayoff(fit).profit
    for(const w of [...validation,...test])for(const r of w.rows)r.scores={profit:probability(m,r,extra(r))}
    const scores=ranked(validation,spec).map(w=>w.value).sort((a,b)=>a-b)
    spec.cut=scores[Math.floor(.7*scores.length)]
    if(!Number.isFinite(spec.cut))throw Error('No validation cutoff')
    const ranks=ranked(test,spec)
    const {stats,trades}=replay(ranks,spec,{compare:true})
    const stress=replay(ranks,spec,{stress:true}).stats
    // Only this test's time period, not the five-minute study's split.
    for(const s of [stats,stress]){delete s.first;delete s.second;delete s.hits;delete s.expectedHits;delete s.scored}
    const months={}
    for(const t of trades)months[t.date.slice(0,7)]=(months[t.date.slice(0,7)]??0)+t.pnl
    results.push({fold,spec,fit:fit.length,stats,trades,stress,months})
    console.log(fold,fit.length,spec.cut,stats.n,stats.net,stats.halt,stats.randomNet,stress.net)
  }
  write('logistic-long',{files,eligible,results})
}
function extra(r){
  const cost=(.0102+2*slip(r.p))/r.p,range=r.x[7],trend=r.x[3]
  return [...r.x,Math.log(cost),cost/(.005+range),Math.max(0,trend),trend/(.005+range),range*range]
}
if(import.meta.main)run()
