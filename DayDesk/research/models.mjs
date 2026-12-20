import { CostModel } from '../quant/src/costs.mjs'

const clamp=x=>Math.min(4,Math.max(-4,x))
const features=x=>{
  const scale=Math.max(.01,x.normalRange)
  const {yesterday,week,month,priorMove,move,gap,volume,range,price,liquidity}=x
  return [1,yesterday/scale,week/scale,month/scale,priorMove/scale,move/scale,gap/scale,
    Math.log(volume),range-1,Math.log(price/5),Math.log(liquidity/1e7),Math.log(scale/.05),
    Math.abs(yesterday)/scale,Math.abs(move)/scale,Math.abs(gap)/scale,
    clamp(move/scale)*clamp(Math.log(volume)),clamp(gap/scale)*clamp(move/scale),
    clamp(yesterday/scale)*clamp(week/scale),clamp(priorMove/scale)*(range-1)].map(clamp)
}
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0)

// Fit only against earlier, disjoint tickers. No ticker identity or future
// return is supplied to a ranking rule at prediction time.
export function fit(days,slot){
  const examples=days.flatMap(d=>d.rows[slot]).filter(r=>r.entry&&r.exit)
  if(examples.length<100)throw Error('Not enough training rows')
  const n=features(examples[0].x).length
  const a=Array.from({length:n},(_,i)=>Array.from({length:n+1},(_,j)=>i===j?examples.length*.02:0))
  for(const row of examples){
    const f=features(row.x), y=Math.max(-.05,Math.min(.05,row.exit.o/row.entry.o-1))
    for(let i=0;i<n;i++){
      for(let j=0;j<n;j++)a[i][j]+=f[i]*f[j]
      a[i][n]+=f[i]*y
    }
  }
  for(let i=0;i<n;i++){
    const v=a[i][i]
    for(let j=i;j<=n;j++)a[i][j]/=v
    for(let k=0;k<n;k++)if(k!==i){
      const w=a[k][i]
      for(let j=i;j<=n;j++)a[k][j]-=w*a[i][j]
    }
  }
  return a.map(r=>r[n])
}

export const rules={
  // Rank recent losers relative to normal trading range.
  reversal:x=>x.week<-.05?-x.week/x.normalRange:null,
  leaders:x=>x.month>.08&&x.week<0?x.month-x.week:null,
  quiet:x=>x.month>0&&x.range<.75?-x.normalRange:null,
  accumulation:x=>x.volume>=1.5&&x.priorMove>0?x.priorMove*Math.log(x.volume):null,
  liquidation:x=>x.yesterday<-.03&&x.range>1.2?-x.yesterday*x.range:null,
  resilience:x=>x.week<-.03&&x.priorMove>.01?x.priorMove-x.week:null,
  gapRecovery:x=>x.gap<-.015&&x.move>.005?x.move-x.gap:null,
  gapMomentum:x=>x.gap>.01&&x.move>0&&x.volume>1.2?x.move+x.gap:null,
  gapFade:x=>x.gap<-.02&&x.move<0?-x.gap-x.move:null,
  drift:x=>x.move>.01&&x.volume>1.5?x.move*Math.log(x.volume):null,
  firstHourReversal:x=>x.move<-.02&&x.volume>1.2?-x.move/x.normalRange:null,
  breadth:x=>x.breadth>.62&&x.move>0&&x.week>0?x.volume*x.move:null,
  catchup:x=>x.breadth>.6&&x.move<x.median&&x.week>0?(x.median-x.move)/x.normalRange:null,
  defensive:x=>x.breadth<.4&&x.move>.005?x.move/x.normalRange:null,
  capitulation:x=>x.breadth<.35&&x.move<-.015?-x.move/x.normalRange:null,
  compression:x=>x.month>.08&&x.range<1&&x.volume>1.1&&x.move>0?x.volume/x.normalRange:null,
  trendDay:x=>x.gap>0&&x.move>0&&x.week>.03&&x.priorMove>0?x.week/x.normalRange:null,
  recovery:x=>x.week<-.05&&x.volume>1.25&&x.move>0?x.move-x.week:null,
  redditRaw:x=>x.attention?.mentions>=5?x.attention.mentions:null,
  reddit:x=>x.attention?.mentions>=5&&x.attention.ratio>=2?x.attention.ratio:null
}

