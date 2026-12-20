import fs from 'node:fs'
import {decode,calendar} from './hourly.mjs'
export const root=new URL('../.automation/',import.meta.url)
export const read=f=>JSON.parse(fs.readFileSync(new URL(f,root)))
export const save=(f,v)=>fs.writeFileSync(new URL('forecast/'+f+'.json',root),JSON.stringify(v))
const step=300000
export const dates=calendar.filter(d=>d.date>='2026-09-25'&&d.date<='2026-12-18')
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length
const sources={A:'penny',B:'penny',C:'patient',D:'patient',E:'forecast'}
function loadGroups(){
const groups=Object.assign({},...['penny','patient','forecast'].map(s=>read(s+'/universe.json')))
const all=Object.values(groups).flat()
if(new Set(all).size!==all.length||dates.length!==60)throw Error('Unexpected split')
const previous=new Set(['hourly','daily','short-hourly','short-daily'].flatMap(s=>Object.values(read(s+'/universe.json')).flat()))
for(const k of read('hourly/social.json'))previous.add(k)
for(const f of fs.readdirSync(root)){
  const m=f.match(/^(?:history|blind|check)-([A-Z]+)\.json$/)
  if(m)previous.add(m[1])
}
if(groups.E.some(k=>previous.has(k)))throw Error('Test group overlaps earlier studies')
return groups
}

export function features(bars,i,prior,{broad=false}={}){
  // Entry is the opening of bar i. Ignore all of bar i-1 to allow five
  // minutes for processing, then measure the next 30 minutes open to open.
  const recent=bars.slice(i-7,i-1)
  if(recent.length!==6||recent.some(b=>!b))return
  const last=recent.at(-1)
  const p=last.c
  if(p<=0||p>=5||(!broad&&p<.1))return
  const dollars=recent.reduce((s,b)=>s+b.c*b.v,0)
  if(!broad&&(dollars<100000||last.c*last.v<10000))return
  const high=Math.max(...recent.map(b=>b.h)),low=Math.min(...recent.map(b=>b.l))
  const ret=p/recent[0].o-1
  const moves=recent.map(b=>b.c/b.o-1)
  const vol=Math.sqrt(mean(moves.map(v=>v*v)))
  const volume=recent.reduce((s,b)=>s+b.v,0)
  const history=prior.slice(-10)
  const periodic=history.length?mean(history):0
  const range=high/low-1
  const place=high===low?.5:(p-low)/(high-low)
  const vwap=dollars/volume
  const open=bars[0]?.o??recent[0].o
  return {p,volume,ret,periodic,x:[Math.log(p),Math.log(dollars),last.v/volume,
    ret,Math.abs(ret),p/open-1,last.c/last.o-1,p/recent[3].o-1,
    p/vwap-1,range,place,vol,periodic,history.length,i/78,
    mean(moves.map(m=>Number(m>0))),ret/(.001+vol),volume/(1+high-low)]}
}

export function sample(groupNames,start,end){
  const groups=loadGroups()
  const days=dates.slice(start,end)
  const moments=new Map(),symbols=new Set()
  let files=0
  for(const group of groupNames)for(const k of groups[group]){
    const path=sources[group]+'/'+k+'.json'
    if(!fs.existsSync(new URL(path,root)))continue
    const tape=read(path)
    if(tape.symbol!==k)throw Error('Ticker mismatch')
    const tapeMap=decode(tape,{rawVolume:true})
    files++
    const history=new Map()
    for(let d=0;d<end;d++){
      const day=dates[d],n=(day.close-day.open)/step
      const bars=Array.from({length:n},(_,i)=>tapeMap.get(day.open+i*step))
      for(let i=12;i+6<n;i+=6){
        const ts=day.open+step*i
        const prior=history.get(i)??[]
        const f=d<start?null:features(bars,i,prior)
        const entry=bars[i],exit=bars[i+6]
        const change=entry&&exit?exit.o/entry.o-1:null
        if(f){
          if(!moments.has(ts))moments.set(ts,{date:day.date,ts,rows:[]})
          const r={symbol:k,...f,entry:entry?.o,exit:exit?.o,change,up:change===null?null:Number(change>0)}
          moments.get(ts).rows.push(r)
          symbols.add(k)
        }
        if(change!==null){
          prior.push(Math.min(.1,Math.max(-.1,change)))
          history.set(i,prior)
        }
      }
    }
  }
  const windows=[...moments.values()].filter(m=>m.rows.length>=3).sort((a,b)=>a.ts-b.ts)
  const data=windows.flatMap(m=>m.rows)
  return {windows,info:{files,symbols:symbols.size,from:days[0].date,to:days.at(-1).date,sessions:days.length,
    decisions:windows.length,observations:data.length,missing:data.filter(r=>r.up===null).length}}
}
