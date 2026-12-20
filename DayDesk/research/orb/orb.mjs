// 5-minute ORB on Stocks in Play (PLAN.md). Read-only Alpaca data; keys from the environment.
// node research/orb/orb.mjs daily | open | minute | run
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {CostModel} from '../../quant/src/costs.mjs'
import {get,load as loadDaily,etDate,openUtc} from '../daily/fetch.mjs'

const STORE=new URL('../../.automation/orb/',import.meta.url),BOOK=100000
const money=x=>Math.round(x*100)/100,DAY=86400000
const save=(n,v)=>{const f=new URL(n,STORE);fs.mkdirSync(new URL('.',f),{recursive:true});fs.writeFileSync(f,zlib.gzipSync(JSON.stringify(v)))}
const load=n=>JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(n,STORE))))
const has=n=>fs.existsSync(new URL(n,STORE))
const iso=t=>new Date(t).toISOString()

async function pages(url){const out={};let token=''
  do{const j=await get(url+(token?'&page_token='+token:''));for(const [k,v] of Object.entries(j.bars??{}))(out[k]??=[]).push(...v);token=j.next_page_token}while(token)
  return out}

// ---- daily bars: raw open/close and split-adjusted OHLCV ---------------------------------------------
async function daily(){
  const list=loadDaily('symbols.json.gz')
  for(let i=0;i<list.length;i+=200){
    const name=`daily/${String(i/200).padStart(3,'0')}.json.gz`;if(has(name))continue
    const q=a=>`https://data.alpaca.markets/v2/stocks/bars?symbols=${list.slice(i,i+200).join(',')}&timeframe=1Day&start=2022-10-01&end=2026-12-18&adjustment=${a}&feed=sip&limit=10000`
    const raw=await pages(q('raw')),sp=await pages(q('split')),out={}
    for(const [k,bars] of Object.entries(raw)){const s=new Map((sp[k]??[]).map(b=>[b.t,b])),x={d:[],ro:[],rc:[],o:[],h:[],l:[],c:[],v:[]}
      for(const b of bars){const a=s.get(b.t);if(!a||!(b.o>0&&b.c>0&&a.o>0&&a.h>0&&a.l>0&&a.c>0))continue
        x.d.push(etDate(Date.parse(b.t)));x.ro.push(b.o);x.rc.push(b.c);x.o.push(a.o);x.h.push(a.h);x.l.push(a.l);x.c.push(a.c);x.v.push(a.v)}
      if(x.d.length)out[k]=x}
    save(name,out);console.log(name,i+200)
  }
}

// rows per date: [k, atrRaw, rawClose]
export function universeOf(k,x){
  const out=[]
  for(let t=15;t<x.d.length;t++){
    if((Date.parse(x.d[t])-Date.parse(x.d[t-15]))/DAY>30)continue
    const f=x.ro[t]/x.o[t];if(!(x.ro[t]>5))continue
    let v=0,tr=0;for(let i=t-14;i<t;i++){v+=x.v[i];tr+=Math.max(x.h[i],x.c[i-1])-Math.min(x.l[i],x.c[i-1])}
    if(v/14/f<1e6||tr/14*f<=.5)continue
    out.push([x.d[t],k,+(tr/14*f).toFixed(4),x.rc[t]])
  }
  return out
}
export function universe(){
  if(has('universe.json.gz'))return load('universe.json.gz')
  const u={}
  for(const f of fs.readdirSync(new URL('daily/',STORE)).sort())for(const [k,x] of Object.entries(load('daily/'+f)))
    for(const [d,...r] of universeOf(k,x))(u[d]??=[]).push(r)
  save('universe.json.gz',u);return u
}

