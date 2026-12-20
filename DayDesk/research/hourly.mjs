import fs from 'node:fs'
import { tradingDays } from '../quant/src/calendar.mjs'

export const dir=new URL('../.automation/hourly/',import.meta.url)
export const read=f=>JSON.parse(fs.readFileSync(new URL(f,dir)))
export const save=(f,x)=>fs.writeFileSync(new URL(f,dir),JSON.stringify(x,null,2))
const hour=3600000
export const calendar=tradingDays('2024-12-19','2026-12-18')
const mean=v=>v.reduce((a,b)=>a+b,0)/v.length
export function reddit(){
  const mentions=new Map()
  for(const name of ['wallstreetbets','stocks','stockmarket','investing','options','pennystocks','shortsqueeze']){
    const [header,...rows]=fs.readFileSync(new URL(name+'.csv',dir),'utf8').trim().split(/\r?\n/)
    const dates=header.split(',').slice(2,-1).map(s=>{
      const [m,d,y]=s.split('/').map(Number)
      return Date.UTC(2000+y,m-1,d)
    })
    for(const row of rows){
      const [ticker,,...values]=row.split(',')
      if(!mentions.has(ticker))mentions.set(ticker,new Map())
      const counts=mentions.get(ticker)
      dates.forEach((date,i)=>counts.set(date,(counts.get(date)||0)+Number(values[i])))
    }
  }
  return mentions
}
export function priorAttention(counts,date){
  if(!counts)return null
  // One entire extra calendar day embargo, independent of forum timezone.
  const day=Date.parse(date)-2*86400000
  const history=Array.from({length:15},(_,i)=>counts.get(day-i*86400000))
  if(!history.every(Number.isFinite))return null
  return {mentions:history[0],ratio:(history[0]+1)/(1+mean(history.slice(1)))}
}

export function decode(tape,{rawVolume=false,includeIndicative=false}={}){
  const bars=new Map()
  const splits=tape.splits.slice().sort((a,b)=>b.date-a.date)
  let factor=1,p=0
  for(let i=tape.bars.length-1;i>=0;i--){
    const [seconds,o,h,l,c,v]=tape.bars[i]
    while(p<splits.length&&splits[p].date>seconds){
      const s=splits[p++]
      factor*=s.numerator/s.denominator
    }
    if(![o,h,l,c].every(x=>Number.isFinite(x)&&x>0)||l>Math.min(o,c)||h<Math.max(o,c))continue
    if(!(Number.isFinite(v)&&v>0)&&!(includeIndicative&&v===0))continue
    // Use the price scale that applied on the trade date. All predictive
    // cross-day price differences below are ratios of adjusted prices.
    bars.set(seconds*1000,{o:o*factor,h:h*factor,l:l*factor,c:c*factor,v:rawVolume?v:v/factor,factor})
  }
  return bars
}

function summarize(bars,s){
  const rows=[]
  for(let t=s.open;t<s.close;t+=hour){
    const b=bars.get(t)
    if(b)rows.push(b)
  }
  if(rows.length<3)return null
  const last=bars.get(s.open+Math.floor((s.close-s.open-1)/hour)*hour)
  const first=bars.get(s.open)
  if(!first||!last)return null
  return {close:last.c/last.factor,price:last.c,move:last.c/first.o-1,
    range:Math.max(...rows.map(b=>b.h))/Math.min(...rows.map(b=>b.l))-1,
    liquidity:rows.reduce((n,b)=>n+b.c*b.v,0),startVol:first.v*first.factor}
}

