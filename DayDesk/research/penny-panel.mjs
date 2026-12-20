import fs from 'node:fs'
import {listed,directory,locate} from './universe.mjs'
import {dates,features,read,root} from './prediction-data.mjs'
import {decode} from './hourly.mjs'

export const write=(f,x)=>fs.writeFileSync(new URL(f+'.json',directory),JSON.stringify(x))
export const get=f=>read('all-penny/'+f+'.json')
const five=300000
// Group common share classes together and assign folds without prices.
export function foldOf(k){
  let h=7127
  for(const c of k.split('-')[0])h=Math.imul(h^c.charCodeAt(0),16777619)>>>0
  return (h^(h>>>12))&3
}
export function rowsFor(tape,stats){
  const map=decode(tape,{rawVolume:true})
  const history=new Map(),rows=[]
  for(let d=0;d<dates.length;d++){
    const day=dates[d]
    const bars=Array.from({length:(day.close-day.open)/five},(_,i)=>map.get(day.open+i*five))
    for(const b of bars)if(b){
      stats.prints++
      if(b.c>0&&b.c<5)stats.penny++
      if(b.l>0&&b.l<5)stats.low++
    }
    for(let i=12;i+6<bars.length;i+=6){
      const prior=history.get(i)??[]
      const f=features(bars,i,prior,{broad:true})
      const entry=bars[i]?.o,exit=bars[i+6]?.o
      const change=entry&&exit?exit/entry-1:null
      if(f){
        const liquid=Math.exp(f.x[1])>=99999.999999&&bars[i-2].c*bars[i-2].v>=10000
        const period=d>=40?'final':d>=30?'validation':'training'
        stats[period]++
        if(liquid)stats.liquid++
        if(d>=40&&liquid)stats.finalLiquid++
        if(change===null)stats.missing++
        // Store pre-decision features separately from execution outcomes.
        // If the scheduled bar is missing, only the execution simulator
        // can use the next actual same-session opening price. Forecast
        // labels remain missing and are never filled with later returns.
        const delay=exit?0:bars.slice(i+6).findIndex(b=>b?.v>0)
        rows.push([d,i,liquid?1:0,f.p,f.volume,f.ret,f.periodic,
          f.x.map(v=>+v.toPrecision(7)),entry??null,exit??null,delay,delay>0?bars[i+6+delay].o:null])
      }
      if(change!==null){
        prior.push(Math.max(-.1,Math.min(.1,change)))
        history.set(i,prior)
      }
    }
  }
  return rows
}
export function panel(){
  const coverage=get('coverage'),out=[]
  const store=new URL('panel/',directory)
  fs.mkdirSync(store,{recursive:true})
  const list=listed().filter(r=>!r.excluded)
  for(const {k,name} of list){
    const file=locate(k)
    if(!file&&!coverage[k])throw Error('Coverage incomplete for '+k)
    const status=file?'observed':coverage[k]
    const stats={k,name,status,fold:foldOf(k),prints:0,low:0,penny:0,training:0,validation:0,final:0,liquid:0,finalLiquid:0,missing:0}
    if(file){
      const tape=read(file)
      if(tape.symbol!==k)throw Error('Symbol mismatch')
      const rows=rowsFor(tape,stats)
      if(rows.length)fs.writeFileSync(new URL('s-'+k+'.json',store),JSON.stringify(rows))
    }
    out.push(stats)
  }
  write('symbols',out)
  console.log(counts(out))
}
export function counts(out){
  const count=f=>out.filter(f).length
  return {listed:out.length,read:count(s=>s.prints||s.status==='above'),outside:count(s=>s.status==='above'),
    low:count(s=>s.low),penny:count(s=>s.penny),usable:count(s=>s.training+s.validation+s.final),
    final:count(s=>s.final),liquid:count(s=>s.liquid),finalLiquid:count(s=>s.finalLiquid),unavailable:count(s=>!s.prints&&s.status!=='above')}
}
export function loadRows(fold,stage,{liquidOnly=false}={}){
  const windows=new Map()
  const [from,to]=stage==='training'?[0,30]:stage==='validation'?[30,40]:[40,60]
  for(const s of get('symbols')){
    if(!s[stage]||(stage==='final')!==(fold===s.fold))continue
    for(const [d,i,liquid,p,volume,ret,periodic,x,entry,exit,delay,resume] of get('panel/s-'+s.k)){
      if(d<from||d>=to||(liquidOnly&&!liquid))continue
      const day=dates[d],ts=day.open+i*five
      if(!windows.has(ts))windows.set(ts,{date:day.date,ts,rows:[]})
      const change=entry&&exit?exit/entry-1:null
      windows.get(ts).rows.push({symbol:s.k,liquid,p,volume,ret,periodic,x,entry,exit,delay,resume,change,up:change===null?null:Number(change>0)})
    }
  }
  return [...windows.values()].sort((a,b)=>a.ts-b.ts)
}
if(import.meta.main)panel()
