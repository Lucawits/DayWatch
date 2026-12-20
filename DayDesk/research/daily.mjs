import fs from 'node:fs'
import {decode} from './hourly.mjs'

const dir=new URL('../.automation/daily/',import.meta.url)
const read=f=>JSON.parse(fs.readFileSync(new URL(f,dir)))
const save=(f,x)=>fs.writeFileSync(new URL(f,dir),JSON.stringify(x,null,2))
const avg=a=>a.reduce((s,v)=>s+v,0)/a.length
const round=x=>Math.round(100*x)/100
const ymd=ms=>new Date(ms).toISOString().slice(0,10)
const groupDates={train:['2018-01-01','2021-12-31'],validation:['2022-01-01','2023-12-31'],test:['2024-01-01','2026-12-18']}

export function historyFeatures(h,market,min=4,max=500){
  const prior=h.at(-1)
  if(h.length<60||!prior||prior.c<min||prior.c>=max)return
  if(h.some(b=>!b))return
  const prior20=h.slice(-20)
  const liq=avg(prior20.map(b=>b.c*b.v))
  const range=avg(prior20.map(b=>b.h/b.l-1))
  if(liq<15000000||range<.008||range>.1||prior.c*prior.v<5000000)return
  const ratio=n=>(prior.c/prior.factor)/(h.at(-n-1).c/h.at(-n-1).factor)-1
  const week=ratio(5),month=ratio(20),trend=ratio(59)
  return {week,month,trend,range,liq,market,price:prior.c,move:ratio(1),relativeRange:(prior.h/prior.l-1)/range,
    streak:h.slice(-3).every(b=>b.o>b.c),intra:avg(prior20.map(b=>b.c/b.o-1))}
}

export function load(stage,dates=groupDates[stage],{source=dir,min=4,max=500}={}){
  const [from,to]=dates
  const spy=[...decode(read('SPY.json'))].reverse().filter(([t])=>ymd(t)<=to)
  const days=spy.map(([t],i)=>({date:ymd(t),rows:[],market:i>=200?{
    up:spy[i-1][1].c>avg(spy.slice(i-200,i).map(r=>r[1].c)),
    week:spy[i-1][1].c/spy[i-6][1].c-1
  }:null}))
  const groups=JSON.parse(fs.readFileSync(new URL('universe.json',source)))
  const all=Object.values(groups).flat()
  if(new Set(all).size!==all.length)throw Error('Overlapping stocks')
  const keys=stage==='sentiment'?all:groups[stage]
  let files=0,matched=0
  for(const k of keys){
    if(!fs.existsSync(new URL(k+'.json',source)))continue
    const tape=JSON.parse(fs.readFileSync(new URL(k+'.json',source)))
    if(tape.symbol!==k)throw Error('Ticker mismatch')
    files++
    const bars=new Map([...decode(tape)].map(([ms,b])=>[ymd(ms),b]))
    const splitDates=new Set(tape.splits.map(s=>ymd(s.date*1000)))
    const h=[]
    let qualified=false
    for(const d of days){
      const bar=bars.get(d.date)
      // Never place a standing price order across a split.
      if(d.date>=from&&d.market&&!splitDates.has(d.date)){
        const x=historyFeatures(h,d.market,min,max)
        if(x){
          const prior=h.at(-1),prev=h.at(-2)
          const restricted=prior.l/prior.factor<=.9*prev.c/prev.factor||
            !bar||bar.o/bar.factor<=.9*prior.c/prior.factor
          d.rows.push({x,bar,k,restricted})
          qualified=true
        }
      }
      h.push(bar)
      if(h.length>60)h.shift()
    }
    if(qualified)matched++
  }
  const active=days.filter(d=>d.date>=from&&d.market)
  if(active.length<(stage==='sentiment'?100:400))throw Error('Insufficient sessions')
  return {info:{files,matched,days:active.length,first:active[0].date,last:active.at(-1).date},days:active}
}

// Orders are ranked the night before. Unfilled bids are never replaced
// using other opportunities identified from the same day's prices.
export const dailyRules={
  bullish:x=>x.attention??null,
  bearish:x=>x.attention==null?null:-x.attention,
  liquid:x=>Math.log(x.liq),
  slowTrend:x=>x.trend>.05?x.trend/x.range:null,
  spring:x=>x.month>0&&x.week<0?-x.week/x.range:null,
  oversold:x=>x.week<-.05?-x.week/x.range:null,
  flush:x=>x.move<0&&x.relativeRange>1.5?-x.move*x.relativeRange:null,
  quietLeader:x=>x.month>.03&&x.relativeRange<.75?x.month/x.range:null,
  persistent:x=>x.intra>.001?x.intra/x.range:null,
  countertrend:x=>x.intra<-.001?-x.intra/x.range:null,
  selloff:x=>x.streak&&x.week<0?-x.week/x.range:null,
  relative:x=>x.market.week<0&&x.week>0?x.week/x.range:null,
  lagging:x=>x.market.week>0&&x.week<-.02?-x.week/x.range:null
}

