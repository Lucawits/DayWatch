// Round 3 simulator, exactly as pre-registered in PLAN.md.
// node research/daily/daily.mjs universe | select | holdout
import fs from 'node:fs'
import crypto from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {CostModel} from '../../quant/src/costs.mjs'
import {STORE,save,load,has,openUtc} from './fetch.mjs'

export const PERIODS={dev:['2016-01-04','2020-12-31'],val:['2021-01-04','2022-12-30'],holdout:['2023-01-03','2026-12-18']}
const SIZE=1000,BOOK=10000,PER_DAY=5,DAY=86400000
const money=x=>Math.round(x*100)/100
const days=(a,b)=>(Date.parse(b)-Date.parse(a))/DAY

// ---- universe and signals -------------------------------------------------------------------
// s: {d,o,c,v,ao,ac} for one symbol (raw o,c,v; split-adjusted ao,ac). Rows: [k, rawOpen, g, r1, r5].
export function rowsOf(k,s){
  const out=[]
  for(let t=20;t<s.d.length;t++){
    const ro=s.o[t];if(!(ro>=.5&&ro<=10))continue
    let dv=0;for(let i=t-20;i<t;i++)dv+=s.c[i]*s.v[i]
    if(dv/20<1e6)continue
    const g=days(s.d[t-1],s.d[t])<=10?s.ao[t]/s.ac[t-1]-1:null
    const r1=days(s.d[t-2],s.d[t-1])<=10?s.ac[t-1]/s.ac[t-2]-1:null
    const r5=t>=6&&days(s.d[t-6],s.d[t-1])<=20?s.ac[t-1]/s.ac[t-6]-1:null
    out.push([s.d[t],k,ro,g,r1,r5,s.c[t]])
  }
  return out
}

export function universe(){
  if(has('universe.json.gz'))return load('universe.json.gz')
  const byDay={}
  for(const f of fs.readdirSync(new URL('daily/',STORE)).sort())
    for(const [k,s] of Object.entries(load('daily/'+f)))
      for(const [d,...row] of rowsOf(k,s))(byDay[d]??=[]).push(row)
  for(const rows of Object.values(byDay))rows.sort((a,b)=>a[0]<b[0]?-1:1)
  save('universe.json.gz',byDay)
  return byDay
}

// ---- rules ------------------------------------------------------------------------------------
const pct=x=>Math.round(x*100)
function family(id,side,field,dir,levels,stop){
  return levels.flatMap(x=>[null,stop].map(st=>({id:`${id}-${pct(x)}${st?'-s':''}`,side,field,dir,x,stop:st})))
}
export const RULES=[
  ...family('gapfade','short',2,1,[.1,.2,.4],.25),
  ...family('gapgo','long',2,1,[.1,.2,.4],.15),
  ...family('dropbounce','long',2,-1,[.1,.2,.3],.15),
  ...family('dropfollow','short',2,-1,[.1,.2],.25),
  ...family('runnerfade','short',3,1,[.3,.6,1],.25),
  ...family('runnergo','long',3,1,[.3,.6,1],.15),
  ...family('stretchfade','short',4,1,[1,2],.25)
]
export const BENCH=[{id:'random-long',side:'long',random:true},{id:'random-short',side:'short',random:true}]

// rows of one day: [k, rawOpen, g, r1, r5, rawClose]
export function triggers(rule,rows,date){
  if(rule.random){
    let a=[...date].reduce((h,c)=>Math.imul(h^c.charCodeAt(0),16777619),2166136261)>>>0
    const rand=()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}
    const pool=[...rows],out=[]
    while(out.length<PER_DAY&&pool.length)out.push(pool.splice(Math.floor(rand()*pool.length),1)[0])
    return out
  }
  return rows.filter(r=>r[rule.field]!=null&&rule.dir*r[rule.field]>=rule.x)
    .sort((a,b)=>rule.dir*(b[rule.field]-a[rule.field])||(a[0]<b[0]?-1:1)).slice(0,PER_DAY)
}

export function candidates(){
  const u=universe(),out={}
  for(const [date,rows] of Object.entries(u)){
    const s=new Set();for(const r of [...RULES,...BENCH])for(const x of triggers(r,rows,date))s.add(x[0])
    if(s.size)out[date]=[...s].sort()
  }
  return out
}

