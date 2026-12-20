import fs from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
const saved=new URL('../.automation/',import.meta.url)
const daily=process.argv.includes('--daily')
const forecast=process.argv.includes('--forecast')
const patient=process.argv.includes('--patient')||forecast
const scalps=process.argv.includes('--penny')||patient
const shorts=process.argv.includes('--shorts')||scalps
const dir=new URL(forecast?'forecast/':patient?'patient/':scalps?'penny/':(shorts?'short-':'')+(daily?'daily/':'hourly/'),saved)
fs.mkdirSync(dir,{recursive:true})
const read=file=>JSON.parse(fs.readFileSync(file))
const store=(file,v)=>fs.writeFileSync(file,JSON.stringify(v))
const plan=new URL('universe.json',dir)
if(!fs.existsSync(plan)){
  const seen=new Set([...Object.keys(read(new URL('../bars.json',import.meta.url))),
    ...fs.readdirSync(saved).flatMap(f=>f.match(/^(?:history|blind|check)-([A-Z]+)\.json$/)?.slice(1)??[])])
  if(daily||shorts){
    const prior=read(new URL('hourly/universe.json',saved))
    for(const k of [...Object.values(prior).flat(),...read(new URL('hourly/social.json',saved))])seen.add(k)
  }
  if(shorts){
    for(const k of Object.values(read(new URL('daily/universe.json',saved))).flat())seen.add(k)
    for(const f of fs.readdirSync(new URL('hourly/',saved)).filter(s=>s.endsWith('.csv'))){
      for(const line of fs.readFileSync(new URL('hourly/'+f,saved),'utf8').split(/\r?\n/))seen.add(line.split(',')[0])
    }
  }
  if(scalps){
    for(const prefix of ['short-hourly','short-daily']){
      for(const k of Object.values(read(new URL(prefix+'/universe.json',saved))).flat())seen.add(k)
    }
  }
  if(patient)for(const k of Object.values(read(new URL('penny/universe.json',saved))).flat())seen.add(k)
  if(forecast)for(const k of Object.values(read(new URL('patient/universe.json',saved))).flat())seen.add(k)
  const stocks=[...new Set(read(new URL('../list.json',import.meta.url))
    .filter(x=>(forecast?/^[A-Z]{1,5}(?:-[A-Z])?$/:/^[A-Z]{1,4}$/).test(x.key)&&!/(warrant|\bunits?\b|preferred|fund|rights|debenture|notes|acquisition|\bETF\b)/i.test(x.name))
    .map(x=>x.key))]
  let seed=7493
  for(let i=stocks.length-1;i>0;i--){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    const j=Math.floor(seed/4294967296*(i+1))
    ;[stocks[i],stocks[j]]=[stocks[j],stocks[i]]
  }
  const fresh=stocks.filter(k=>!seen.has(k))
  const train=stocks.filter(k=>seen.has(k)).slice(0,420)
  if(forecast){
    if(!fresh.length)throw Error('No unused listings')
    store(plan,{E:fresh})
  }else if(patient){
    if(fresh.length<650)throw Error('Insufficient unused listings')
    store(plan,{C:fresh.slice(0,325),D:fresh.slice(325,650)})
  }else if(scalps){
    if(fresh.length<1000)throw Error('Insufficient unused listings')
    store(plan,{A:fresh.slice(0,500),B:fresh.slice(500,1000)})
  }else if(shorts){
    if(fresh.length<1450)throw Error('Insufficient unused listings')
    store(plan,daily?{one:fresh.slice(900,1175),two:fresh.slice(1175,1450)}:{one:fresh.slice(0,450),two:fresh.slice(450,900)})
  }else store(plan,daily?{train:fresh.slice(0,240),validation:fresh.slice(240,420),test:fresh.slice(420,680)}:{train,validation:fresh.slice(0,220),test:fresh.slice(220,580)})
}
const groups=read(plan)
let keys=Object.values(groups).flat()
if(new Set(keys).size!==keys.length)throw Error('Overlapping groups')
console.log(Object.entries(groups).map(([k,v])=>[k,v.length]))
async function get(url){
  const r=await fetch(url,{signal:AbortSignal.timeout(20000)})
  if(!r.ok)throw Error(String(r.status))
  return r
}
if(daily&&!shorts)keys.unshift('SPY')
else if(!shorts)for(const name of ['wallstreetbets','stocks','investing','pennystocks','stockmarket','options','shortsqueeze']){
  const f=new URL(name+'.csv',dir)
  if(fs.existsSync(f))continue
  const text=await (await get('https://raw.githubusercontent.com/youyanggu/yolostocks-data/main/2025/'+name+'_2025.csv')).text()
  if(!text.startsWith('ticker,'))throw Error(name+' missing header')
  fs.writeFileSync(f,text)
}
if(process.argv.includes('--social')){
  const directory=new Set(read(new URL('../list.json',import.meta.url)).map(x=>x.key))
  const tagged=fs.readdirSync(dir).filter(f=>f.endsWith('.csv')).flatMap(f=>
    fs.readFileSync(new URL(f,dir),'utf8').trim().split(/\r?\n/).slice(1).map(s=>s.split(',')[0]))
  keys=[...new Set(tagged.filter(t=>/^[A-Z]{1,4}$/.test(t)&&directory.has(t)&&!keys.includes(t)))]
  store(new URL('social.json',dir),keys)
}
let count=0
async function worker(){
  while(keys.length){
    const k=keys.shift(),f=new URL(k+'.json',dir)
    if(/^(CON|NUL|PRN|AUX|COM\d|LPT\d)$/i.test(k))continue
    if(fs.existsSync(f))continue
    try{
      const r=await get('https://query1.finance.yahoo.com/v8/finance/chart/'+k+(scalps?'?range=60d&interval=5m':daily?'?range=10y&interval=1d':'?range=2y&interval=1h')+'&events=splits')
      const d=(await r.json()).chart.result[0],q=d.indicators.quote[0]
      if(!d.timestamp?.length||d.meta.currency!=='USD'||d.meta.symbol!==k||d.meta.instrumentType!==(k==='SPY'?'ETF':'EQUITY'))throw Error('No matching observations')
      store(f,{symbol:k,received:new Date(),splits:Object.values(d.events?.splits??{}),
        bars:d.timestamp.map((t,i)=>[t,q.open[i],q.high[i],q.low[i],q.close[i],q.volume[i]])})
      if(++count%100===0)console.log(count)
    }catch(e){
      if(e.message==='429'){keys.length=0;throw e}
      console.log(k,e.message)
    }
    await sleep(shorts?220:400)
  }
}
await Promise.all(Array.from({length:shorts?4:3},worker))
console.log('Downloaded',count)
