// Open-source bot features as overlays on the round-3 rules, judged by walk-forward (OPENSOURCE.md).
// run with --expose-gc: each month's minute data is collected before the next loads (otherwise memory runs out)
import fs from 'node:fs'
import {CostModel} from '../../quant/src/costs.mjs'
import {RULES,BENCH,universe,triggers,consistent,stats} from './daily.mjs'
import {STORE,load,has,save,get,openUtc} from './fetch.mjs'
import {walk} from './walkforward.mjs'

const cost=new CostModel({borrowFeeAnnual:1}),money=x=>Math.round(x*100)/100
export const VARIANTS={none:{},A:{size:true},B:{dd:true},C:{regime:true},D:{cool:true},E:{target:.2},ALL:{size:true,dd:true,regime:true,cool:true,target:.2}}

// round-3 trade() plus optional notional and take-profit
export function trade2(rule,bars,close,date,{stress=1,open,size=1000,target=null}={}){
  if(!consistent(bars,open,close))return null
  const e=bars.find(b=>b[0]>=0&&b[0]<=5);if(!e)return null
  const base=e[4],qty=Math.floor(size/base);if(qty<1)return null
  const sgn=rule.side==='short'?-1:1,entry=base+sgn*Math.max(.005,.0075*base)*stress
  let exit=null,how='close'
  const stop=rule.stop?base*(1-sgn*rule.stop):null,tp=target?base*(1+sgn*target):null
  for(const b of bars){if(b[0]<=e[0]||(stop==null&&tp==null))continue
    if(stop!=null&&(sgn<0?b[2]>=stop:b[3]<=stop)){exit=sgn<0?Math.max(stop,b[1]):Math.min(stop,b[1]);how='stop';break}
    if(tp!=null&&(sgn<0?b[3]<=tp:b[2]>=tp)){exit=sgn<0?Math.min(tp,b[1]):Math.max(tp,b[1]);how='target';break}}
  if(how!=='target')exit=(exit??close)-sgn*Math.max(.005,.005*(exit??close))*stress
  const o=openUtc(date),te=o+(e[0]+1)*60e3,tx=o+390*60e3
  let fees=cost.fees(sgn>0?'buy':'sell',qty,entry,te)+cost.fees(sgn>0?'sell':'buy',qty,exit,tx)
  if(sgn<0)fees+=cost.borrow(qty*entry,tx-te)+qty*.02*(stress>1?2:1)
  return {qty,entry:+entry.toFixed(4),exit:+exit.toFixed(4),how,net:money(sgn*qty*(exit-entry)-fees)}
}

// sigma20 of prior daily split-adjusted log returns, for universe symbol-days
export function vols(u){
  if(has('vol.json.gz'))return load('vol.json.gz')
  const want=new Set(Object.entries(u).flatMap(([d,rows])=>rows.map(r=>d+r[0]))),out={}
  for(const f of fs.readdirSync(new URL('daily/',STORE)).sort())for(const [k,s] of Object.entries(load('daily/'+f)))
    for(let t=21;t<s.d.length;t++){if(!want.has(s.d[t]+k))continue
      const r=[];for(let i=t-20;i<t;i++)r.push(Math.log(s.ac[i]/s.ac[i-1]))
      const m=r.reduce((a,b)=>a+b,0)/20;out[s.d[t]+k]=+Math.sqrt(r.reduce((a,b)=>a+(b-m)**2,0)/19).toFixed(5)}
  save('vol.json.gz',out);return out
}
// 'down' when IWM's prior close is below the 50-day average of prior closes, else 'up'
export function regimes(bars,dates){
  const out={};let j=0
  for(const d of dates){while(j<bars.length&&bars[j].d<d)j++
    if(j<51){out[d]=null;continue}
    const c=bars.slice(j-50,j).map(b=>b.c),avg=c.reduce((a,b)=>a+b,0)/50;out[d]=c.at(-1)<avg?'down':'up'}
  return out
}

export function dailyShape(trades){
  const byDay=new Map();for(const t of trades)byDay.set(t.d,(byDay.get(t.d)??0)+t.net)
  const v=[...byDay.keys()].sort().map(d=>byDay.get(d));let run=0,worst=0
  for(const x of v){run=x<0?run+1:0;worst=Math.max(worst,run)}
  return {tradingDays:v.length,positiveDayShare:v.length?+(v.filter(x=>x>0).length/v.length).toFixed(3):null,longestLosingDays:worst}
}

