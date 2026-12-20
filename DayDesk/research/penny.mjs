import fs from 'node:fs'
import {decode,calendar} from './hourly.mjs'
import {CostModel} from '../quant/src/costs.mjs'

const patientStudy=process.argv.includes('--patient')
const folder=new URL(patientStudy?'../.automation/patient/':'../.automation/penny/',import.meta.url)
const interval=300000
const costs=new CostModel()
const cents=n=>Math.round(n*100)/100
const dates=calendar.filter(s=>s.date>='2026-09-25'&&s.date<='2026-12-18')
const inRange=p=>p>=.1&&p<5
const fee=(n,buy,sell,t)=>costs.fees('buy',n,buy,t)+costs.fees('sell',n,sell,t)
const tick=p=>p>=1?.01:.0001
const roundUp=(n,step)=>Math.ceil(n/step-1e-8)*step
const roundDown=(n,step)=>Math.floor(n/step+1e-8)*step

// Select using completed bars only. Later bars are accessed solely by the
// execution simulator after ranking and choosing at most one candidate.
export function classify(bars,i,mean){
  const current=bars[i],previous=bars[i-1],recent=bars.slice(i-6,i)
  if(!inRange(current.c)||recent.some(b=>!b?.v)||current.c*current.v<150000)return []
  const average=recent.reduce((s,b)=>s+b.v,0)/6
  const volume=current.v/average
  if(volume<1||average*current.c<80000)return []
  const high=Math.max(...recent.map(b=>b.h))
  const out=[]
  if(current.c>high&&current.c>mean&&volume>1.5)out.push(['breakout',volume*(current.c/high-1)])
  if(current.c>previous.h&&current.c>current.o&&current.c<mean*.99)out.push(['bounce',volume*(1-current.c/mean)])
  if(current.c<previous.l&&current.c<current.o&&current.c>mean*1.01)out.push(['fade',volume*(current.c/mean-1)])
  return out
}
function prepare(keys){
  let files=0
  const eligible=new Set()
  const days=dates.map(s=>({...s,events:[]}))
  for(const k of keys){
    const url=new URL(k+'.json',folder)
    if(!fs.existsSync(url))continue
    const tape=JSON.parse(fs.readFileSync(url))
    if(tape.symbol!==k)throw Error('Ticker mismatch')
    files++
    const barsByTime=decode(tape,{rawVolume:true})
    let previousClose,priorRestriction=true
    for(const day of days){
      const bars=Array.from({length:(day.close-day.open)/interval},(_,i)=>barsByTime.get(day.open+i*interval))
      let turnover=0,shares=0,triggered=false
      for(let i=0;i<bars.length;i++){
        const b=bars[i]
        if(!b)continue
        if(previousClose&&b.l/b.factor<=previousClose*.9)triggered=true
        if(inRange(b.c))eligible.add(k)
        shares+=b.v
        turnover+=b.v*(b.h+b.l+b.c)/3
        if(i<6||i>=bars.length-7||turnover<1000000)continue
        for(const [rule,score] of classify(bars,i,turnover/shares)){
          day.events.push({rule,score,k,i,bars,time:day.open+(i+1)*interval,
            restricted:!previousClose||priorRestriction||triggered,previousClose})
        }
      }
      const last=bars.at(-1)
      priorRestriction=triggered||!previousClose||!last
      previousClose=last?last.c/last.factor:null
    }
  }
  for(const day of days)day.events.sort((a,b)=>a.i-b.i||b.score-a.score||a.k.localeCompare(b.k))
  if(files<keys.length*.95)throw Error('Incomplete price download')
  return {days,files,eligible:eligible.size}
}