// ---- 09:30-09:35 bar for every symbol that is in the universe within the next 20 sessions ------------
async function open(){
  const u=universe(),dates=Object.keys(u).sort().filter(d=>d>='2022-12-01')
  const byMonth={}
  dates.forEach((d,i)=>{const s=new Set();for(const e of dates.slice(i,i+21))for(const r of u[e])s.add(r[0]);(byMonth[d.slice(0,7)]??={})[d]=[...s].sort()})
  for(const [m,days] of Object.entries(byMonth)){
    const name=`open/${m}.json.gz`;if(has(name))continue
    const out={},t0=Date.now()
    for(const [d,syms] of Object.entries(days)){const o=openUtc(d),day={}
      for(let i=0;i<syms.length;i+=400){const got=await pages(`https://data.alpaca.markets/v2/stocks/bars?symbols=${syms.slice(i,i+400).join(',')}&timeframe=5Min&start=${iso(o)}&end=${iso(o+299e3)}&adjustment=split&feed=sip&limit=10000`)
        for(const [k,b] of Object.entries(got))if(Date.parse(b[0].t)===o)day[k]=b[0].v}
      out[d]=day}
    save(name,out);console.log(name,Object.keys(days).length,'days',((Date.now()-t0)/1000).toFixed(0)+'s')
  }
}

// Stocks in Play: RV >= 1 against >= 10 of the prior 14 sessions; top 20 by RV
export function inPlay(u,opens){
  const dates=Object.keys(opens).sort(),out={}
  dates.forEach((d,i)=>{if(i<14)return
    const prior=dates.slice(i-14,i)
    const rows=(u[d]??[]).map(([k,atr,close])=>{const v=opens[d][k];if(!v)return null
      const h=prior.map(p=>opens[p][k]).filter(x=>x>0);if(h.length<10)return null
      return {k,atr,close,rv:v/(h.reduce((a,b)=>a+b,0)/h.length)}}).filter(r=>r&&r.rv>=1)
    out[d]=rows.sort((a,b)=>b.rv-a.rv||(a.k<b.k?-1:1)).slice(0,20)})
  return out
}
function allOpens(){const o={};for(const f of fs.readdirSync(new URL('open/',STORE)).sort())Object.assign(o,load('open/'+f));return o}

async function minute(){
  const picks=inPlay(universe(),allOpens()),cal=new Map(load('../im/calendar.json.gz').map(x=>[x.date,x.close]))
  const byMonth={};for(const [d,r] of Object.entries(picks))if(r.length)(byMonth[d.slice(0,7)]??={})[d]=r.map(x=>x.k)
  for(const [m,days] of Object.entries(byMonth)){
    const name=`minute/${m}.json.gz`;if(has(name))continue
    const out={}
    for(const [d,syms] of Object.entries(days)){const o=openUtc(d)
      const got=await pages(`https://data.alpaca.markets/v2/stocks/bars?symbols=${syms.join(',')}&timeframe=1Min&start=${iso(o)}&end=${iso(o+390*60e3)}&adjustment=raw&feed=sip&limit=10000`)
      out[d]={};for(const [k,b] of Object.entries(got))out[d][k]=b.map(x=>[(Date.parse(x.t)-o)/60e3,x.o,x.h,x.l,x.c])}
    save(name,out);console.log(name)
  }
}

// ---- one trade ----------------------------------------------------------------------------------------
const cost=new CostModel({borrowFeeAnnual:.01})
// bars: [[minute,o,h,l,c]] raw; closeMin: minutes from open to the close; close: official raw close
export function trade(bars,atr,close,closeMin,date,{stress=1}={}){
  const or=bars.filter(b=>b[0]>=0&&b[0]<5);if(!or.length)return null
  const hi=Math.max(...or.map(b=>b[2])),lo=Math.min(...or.map(b=>b[3])),o0=or[0][1],c0=or.at(-1)[4]
  const sgn=Math.sign(c0-o0);if(!sgn)return null
  const slip=p=>stress?Math.max(.01,.0005*p)*stress:0,sd=.1*atr
  const later=bars.filter(b=>b[0]>=5&&b[0]<closeMin)
  const i=later.findIndex(b=>sgn>0?b[2]>=hi:b[3]<=lo);if(i<0)return null
  const e=later[i],ref=sgn>0?Math.max(hi,e[1]):Math.min(lo,e[1]),entry=ref+sgn*slip(ref)
  const qty=Math.floor(Math.min(.01*BOOK/sd,.2*BOOK/entry));if(qty<1)return null
  const stop=entry-sgn*sd;let exit=null,how='close',xm=closeMin
  for(const b of later.slice(i)){
    if(sgn>0?b[3]<=stop:b[2]>=stop){const r=b===e?stop:sgn>0?Math.min(stop,b[1]):Math.max(stop,b[1]);exit=r-sgn*slip(r);how=b===e?'stop-entry-bar':'stop';xm=b[0]+1;break}
  }
  exit??=close
  const o=openUtc(date),te=o+(e[0]+1)*60e3,tx=o+xm*60e3
  const fees=stress?cost.fees(sgn>0?'buy':'sell',qty,entry,te)+cost.fees(sgn>0?'sell':'buy',qty,exit,tx)+(sgn<0?cost.borrow(qty*entry,tx-te):0):0
  return {side:sgn>0?'long':'short',qty,entry:+entry.toFixed(4),exit:+exit.toFixed(4),how,net:money(sgn*qty*(exit-entry)-fees)}
}