// ---- one trade --------------------------------------------------------------------------------
const cost=new CostModel({borrowFeeAnnual:1})
// bars: [[minuteFromOpen,o,h,l,c,v],...] raw; close: official raw close.
// Amendment 1: a symbol-day whose minute bars contradict its daily open or close by >20% is bad data.
export function consistent(bars,open,close){
  const first=bars?.find(b=>b[0]>=0),last=bars?.at(-1)
  if(!first)return false
  if(open!=null&&Math.abs(first[1]/open-1)>.2)return false
  return Math.abs(close/last[4]-1)<=.2
}
export function trade(rule,bars,close,date,{stress=1,open}={}){
  if(!consistent(bars,open,close))return null
  const e=bars.find(b=>b[0]>=0&&b[0]<=5);if(!e)return null
  const base=e[4],qty=Math.floor(SIZE/base);if(qty<1)return null
  const sgn=rule.side==='short'?-1:1,slipE=Math.max(.005,.0075*base)*stress
  const entry=base+sgn*slipE
  let exit=null,how='close'
  if(rule.stop){
    const lvl=base*(1-sgn*rule.stop)
    for(const b of bars){if(b[0]<=e[0])continue
      if(sgn<0?b[2]>=lvl:b[3]<=lvl){exit=sgn<0?Math.max(lvl,b[1]):Math.min(lvl,b[1]);how='stop';break}}
  }
  exit??=close
  exit-=sgn*Math.max(.005,.005*exit)*stress
  const o=openUtc(date),te=o+(e[0]+1)*60e3,tx=o+390*60e3
  let fees=cost.fees(sgn>0?'buy':'sell',qty,entry,te)+cost.fees(sgn>0?'sell':'buy',qty,exit,tx)
  if(sgn<0)fees+=cost.borrow(qty*entry,tx-te)+qty*.02*(stress>1?2:1)
  return {qty,entry:+entry.toFixed(4),exit:+exit.toFixed(4),how,net:money(sgn*qty*(exit-entry)-fees),fees:money(fees)}
}

// ---- runs ---------------------------------------------------------------------------------------
function* sessions([from,to]){
  const u=universe(),dates=Object.keys(u).filter(d=>d>=from&&d<=to).sort()
  let month=null,minute={}
  for(const d of dates){
    if(d.slice(0,7)!==month){month=d.slice(0,7);minute=has(`minute/${month}.json.gz`)?load(`minute/${month}.json.gz`):null}
    if(!minute)throw Error('minute data missing for '+month)
    yield [d,u[d],minute[d]??{}]
  }
}

export function run(rules,period,opts={}){
  const out=new Map(rules.map(r=>[r.id,[]]))
  for(const [d,rows,minute] of sessions(PERIODS[period]))
    for(const r of rules)for(const x of triggers(r,rows,d)){
      const t=trade(r,minute[x[0]],x[5],d,{...opts,open:x[1]});if(t)out.get(r.id).push({d,k:x[0],...t})
    }
  return out
}

export function stats(trades,{boot=0}={}){
  const net=trades.reduce((s,t)=>s+t.net,0),years={},byDay=new Map()
  for(const t of trades){years[t.d.slice(0,4)]=money((years[t.d.slice(0,4)]??0)+t.net);byDay.set(t.d,(byDay.get(t.d)??0)+t.net)}
  let cum=0,peak=0,dd=0
  for(const v of [...byDay.keys()].sort().map(d=>byDay.get(d))){cum+=v;peak=Math.max(peak,cum);dd=Math.max(dd,(peak-cum)/(BOOK+peak))}
  const s={n:trades.length,net:money(net),perTrade:trades.length?money(net/trades.length):0,years,dd:+dd.toFixed(4),
    stops:trades.filter(t=>t.how==='stop').length,
    withoutTop5:money([...trades].sort((a,b)=>b.net-a.net).slice(5).reduce((s,t)=>s+t.net,0))}
  if(boot){
    const v=[...byDay.values()];let a=12345
    const rand=()=>(a=Math.imul(a,1103515245)+12345>>>0)/4294967296
    const sums=[];for(let i=0;i<boot;i++){let x=0;for(let j=0;j<v.length;j++)x+=v[Math.floor(rand()*v.length)];sums.push(x)}
    sums.sort((x,y)=>x-y);s.ci95=[money(sums[Math.floor(boot*.025)]),money(sums[Math.floor(boot*.975)])]
  }
  return s
}