export function candidates(){
  const out=[]
  for(const slot of [0,1])for(const rule of [...Object.keys(rules).slice(0,slot?11:6),'ridge'])
    for(const count of [1,3])for(const minimum of [1,4])out.push({rule,slot,count,minimum})
  for(const slot of [0,1])for(const rule of Object.keys(rules).slice(0,slot?18:6))
    for(const minimum of [1,4])out.push({rule,slot,count:1,minimum,longer:true})
  return out
}

export function select(rows,spec,weights){
  const score=spec.rule==='ridge'?x=>{
    const alpha=dot(features(x),weights)-.0102/x.price-.001
    return alpha>0?alpha:null
  }:rules[spec.rule]
  if(!score)throw Error('Unrecognized strategy')
  return rows.filter(r=>r.x.price>=spec.minimum).map(r=>({r,score:score(r.x)}))
    .filter(p=>Number.isFinite(p.score))
    .sort((a,b)=>b.score-a.score||a.r.k.localeCompare(b.r.k)).slice(0,spec.count).map(p=>p.r)
}

const cents=x=>Math.round(x*100)/100
export function trade(row,costs,{minimum=1,max=10,cap=1000,longer=false}={}){
  const {entryTime,entry,exit,x,k}=row
  // Limit and quantity are determined before seeing the fill bar.
  const limit=Math.min(max-.0001,x.price*1.05)
  const qty=Math.floor(Math.min(cap/limit,.001*x.liquidity/7/limit))
  if(!qty||!entry)return null
  const price=Math.ceil((entry.o+costs.slip(entry.o,'buy'))*1e4)/1e4
  if(price<minimum||price>limit)return null
  const stop=price*.975
  const sequence=longer?row.path:[entry]
  let raw,exitTime=longer?row.endTime:entryTime+3600000
  for(const [i,b] of sequence.entries()){
    if(!b)return {unresolved:k}
    if(b.l<=stop){
      raw=Math.min(stop,b.o)
      exitTime=entryTime+(i+1)*3600000
      break
    }
  }
  const stopped=raw!==undefined
  if(!stopped)raw=(longer?row.last:exit)?.o
  if(!raw)return {unresolved:k}
  const sale=Math.floor((raw+costs.slip(raw,'sell'))*1e4)/1e4
  const fee=costs.fees('buy',qty,price,entryTime)+costs.fees('sell',qty,sale,exitTime)
  return {k,qty,price,sale,stopped,pnl:cents((sale-price)*qty-fee)}
}

export function simulate(days,spec,weights,{bps=5,max=10,cap=1000,longer=false}={}){
  const costs=new CostModel({slippageBps:bps})
  const ledger=[],trades=[],symbols=new Set()
  let equity=10000,peak=equity,dd=0,reason=null,missed=0
  for(const d of days){
    const picks=select(d.rows[spec.slot],spec,weights)
    const start=equity
    for(const r of picks){
      const t=trade(r,costs,{minimum:spec.minimum,max,cap,longer:spec.longer})
      if(!t){missed++;continue}
      if(t.unresolved){reason='Missing exit for '+t.unresolved;break}
      trades.push({...t,date:d.date})
      symbols.add(t.k)
      equity=cents(equity+t.pnl)
    }
    ledger.push({date:d.date,net:cents(equity-start)})
    peak=Math.max(peak,equity)
    dd=Math.max(dd,100*(1-equity/peak))
    if(dd>=5)reason='5% drawdown'
    if(reason)break
  }
  const wins=trades.filter(t=>t.pnl>0).length
  const summary={days:ledger.length,trades:trades.length,symbols:symbols.size,missed,wins,
    winPct:trades.length?cents(100*wins/trades.length):null,positiveDays:ledger.filter(l=>l.net>0).length,
    negativeDays:ledger.filter(l=>l.net<0).length,net:cents(equity-10000),dd:cents(dd),reason}
  return {summary,ledger,trades}
}