export function inputs(history,observed,priorAttentionValue){
  const p=history.at(-1),prev=history.at(-2),week=history.at(-6),month=history.at(-21)
  if(!p||!prev||!week||!month||history.length<21||history.some(d=>!d))return
  const average=mean(history.map(b=>b.liquidity))
  const normalRange=mean(history.map(b=>b.range))
  if(!normalRange||average<3000000||p.liquidity<1500000)return
  const yesterday=p.close/prev.close-1
  const gap=observed?observed.o/observed.factor/p.close-1:0
  const move=observed?observed.c/observed.o-1:0
  const volume=observed?observed.v*observed.factor/mean(history.map(b=>b.startVol)):p.liquidity/average
  const price=observed?observed.c:p.price
  return {price,liquidity:average,normalRange,yesterday,week:p.close/week.close-1,month:p.close/month.close-1,
    priorMove:p.move,range:p.range/normalRange,gap,move,volume,attention:priorAttentionValue}
}

export function load(keys,from,to,{mentions,min=1,max=10,source=dir,shortStudy=false}={}){
  const days=calendar.filter(s=>s.date>=from&&s.date<=to).map(s=>({...s,rows:[[],[]]}))
  const index=new Map(days.map(d=>[d.date,d]))
  const matched=new Set()
  let files=0,barsRead=0
  for(const k of keys){
    const f=k+'.json'
    if(!fs.existsSync(new URL(f,source)))continue
    const tape=JSON.parse(fs.readFileSync(new URL(f,source)))
    if(tape.symbol!==k)throw Error('Unexpected symbol')
    files++
    // The hourly feed supplies contemporaneous share counts even when
    // historical prices have been rescaled after a reverse split.
    const bars=decode(tape,{rawVolume:shortStudy})
    const indicative=shortStudy?decode(tape,{rawVolume:true,includeIndicative:true}):null
    const dailyURL=new URL('fallback-'+k+'.json',source)
    const fallback=shortStudy&&fs.existsSync(dailyURL)?decode(JSON.parse(fs.readFileSync(dailyURL))):null
    const history=[]
    let previousClose,previousTrigger=true
    for(const s of calendar){
      if(s.date>to)break
      const day=index.get(s.date)
      if(day&&!s.early){
        const attention=priorAttention(mentions?.get(k),s.date)
        for(const slot of [0,1]){
          // Opening auction decision uses only previous sessions. The late
          // decision sees 09:30-10:30, waits an hour, then trades at 11:30.
          const first=slot?bars.get(s.open):null
          if(slot&&!first)continue
          const x=inputs(history,first,attention)
          if(!x||x.price<min||x.price>=max)continue
          const entryTime=s.open+slot*2*hour
          const endTime=s.close-hour/2
          const path=[]
          for(let t=entryTime;t<endTime;t+=hour)path.push((indicative??bars).get(t))
          matched.add(k)
          const restricted=shortStudy&&(previousTrigger||!previousClose||
            [bars.get(s.open),bars.get(s.open+hour),bars.get(entryTime)].some((b,i)=>
              !b||(i===2?b.o:b.l)/b.factor<=.9*previousClose))
          day.rows[slot].push({k,x,restricted,dayClose:fallback?.get(s.open)?.c,entryTime,entry:bars.get(entryTime),exit:bars.get(entryTime+hour),path,endTime,last:bars.get(endTime)})
        }
      }
      if(shortStudy){
        previousTrigger=!previousClose
        for(let t=s.open;t<s.close;t+=hour){
          const b=bars.get(t)
          if(!b||b.l/b.factor<=.9*previousClose)previousTrigger=true
        }
        const end=bars.get(s.close-hour/2)
        previousClose=end?end.c/end.factor:undefined
      }
      if(!s.early)history.push(summarize(bars,s))
      if(history.length>21)history.shift()
      for(let t=s.open;t<s.close;t+=hour)if(bars.has(t))barsRead++
    }
  }
  for(const d of days)for(const rs of d.rows){
    const breadth=rs.filter(r=>r.x.move>0).length/rs.length
    const median=rs.map(r=>r.x.move).sort((a,b)=>a-b)[Math.floor(rs.length/2)]
    for(const r of rs)Object.assign(r.x,{breadth,median})
  }
  return {days,files,matched:matched.size,barsRead}
}