export function qualifies(dev,devStress,val,valStress,bench){
  const pos=Object.values(dev.years).filter(v=>v>0).length
  const c={devTrades:dev.n>=150,devNet:dev.net>0,devStress:devStress.net>0,devYears:pos>=3,beatsRandom:dev.perTrade>bench.perTrade,
    valTrades:val.n>=60,valNet:val.net>0,valStress:valStress.net>0}
  return {...c,all:Object.values(c).every(Boolean)}
}

export function holdoutPass(base,stress){
  const y=base.years,c={net:base.net>0,stress:stress.net>0,ci:base.ci95[0]>0,
    years:['2023','2024','2025','2026'].filter(k=>(y[k]??0)>0).length>=3,untouched:(y['2023']??0)+(y['2024']??0)>0,
    withoutTop5:base.withoutTop5>0,drawdown:base.dd<.2}
  return {...c,all:Object.values(c).every(Boolean)}
}

const RESULTS=new URL('results/',import.meta.url)
const sha=()=>crypto.createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))).digest('hex')
const write=(f,v)=>{fs.mkdirSync(RESULTS,{recursive:true});fs.writeFileSync(new URL(f,RESULTS),JSON.stringify(v,null,1)+'\n')}

function select(){
  if(fs.existsSync(new URL('selection.json',RESULTS)))throw Error('selection.json exists: round 3 is frozen')
  const all=[...RULES,...BENCH],res={}
  for(const p of ['dev','val'])for(const stress of [1,2]){
    const m=run(all,p,{stress});for(const [id,t] of m)((res[id]??={})[p+(stress>1?'Stress':'')]=stats(t))
    console.log('done',p,stress)
  }
  const table=RULES.map(r=>{const x=res[r.id];return {id:r.id,...x,checks:qualifies(x.dev,x.devStress,x.val,x.valStress,res['random-'+r.side].dev)}})
  const ok=table.filter(t=>t.checks.all).sort((a,b)=>b.valStress.perTrade-a.valStress.perTrade)
  const sel={frozenAt:new Date().toISOString(),sha256:sha(),chosen:ok[0]?.id??null,qualifiers:ok.map(t=>t.id),
    bench:{long:res['random-long'],short:res['random-short']},table}
  write('selection.json',sel)
  console.log(table.map(t=>`${t.id.padEnd(18)} dev ${String(t.dev.perTrade).padStart(7)} (${t.dev.n}) stress ${String(t.devStress.perTrade).padStart(7)} | val ${String(t.val.perTrade).padStart(7)} (${t.val.n}) stress ${String(t.valStress.perTrade).padStart(7)} ${t.checks.all?'QUALIFIES':''}`).join('\n'))
  console.log('random-long dev',res['random-long'].dev.perTrade,'random-short dev',res['random-short'].dev.perTrade)
  console.log('chosen:',sel.chosen)
}

function holdout(){
  const sel=JSON.parse(fs.readFileSync(new URL('selection.json',RESULTS)))
  if(fs.existsSync(new URL('holdout.json',RESULTS)))throw Error('holdout already run')
  if(sel.sha256!==sha())throw Error('daily.mjs changed since selection')
  if(!sel.chosen)throw Error('no rule qualified; there is nothing to test')
  const rule=RULES.find(r=>r.id===sel.chosen)
  const base=run([rule],'holdout').get(rule.id),stress=run([rule],'holdout',{stress:2}).get(rule.id)
  const b=stats(base,{boot:10000}),s=stats(stress)
  const out={rule:rule.id,ranAt:new Date().toISOString(),base:b,stress:s,checks:holdoutPass(b,s)}
  write('holdout.json',out);write('holdout-trades.json',base)
  console.log(JSON.stringify(out,null,1))
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  if(cmd==='universe'){const u=universe(),d=Object.keys(u).sort();console.log(d.length,'sessions',d[0],d.at(-1),Object.values(u).reduce((s,r)=>s+r.length,0),'rows')}
  else if(cmd==='select')select()
  else if(cmd==='holdout')holdout()
  else throw Error('usage: universe | select | holdout')
}