export function bid({x,bar,k},depth,stress=false,openingOnly=false,target=0){
  const limit=Math.floor(x.price*(1-depth*x.range)*100)/100
  const qty=Math.floor(Math.min(1000,x.liq*.0001)/limit)
  if(qty<=0||limit<1)return null
  if(!bar)return {missing:true}
  // Require penetration beyond the resting limit. Even when price gaps
  // below it, use at most the limit, with adverse execution on both legs.
  const slip=stress?.0015:.0005
  if(openingOnly?bar.o*(1+slip)>limit:bar.l>limit*(1-(stress?.003:.001)))return null
  const entry=Math.min(limit,Math.ceil(bar.o*(1+slip)*100)/100)
  const stopped=bar.l<=entry*.975
  // Targets are allowed only after an opening fill. Stop takes precedence
  // when the sequence of intraday highs and lows cannot be established.
  const hit=openingOnly&&target>0&&bar.h>=entry*(1+target+slip)
  const exit=Math.floor((stopped?entry*.975:hit?entry*(1+target):bar.c)*(1-slip)*100)/100
  // Fixed research cost assumption throughout the decade.
  const fees=2*Math.max(1,.005*qty)+.0003*qty+.00003*qty*exit
  return {k,qty,entry,exit,stopped,pnl:round(qty*(exit-entry)-fees)}
}

export function replay(days,spec,stress=false){
  const trades=[],ledger=[],symbols=new Set()
  let balance=10000,peak=balance,dd=0,missing=0,orders=0
  for(const {date,rows,market} of days){
    const start=balance
    if(!spec.bull||market.up){
      const entries=rows.map(row=>({row,score:dailyRules[spec.rule](row.x)}))
        .filter(r=>Number.isFinite(r.score)).sort((a,b)=>b.score-a.score||a.row.k.localeCompare(b.row.k)).slice(0,2)
      for(const {row} of entries){
        orders++
        const t=bid(row,spec.social?-.05/row.x.range:spec.depth,stress,spec.openingOnly,spec.target)
        if(!t)continue
        if(t.missing){missing++;continue}
        balance=round(balance+t.pnl)
        trades.push({...t,date})
        symbols.add(t.k)
      }
    }
    ledger.push({date,net:round(balance-start)})
    peak=Math.max(peak,balance)
    dd=Math.max(dd,100*(1-balance/peak))
    if(dd>=5)break
  }
  const wins=trades.filter(t=>t.pnl>0).length
  const years={}
  for(const {date,net} of ledger)years[date.slice(0,4)]=round((years[date.slice(0,4)]??0)+net)
  return {summary:{trades:trades.length,orders,missing,days:ledger.length,symbols:symbols.size,
    net:round(balance-10000),dd:round(dd),halted:dd>=5,wins,winPct:trades.length?round(100*wins/trades.length):null,
    years,positiveDays:ledger.filter(d=>d.net>0).length,negativeDays:ledger.filter(d=>d.net<0).length},trades,ledger}
}

function develop(){
  const a=load('train'),b=load('validation')
  const results=[]
  for(const rule of Object.keys(dailyRules).filter(k=>!['bullish','bearish'].includes(k)))for(const bull of [false,true])for(const openingOnly of [false,true])for(const depth of (openingOnly?[0,.15,.3,.5]:[.5,1,1.5]))for(const target of (openingOnly?[0,.01,.025,.05]:[0])){
    const spec={rule,bull,depth,openingOnly,target}
    const train=replay(a.days,spec).summary,validation=replay(b.days,spec).summary
    const score=train.trades>=80&&validation.trades>=40&&!train.halted&&!validation.halted?
      Math.min(train.net/train.days,validation.net/validation.days)-.1*Math.max(train.dd,validation.dd):null
    results.push({spec,train,validation,score})
  }
  const complete=results.filter(r=>r.score!==null).sort((a,b)=>b.score-a.score)
  console.log(a.info,b.info,results.length,complete.length,complete.filter(r=>r.train.net>0&&r.validation.net>0).length,complete[0])
  save('selection.json',{train:a.info,validation:b.info,spec:complete[0]?.spec,results})
}
function test(){
  const {spec}=read('selection.json')
  if(!spec)throw Error('No eligible finalist')
  const d=load('test')
  const run=replay(d.days,spec),stressed=replay(d.days,spec,true).summary
  const {summary:s}=run
  const withoutBest=round(s.net-Math.max(0,...run.trades.map(t=>t.pnl)))
  const consistent=s.trades>=100&&!s.halted&&!s.missing&&Object.values(s.years).every(n=>n>0)
    &&stressed.net>0&&!stressed.halted&&withoutBest>0
  console.log(spec,d.info,s,stressed,withoutBest,consistent)
  save('test.json',{spec,sample:d.info,...run,stressed,withoutBest,consistent})
}
export function sentimentAt(counts,k,date){
  let up=0,down=0
  for(const lag of [2,3,4]){
    const pair=counts[ymd(Date.parse(date)-lag*86400000)+' '+k]
    if(pair){up+=pair[0];down+=pair[1]}
  }
  return up+down>=5?(up-down)/(up+down+10):null
}
function sentiment(){
  const {info,counts}=read('sentiment.json')
  const d=load('sentiment',['2018-08-01','2019-03-31'])
  let observations=0
  for(const day of d.days)for(const row of day.rows){
    row.x.attention=sentimentAt(counts,row.k,day.date)
    if(row.x.attention!==null)observations++
  }
  const results=['bullish','bearish'].map(rule=>{
    // Near-marketable prior-close +5% opening limit. Apply the same costs
    // and loss controls to both sides of the attention comparison.
    const spec={rule,openingOnly:true,bull:false,depth:0,social:true}
    return {rule,...replay(d.days,spec).summary}
  })
  console.log(info,d.info,observations,results)
  save('sentiment-test.json',{info,sample:d.info,observations,results})
}

if(import.meta.main){
  if(process.argv[2]==='develop')develop()
  else if(process.argv[2]==='test')test()
  else if(process.argv[2]==='sentiment')sentiment()
  else throw Error('Choose develop, test or sentiment')
}
