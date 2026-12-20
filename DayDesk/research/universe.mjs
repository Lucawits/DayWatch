import fs from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {decode} from './hourly.mjs'
import {dates,root,read} from './prediction-data.mjs'
export const directory=new URL('all-penny/',root)
const known=read('../list.json')
const seen=new Map(known.map(x=>[x.key,x.name]))
export function listed(){
  const rows=[]
  for(const f of ['nasdaqlisted','otherlisted']){
    const nasdaq=f==='nasdaqlisted'
    const lines=fs.readFileSync(new URL(f+'.txt',directory),'utf8').split(/\r?\n/).slice(1)
    for(const line of lines){
      const a=line.split('|')
      if(a[nasdaq?6:4]!=='N'||a[nasdaq?3:6]!=='N')continue
      const k=a[0].replaceAll('.','-')
      const name=a[1]
      const excluded=!/^[A-Z]{1,6}(-[A-Z]+)?$/.test(k)||/\b(warrants?|units?|rights|right(?! to receive)|preferred|preference|debentures?|notes?|funds?|ETF|ETN|ETNs|bonds?(?!, Inc)|STRATS|test stock)\b/i.test(name)
      rows.push({k,name,excluded,local:seen.has(k)})
    }
  }
  return rows
}
export const fileName=k=>'stock-'+k+'.json'
export const locate=k=>['penny','patient','forecast','all-penny'].map(d=>d+'/'+(d==='all-penny'?fileName(k):k+'.json')).find(p=>fs.existsSync(new URL(p,root)))
function outside(k){
  for(const d of ['daily','short-daily','hourly','short-hourly']){
    const p=d+'/'+k+'.json'
    if(!fs.existsSync(new URL(p,root)))continue
    const tape=read(p)
    if(tape.splits.length)continue
    const bars=decode(tape)
    // Omit intraday retrieval only when every session has observations
    // and the daily/regular hourly lows stay clear of the price range.
    if(dates.every(day=>{
      const increment=d.includes('daily')?86400000:3600000
      for(let t=day.open;t<day.close;t+=increment)if(!(bars.get(t)?.l>=5.1))return false
      return true
    }))return true
  }
  return false
}

async function collect(){
  const rows=listed()
  const initial=fs.existsSync(new URL('coverage.json',directory))?read('all-penny/coverage.json'):{}
  const status={},pending=[]
  for(const {k,excluded} of rows){
    if(excluded)continue
    if(locate(k)){status[k]='cached';continue}
    if(process.argv.includes('--supplement')&&fs.existsSync(new URL('coverage.json',directory))&&['above','non-equity','422'].includes(initial[k])){status[k]=initial[k];continue}
    if(outside(k)){status[k]='above';continue}
    pending.push(k)
  }
  console.log('Listed / initial stocks / prices needed',rows.length,Object.keys(status).length,pending.length)
  const save=()=>fs.writeFileSync(new URL('coverage.json',directory),JSON.stringify(status))
  let done=0,paused=false
  async function worker(){
    while(pending.length&&!paused){
      const k=pending.shift()
      try{
        const r=await fetch('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(k)+'?range=60d&interval=5m&events=splits',{signal:AbortSignal.timeout(15000)})
        if(!r.ok)throw Error(String(r.status))
        const d=(await r.json()).chart.result[0],q=d.indicators.quote[0]
        if(d.meta.instrumentType!=='EQUITY'){status[k]='non-equity';continue}
        if(!d.timestamp?.length||d.meta.currency!=='USD'||d.meta.symbol!==k)throw Error('unmatched')
        fs.writeFileSync(new URL(fileName(k),directory),JSON.stringify({symbol:k,received:new Date(),
          splits:Object.values(d.events?.splits??{}),bars:d.timestamp.map((t,i)=>[t,q.open[i],q.high[i],q.low[i],q.close[i],q.volume[i]])}))
        status[k]='fetched'
      }catch(e){
        status[k]=e.message
        if(['429','403'].includes(e.message))paused=true
      }finally{
        if(++done%200===0){save();console.log(done)}
        await delay(240)
      }
    }
  }
  await Promise.all(Array.from({length:5},worker))
  save()
  console.log('remaining',pending.length,Object.entries(status).reduce((a,[,v])=>{a[v]=(a[v]||0)+1;return a},{}))
  if(paused)throw Error('Feed unavailable')
}
if(import.meta.main)await collect()
