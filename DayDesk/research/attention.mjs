import {createInterface} from 'node:readline'
import {Readable} from 'node:stream'
import fs from 'node:fs'
const dir=new URL('../.automation/daily/',import.meta.url)
const groups=JSON.parse(fs.readFileSync(new URL('universe.json',dir)))
const tickers=new Set(Object.values(groups).flat())
const totals=new Map()
let scanned=0,matched=0
for(const part of ['02','03']){
  const url='https://stocktwits-nyu.s3.amazonaws.com/dataset/v1/data/csv/symbol_sentiments/symbol_sentiments_'+part+'.csv'
  const response=await fetch(url)
  if(!response.ok)throw Error(response.statusText)
  for await(const line of createInterface({input:Readable.fromWeb(response.body),crlfDelay:Infinity})){
    if(line.startsWith('message_id,'))continue
    scanned++
    const m=/^[^,]*,[^,]*,(\d{4}-\d\d-\d\d),(-?1\.0),\['([A-Z]{1,4})'\]$/.exec(line)
    if(!m||!tickers.has(m[3]))continue
    matched++
    const key=m[1]+' '+m[3]
    const counts=totals.get(key)??[0,0]
    counts[Number(m[2])===1?0:1]++
    totals.set(key,counts)
  }
}
const dates=[...totals.keys()].map(x=>x.slice(0,10)).sort()
const info={scanned,matched,from:dates.at(0),to:dates.at(-1)}
console.log(info)
fs.writeFileSync(new URL('sentiment.json',dir),JSON.stringify({info,counts:Object.fromEntries(totals)}))