if(process.argv[1]?.endsWith('overlays.mjs')){
  const u=universe(),dates=Object.keys(u).sort(),vol=vols(u)
  const iwm=(await get('https://data.alpaca.markets/v2/stocks/bars?symbols=IWM&timeframe=1Day&start=2015-06-01&end=2026-12-18&adjustment=split&feed=sip&limit=10000')).bars.IWM.map(b=>({d:b.t.slice(0,10),c:b.c}))
  const reg=regimes(iwm,dates)
  const all=[...RULES,...BENCH],states=[]
  for(const [v,cfg] of Object.entries(VARIANTS))for(const stress of [1,2])for(const r of all)
    if(!r.random||v==='none')states.push({v,cfg,stress,r,trades:[],last:new Map(),pause:-1,day:[]})
  let month=null,minute={}
  dates.forEach((d,i)=>{
    if(d.slice(0,7)!==month){month=d.slice(0,7);minute=load(`minute/${month}.json.gz`);globalThis.gc?.();if(process.env.MEM){console.error(month,Math.round(process.memoryUsage().heapUsed/1e6)+'MB heap',Math.round(process.memoryUsage().external/1e6)+'MB ext',Math.round(process.memoryUsage().rss/1e6)+'MB rss')}}
    const rows=u[d],m=minute[d]??{},lists=new Map(all.map(r=>[r.id,r.random?triggers(r,rows,d):rows.filter(x=>x[r.field]!=null&&r.dir*x[r.field]>=r.x).sort((a,b)=>r.dir*(b[r.field]-a[r.field])||(a[0]<b[0]?-1:1)).slice(0,15)]))
    for(const s of states){
      let net=0
      const skip=(s.cfg.regime&&reg[d]!=null&&(s.r.side==='short'?reg[d]!=='down':reg[d]!=='up'))||i<s.pause
      if(!skip&&s.cfg.dd&&s.day.slice(-20).reduce((a,b)=>a+b,0)<=-1000){s.pause=i+5}
      if(!skip&&i>=s.pause){
        let picks=lists.get(s.r.id);if(s.cfg.cool)picks=picks.filter(x=>!(s.last.has(x[0])&&i-s.last.get(x[0])<=5))
        for(const x of picks.slice(0,5)){
          const size=s.cfg.size?Math.min(1000,1000*.05/Math.max(vol[d+x[0]]??1,1e-6)):1000
          const t=trade2(s.r,m[x[0]],x[5],d,{stress:s.stress,open:x[1],size,target:s.cfg.target})
          if(t){s.trades.push({d,k:x[0],...t});s.last.set(x[0],i);net+=t.net}
        }
      }
      s.day.push(net)
    }
  })
  const pick=(v,stress)=>new Map(states.filter(s=>s.stress===stress&&(s.v===v||(s.r.random&&s.v==='none'))).map(s=>[s.r.id,s.trades]))
  const years=[2017,2018,2019,2020,2021,2022,2023,2024,2025,2026],out={}
  for(const v of Object.keys(VARIANTS)){
    const w=walk(pick(v,1),pick(v,2),years),b=w.flatMap(x=>x.base),st=w.flatMap(x=>x.stress)
    const s=stats(b,{boot:10000}),ss=stats(st)
    out[v]={rules:w.map(x=>`${x.year}:${x.rule??'flat'}`),base:s,stress:{net:ss.net,dd:ss.dd},shape:dailyShape(b),
      profitable:s.net>0&&ss.net>0&&s.ci95[0]>0&&s.dd<.25}
    console.log(`${v.padEnd(5)} base ${String(s.net).padStart(10)} stress ${String(ss.net).padStart(10)} CI [${s.ci95}] dd ${s.dd} posDays ${out[v].shape.positiveDayShare} losingRun ${out[v].shape.longestLosingDays} ${out[v].profitable?'PROFITABLE':''}`)
  }
  fs.writeFileSync(new URL('results/overlays.json',import.meta.url),JSON.stringify(out,null,1)+'\n')
}