export function stats(trades,{boot=0}={}){
  const byDay=new Map(),years={};for(const t of trades){byDay.set(t.d,(byDay.get(t.d)??0)+t.net);years[t.d.slice(0,4)]=money((years[t.d.slice(0,4)]??0)+t.net)}
  const v=[...byDay.keys()].sort().map(d=>byDay.get(d));let cum=0,peak=0,dd=0
  for(const x of v){cum+=x;peak=Math.max(peak,cum);dd=Math.max(dd,(peak-cum)/(BOOK+peak))}
  const net=trades.reduce((s,t)=>s+t.net,0),s={n:trades.length,net:money(net),perTrade:trades.length?money(net/trades.length):0,years,dd:+dd.toFixed(4),
    positiveDays:v.length?+(v.filter(x=>x>0).length/v.length).toFixed(3):null,stoppedInEntryBar:trades.filter(t=>t.how==='stop-entry-bar').length}
  if(boot){let a=12345;const rand=()=>(a=Math.imul(a,1103515245)+12345>>>0)/4294967296,sums=[]
    for(let i=0;i<boot;i++){let x=0;for(let j=0;j<v.length;j++)x+=v[Math.floor(rand()*v.length)];sums.push(x)}
    sums.sort((x,y)=>x-y);s.ci95=[money(sums[Math.floor(boot*.025)]),money(sums[Math.floor(boot*.975)])]}
  return s
}

function run(){
  const picks=inPlay(universe(),allOpens()),cal=new Map(load('../im/calendar.json.gz').map(x=>[x.date,x.close]))
  const sim=(from,to,stress)=>{const out=[];let month=null,mins={}
    for(const d of Object.keys(picks).sort().filter(d=>d>=from&&d<=to)){
      if(d.slice(0,7)!==month){month=d.slice(0,7);mins=has(`minute/${month}.json.gz`)?load(`minute/${month}.json.gz`):{}}
      const [h,m]=cal.get(d).split(':').map(Number),closeMin=(h*60+m)-(9*60+30)
      for(const p of picks[d]){const b=mins[d]?.[p.k];if(!b)continue;const t=trade(b,p.atr,p.close,closeMin,d,{stress});if(t)out.push({d,k:p.k,rv:+p.rv.toFixed(2),...t})}}
    return out}
  const res={check2023:{gross:stats(sim('2023-01-01','2023-12-31',0)),net:stats(sim('2023-01-01','2023-12-31',1))}}
  const base=sim('2024-01-01','2026-12-18',1),stress=sim('2024-01-01','2026-12-18',3),gross=sim('2024-01-01','2026-12-18',0)
  const b=stats(base,{boot:10000}),s=stats(stress)
  res.oos={gross:stats(gross),base:b,stress:{net:s.net,perTrade:s.perTrade,dd:s.dd}}
  res.pass={net:b.net>0,stress:s.net>0,ci:b.ci95[0]>0,years:['2024','2025','2026'].filter(y=>(b.years[y]??0)>0).length>=2,drawdown:b.dd<.25}
  res.pass.all=Object.values(res.pass).every(Boolean)
  fs.writeFileSync(new URL('results.json',import.meta.url),JSON.stringify(res,null,1)+'\n')
  console.log(JSON.stringify(res,null,1))
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  Promise.resolve().then(()=>({daily,open,minute,run}[cmd]??(()=>{throw Error('usage: daily | open | minute | run')}))()).catch(e=>{console.error(e);process.exit(1)})
}