export function order(e,balance,goal,stress=false,patient=false){
  const short=e.rule==='fade',b=e.bars[e.i],first=e.bars[e.i+1]
  if(!first||!inRange(first.o)||(!patient&&Math.abs(first.o/b.c-1)>.005))return null
  if(patient&&b.c<2)return null
  if(short&&(e.restricted||first.o/first.factor<=.9*e.previousClose))return null
  const slip=p=>Math.max(p*.0005,tick(p)/4)*(stress?3:1)
  const adverse=(p,buy)=>buy?roundUp(p+slip(p),.0001):roundDown(p-slip(p),.0001)
  // One-bar resting bid/offer. Require a trade beyond the limit and
  // defer profit taking until a later bar because OHLC cannot sequence fills.
  let price=adverse(first.o,!short)
  if(patient){
    price=short?roundUp(b.c*1.005,tick(b.c)):roundDown(b.c*.995,tick(b.c))
    if(short?first.h<price+slip(price):first.l>price-slip(price))return null
  }
  if(!inRange(price))return null
  const qty=Math.floor(Math.min(balance*(patient?.06:.1)/Math.max(price,short?2.5:0),b.v*.005))
  if(qty<1||(patient&&first.v<qty))return null
  const loan=short?qty*((stress?.02:.005)+price*(stress?1:.3)/360):0
  const charges=p=>loan+fee(qty,short?p:price,short?price:p,e.time)
  const sign=short?-1:1
  // Solve for the smallest profit-taking limit that covers estimated
  // fees, borrow and the desired gain. Skip impractical cost hurdles.
  const targetAt=returnRate=>{
    let p=price
    for(let j=0;j<3;j++){
      const raw=price+sign*(returnRate*price+charges(p)/qty)
      p=short?roundDown(raw,tick(raw)):roundUp(raw,tick(raw))
    }
    return p
  }
  const target=targetAt(goal)
  if(target<=0||Math.abs(target/price-1)>.025)return null
  const stop=price*(1-sign*(patient?.005:.008))
  const finish=(exit,end,reason,rawExit=exit)=>{
    const total=charges(exit)
    // Attribute costs for the same fills, without changing which signals
    // executed. The forward mark is diagnostic only. Never use it to trade.
    const reference=patient?price:first.o
    const horizon=e.bars[e.i+5]?.o
    const holdMove=horizon?cents(100*sign*(horizon/reference-1)):null
    const priceMove=cents(qty*sign*(rawExit-reference))
    const friction=cents(priceMove-qty*sign*(exit-price))
    return {k:e.k,price:+price.toFixed(4),qty,exit:+exit.toFixed(4),reason,holdMove,priceMove,friction,
      entered:e.time,end,fee:cents(total),pnl:cents(qty*sign*(exit-price)-total),balanceBefore:balance}
  }
  let gap=false
  for(let j=e.i+1;j<e.bars.length;j++){
    const bar=e.bars[j]
    if(!bar){gap=true;continue}
    const ts=e.time+(j-e.i-1)*interval
    if(gap||j>=e.i+5)return finish(adverse(bar.o,short),ts,gap?'After gap':'Time',bar.o)
    // The stop takes priority when both limits could have been touched.
    const stopped=short?bar.h>=stop:bar.l<=stop
    if(stopped){
      const raw=short?Math.max(stop,bar.o):Math.min(stop,bar.o)
      return finish(adverse(raw,short),ts+interval,'Stop',raw)
    }
    // Require penetration; a mere touch cannot establish a limit fill.
    if((!patient||j>e.i+1)&&(short?bar.l<=target-slip(target):bar.h>=target+slip(target))&&bar.v>=qty){
      return finish(target,ts+interval,'Target')
    }
  }
  return {unresolved:e.k}
}

export function replay(days,rule,goal,{stress=false,fixed=false,patient=false}={}){
  const trades=[],ledger=[]
  let cash=10000,peak=cash,dd=0,reason=null
  for(const day of days){
    const start=cash
    let busy=0,lastAttempt=0
    const cooldown=new Map()
    for(const e of day.events){
      if(e.rule!==rule||e.time<=busy||e.time===lastAttempt||e.time<(cooldown.get(e.k)??0))continue
      lastAttempt=e.time
      const t=order(e,fixed?10000:cash,goal,stress,patient)
      if(!t)continue
      if(t.unresolved){reason='Missing exit for '+t.unresolved;break}
      trades.push({...t,date:day.date})
      busy=t.end
      cooldown.set(e.k,t.end+1800000)
      cash=cents(cash+t.pnl)
      peak=Math.max(peak,cash)
      dd=Math.max(dd,100*(1-cash/peak))
      if(dd>=5){reason='5% drawdown';break}
      if(patient||cash<=start*.99)break
    }
    ledger.push({date:day.date,net:cents(cash-start),cash})
    if(reason)break
  }
  const wins=trades.filter(t=>t.pnl>0),losses=trades.filter(t=>t.pnl<0)
  const avg=ts=>ts.length?cents(ts.reduce((s,t)=>s+t.pnl,0)/ts.length):null
  const summary={rule,goal,trades:trades.length,wins:wins.length,avgWin:avg(wins),avgLoss:avg(losses),
    targets:trades.filter(t=>t.reason==='Target').length,gaps:trades.filter(t=>t.reason==='After gap').length,
    winPct:trades.length?cents(wins.length*100/trades.length):null,fees:cents(trades.reduce((s,t)=>s+t.fee,0)),
    symbols:new Set(trades.map(t=>t.k)).size,days:ledger.length,last:ledger.at(-1).date,
    positiveDays:ledger.filter(d=>d.net>0).length,dd:cents(dd),net:cents(cash-10000),cash,reason}
  return {summary,ledger,trades}
}

if(import.meta.main){
  const groups=JSON.parse(fs.readFileSync(new URL('universe.json',folder)))
  const keys=Object.values(groups).flat()
  const prior=new Set(['hourly','daily','short-hourly','short-daily'].flatMap(f=>Object.values(JSON.parse(fs.readFileSync(new URL('../'+f+'/universe.json',folder)))).flat()))
  if(patientStudy)for(const k of Object.values(JSON.parse(fs.readFileSync(new URL('../penny/universe.json',folder)))).flat())prior.add(k)
  if(keys.some(k=>prior.has(k))||keys.length!==new Set(keys).size)throw Error('Repeated symbol')
  const results=[]
  for(const [group,list] of Object.entries(groups)){
    const {days,files,eligible}=prepare(list)
    console.log(group,files,eligible,days[0].date,days.at(-1).date)
    for(const rule of ['breakout','bounce','fade'])for(const goal of [.002,.005]){
      const result=replay(days,rule,goal,{patient:patientStudy})
      const fixed=replay(days,rule,goal,{fixed:true,patient:patientStudy}).summary
      const stress=replay(days,rule,goal,{stress:true,patient:patientStudy}).summary
      const s=result.summary
      console.log(rule,goal,s.trades,s.targets,s.winPct,s.avgWin,s.avgLoss,s.net,s.reason,stress.net,fixed.net)
      results.push({group,files,eligible,from:days[0].date,to:days.at(-1).date,...result,fixed,stress})
    }
  }
  fs.writeFileSync(new URL('outcome.json',folder),JSON.stringify(results))
}
