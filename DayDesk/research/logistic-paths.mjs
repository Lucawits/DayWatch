import fs from 'node:fs'
import {locate,directory} from './universe.mjs'
import {dates,read} from './prediction-data.mjs'
import {get} from './penny-panel.mjs'
import {decode} from './hourly.mjs'
const path=new URL('paths/',directory)
const step=300000
export function prepare(){
  fs.mkdirSync(path,{recursive:true})
  let count=0
  for(const s of get('symbols')){
    if(!s.liquid)continue
    const bars=decode(read(locate(s.k)),{rawVolume:true})
    const rows=[]
    for(const [d,i,liquid,p,volume,ret,periodic,x] of get('panel/s-'+s.k)){
      if(!liquid||p<.1)continue
      const ts=dates[d].open+i*step
      const quotes=[]
      for(let time=ts;time<dates[d].close;time+=step){
        const bar=bars.get(time)
        quotes.push(bar?[bar.o,bar.h,bar.l,bar.v]:null)
        if(quotes.length>=13&&bar)break
      }
      rows.push([d,i,p,volume,x,quotes])
      count++
    }
    fs.writeFileSync(new URL('data-'+s.k+'.json',path),JSON.stringify(rows))
  }
  console.log(count,'liquid stock-windows')
}
export function loadPaths(start,end){
  const days=new Map()
  for(const s of get('symbols')){
    if(!s.liquid)continue
    for(const [d,i,p,volume,x,quotes] of JSON.parse(fs.readFileSync(new URL('data-'+s.k+'.json',path)))){
      if(d<start||d>=end)continue
      const ts=dates[d].open+i*step
      if(!days.has(ts))days.set(ts,{date:dates[d].date,d,ts,rows:[]})
      const r={p,volume,x,quotes,ts,fold:s.fold,k:s.k,remaining:(dates[d].close-ts)/step}
      days.get(ts).rows.push(r)
    }
  }
  return [...days.values()].sort((a,b)=>a.ts-b.ts)
}
if(import.meta.main)prepare()
