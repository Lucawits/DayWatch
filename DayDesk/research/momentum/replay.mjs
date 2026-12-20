// Replay of the momentum rules (PLAN.md) on Alpaca SIP data, 2024-01-02 to 2026-12-18. A replay, not proof:
// this data was read by earlier rounds. Read-only data calls; keys from DAYWATCH_DATA_KEY / _SECRET.
// node research/momentum/replay.mjs daily | minute | news | ticks | run
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {get,openUtc,etDate} from '../daily/fetch.mjs'
import {NO_HL} from '../orb/orb.mjs'
import {CostModel} from '../../quant/src/costs.mjs'
import {P,arm,play,shares,Day} from './rules.mjs'

const STORE=new URL('../../.automation/momentum/',import.meta.url),HERE=new URL('./',import.meta.url)
const DAILY=new URL('../../.automation/daily/daily/',import.meta.url)
export const FROM='2024-01-02',TO='2026-12-18',EQUITY=25000
// Alpaca's news archive starts 2026-04-29 (PLAN.md): the news filter can only be applied from May 2026.
export const NEWS_FROM='2026-05-01'
// root: the data store (the replay's by default; decide.mjs keeps its 2017–2023 test data in a subfolder).
export const save=(n,v,root=STORE)=>{fs.mkdirSync(new URL('.',new URL(n,root)),{recursive:true});fs.writeFileSync(new URL(n,root),zlib.gzipSync(JSON.stringify(v)))}
export const load=(n,root=STORE)=>JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(n,root))))
export const has=(n,root=STORE)=>fs.existsSync(new URL(n,root))
const iso=t=>new Date(t).toISOString(),money=x=>Math.round(x*100)/100
export async function pages(url){const out={};let token=''
  do{const j=await get(url+(token?'&page_token='+token:''));for(const [k,v] of Object.entries(j.bars??j.trades??{}))(out[k]??=[]).push(...v);token=j.next_page_token}while(token)
  return out}

// ---- 1. daily bars with highs and lows; candidate symbol-days -------------------------------------------
// Round-3 store (raw close c, split-adjusted close ac) gives the split factor F = c/ac for each day, so prior close
// and the 20-day average volume are put in day-t shares: prevClose = ac[t-1]·F[t], avgVol = mean(v[i]·F[i])/F[t].
export async function daily({from=FROM,to=TO,root=STORE,since='2023-11-01'}={}){
  const src={}
  for(const f of fs.readdirSync(DAILY).sort())for(const [k,x] of Object.entries(JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(f,DAILY)))))){
    const i0=x.d.findIndex(d=>d>=since),i1=x.d.findLastIndex(d=>d<=to);if(i0<0||i1<i0||!x.c.slice(i0,i1+1).some(c=>c<=25))continue
    const j=Math.max(0,i0-21);src[k]={d:x.d.slice(j),c:x.c.slice(j),ac:x.ac.slice(j),v:x.v.slice(j)}}
  const ctxOf=x=>{const m=new Map();for(let t=21;t<x.d.length;t++){if(x.d[t]<from||x.d[t]>to)continue
    const F=x.c[t]/x.ac[t];let s=0;for(let i=t-20;i<t;i++)s+=x.v[i]*(x.c[i]/x.ac[i])
    m.set(x.d[t],[x.ac[t-1]*F,s/20/F])}return m}
  const syms=Object.keys(src).sort(),cand={};let n=0
  for(let i=0;i<syms.length;i+=200){const batch=syms.slice(i,i+200),ctx=Object.fromEntries(batch.map(k=>[k,ctxOf(src[k])]))
    const got=await pages(`https://data.alpaca.markets/v2/stocks/bars?symbols=${batch.join(',')}&timeframe=1Day&start=${from}&end=${to}T23:59:59Z&adjustment=raw&feed=sip&limit=10000`)
    for(const [k,bars] of Object.entries(got))for(const b of bars){const d=etDate(Date.parse(b.t)),c=ctx[k]?.get(d);if(!c)continue
      const [pc,av]=c;if(b.h>=1.1*pc&&b.l<=P.maxPx&&b.h>=P.minPx&&b.v>=1.154*av){(cand[d]??={})[k]=[pc,av];n++}}
    console.log(Math.min(i+200,syms.length),'of',syms.length,'symbols',n,'candidate symbol-days')}
  save('candidates.json.gz',cand,root);console.log('days',Object.keys(cand).length,'candidates',n)
}

// ---- 2. 1-minute bars 09:30–11:31 for the candidates ---------------------------------------------------
export async function minute({root=STORE}={}){
  const cand=load('candidates.json.gz',root),days=Object.keys(cand).sort()
  for(const month of [...new Set(days.map(d=>d.slice(0,7)))]){const name=`minute/${month}.json.gz`;if(has(name,root))continue
    const out={}
    for(const d of days.filter(x=>x.startsWith(month))){const o=openUtc(d),syms=Object.keys(cand[d]);out[d]={}
      for(let i=0;i<syms.length;i+=100){const got=await pages(`https://data.alpaca.markets/v2/stocks/bars?symbols=${syms.slice(i,i+100).join(',')}&timeframe=1Min&start=${iso(o)}&end=${iso(o+122*60e3)}&adjustment=raw&feed=sip&limit=10000`)
        for(const [k,bars] of Object.entries(got))out[d][k]=bars.map(b=>[(Date.parse(b.t)-o)/60e3,b.o,b.h,b.l,b.c,b.v])}}
    save(name,out,root);console.log(name,Object.values(out).reduce((s,x)=>s+Object.keys(x).length,0),'symbol-days')}
}

// ---- 3. news: creation times of items naming each candidate, from 24h before the open to 11:00 -----------
async function news(){
  const cand=load('candidates.json.gz'),days=Object.keys(cand).sort()
  for(const month of [...new Set(days.map(d=>d.slice(0,7)))]){const name=`news/${month}.json.gz`;if(has(name)||month<NEWS_FROM.slice(0,7))continue
    const out={}
    for(const d of days.filter(x=>x.startsWith(month))){const o=openUtc(d),syms=Object.keys(cand[d]);out[d]={}
      for(let i=0;i<syms.length;i+=50){const batch=syms.slice(i,i+50),want=new Set(batch);let token=''
        do{const j=await get(`https://data.alpaca.markets/v1beta1/news?symbols=${batch.join(',')}&start=${iso(o-24*3600e3)}&end=${iso(o+90*60e3)}&limit=50&sort=asc`+(token?'&page_token='+token:''))
          for(const it of j.news??[])for(const k of it.symbols??[])if(want.has(k))(out[d][k]??=[]).push(Date.parse(it.created_at))
          token=j.next_page_token}while(token)}}
    save(name,out);console.log(name,Object.values(out).reduce((s,x)=>s+Object.keys(x).length,0),'symbol-days with news')}
}

// ---- 4. simulation --------------------------------------------------------------------------------------
export const CASES={
  base:{slip:p=>Math.max(.01,.0025*p),cost:new CostModel({commissionPerShare:0,minimumCommission:0})},
  stress:{slip:p=>Math.max(.02,.005*p),cost:new CostModel({commissionPerShare:0,minimumCommission:0})},
  optimistic:{slip:p=>Math.max(.01,.0005*p),cost:new CostModel({commissionPerShare:0,minimumCommission:0})},
  ibkr:{slip:p=>Math.max(.01,.0025*p),cost:new CostModel({commissionPerShare:.0035,minimumCommission:.35,maxCommissionFraction:.01})}
}
export function* months(kind,root=STORE){for(const f of fs.readdirSync(new URL(kind+'/',root)).sort())yield [f.slice(0,7),load(`${kind}/${f}`,root)]}
export const toBars=rows=>{const b=[];for(const [i,o,h,l,c,v] of rows)if(i>=0&&i<=P.exitBar+1)b[i]={o,h,l,c,v};return b}

// One session: one position at a time; biggest gainer first when several arm in the same minute.
// variant {entry, exit, rr} and accept(c, m, order) are the decision layer (DECISIONS.md); defaults are the rules.
export function session(date,cands,{slip,cost,newsRequired=true,prints=()=>null,onAmbiguous=()=>{},variant={},accept=()=>true,armOf=null}){
  const day=new Day(EQUITY),o=openUtc(date),out=[];let free=0
  for(let m=0;m<=P.lastScan;m++){if(m<free)continue
    const armed=[]
    for(const c of cands){if(!day.canTrade(c.k))continue
      const t=o+(m+1)*60e3,news=!newsRequired||(c.news??[]).some(x=>x<=t&&x>=t-P.newsHours*3600e3)
      const ord=armOf?armOf(c,m):arm(c.bars,m,{prevClose:c.pc,avgVol:c.av,news},{entry:variant.entry,rr:variant.rr});if(ord&&accept(c,m,ord))armed.push({c,ord})}
    if(!armed.length)continue
    armed.sort((a,b)=>b.ord.up-a.ord.up||(a.c.k<b.c.k?-1:1))
    const {c,ord}=armed[0]
    const r=play(c.bars,m,ord,{slip,exit:variant.exit,prints:i=>{onAmbiguous(c.k,i);return prints(c.k,i,c.bars[i])}});if(!r)continue
    const qty=shares(EQUITY,ord,r.fill);if(qty<1)continue
    const fees=cost.fees('buy',qty,r.fill,o+r.entryBar*60e3)+cost.fees('sell',qty,r.exit,o+r.exitBar*60e3)
    const net=money(qty*(r.exit-r.fill)-fees);day.record(c.k,net)
    out.push({d:date,k:c.k,m,qty,fill:+r.fill.toFixed(4),exit:+r.exit.toFixed(4),how:r.how,net,R:+((r.exit-r.fill)/ord.risk).toFixed(2)})
    free=r.exitBar}
  return out
}

export function candidatesFor(cand,minute,news,d){return Object.entries(minute[d]??{}).filter(([k])=>cand[d]?.[k]).map(([k,rows])=>({k,bars:toBars(rows),pc:cand[d][k][0],av:cand[d][k][1],news:news[d]?.[k]}))}

// Prints of one minute, kept only if they reproduce the bar's high and low (as in the ORB study).
export const printKey=(d,k,i)=>`${d}|${k}|${i}`
export function printsFrom(store,d){return (k,i,b)=>{const p=store[printKey(d,k,i)];if(!p||!b)return null
  const mx=Math.max(...p),mn=Math.min(...p);return Math.abs(mx-b.h)<1e-6&&Math.abs(mn-b.l)<1e-6?p:null}}

async function ticks(){
  const cand=load('candidates.json.gz'),store=has('prints.json.gz')?load('prints.json.gz'):{},want=new Set()
  const newsAll={};for(const [,n] of months('news'))Object.assign(newsAll,n)
  for(const [,minute] of months('minute'))for(const d of Object.keys(minute).sort()){const cs=candidatesFor(cand,minute,newsAll,d)
    for(const c of Object.values(CASES))for(const newsRequired of d>=NEWS_FROM?[true,false]:[false])session(d,cs,{...c,newsRequired,onAmbiguous:(k,i)=>want.add(printKey(d,k,i))})}
  await fetchPrints(want,store)
}
// SIP prints for the minutes in want (keys from printKey), kept in prints.json.gz under root.
// Batched: all symbols that need the same minute of the same day go in one request (up to 100 symbols), which
// returns exactly what one request per symbol would.
export async function fetchPrints(want,store,root=STORE){
  const groups=new Map()
  for(const key of want){if(key in store)continue;const [d,k,i]=key.split('|');const g=d+'|'+i;(groups.get(g)??groups.set(g,[]).get(g)).push(k)}
  let n=0,keys=0
  for(const [g,ks] of groups){const [d,i]=g.split('|'),t=openUtc(d)+(+i)*60e3
    for(let j=0;j<ks.length;j+=100){const b=ks.slice(j,j+100)
      const got=await pages(`https://data.alpaca.markets/v2/stocks/trades?symbols=${b.join(',')}&start=${iso(t)}&end=${iso(t+60e3)}&feed=sip&limit=10000`)
      for(const k of b)store[d+'|'+k+'|'+i]=(got[k]??[]).filter(x=>!(x.c??[]).some(c=>NO_HL.has(c))).map(x=>x.p)
      keys+=b.length}
    if(++n%500===0){save('prints.json.gz',store,root);console.log(n,'of',groups.size,'minute groups,',keys,'symbol-minutes')}}
  save('prints.json.gz',store,root);console.log('prints',want.size,'minutes,',keys,'fetched in',groups.size,'groups')
  return store
}

export function summarize(trades){
  const byDay=new Map(),years={},weeks=new Map()
  for(const t of trades){byDay.set(t.d,(byDay.get(t.d)??0)+t.net);years[t.d.slice(0,4)]=money((years[t.d.slice(0,4)]??0)+t.net)
    const w=isoWeek(t.d);weeks.set(w,(weeks.get(w)??0)+t.net)}
  const v=[...byDay.keys()].sort().map(d=>byDay.get(d));let cum=0,peak=0,dd=0
  for(const x of v){cum+=x;peak=Math.max(peak,cum);dd=Math.max(dd,(peak-cum)/(EQUITY+peak))}
  const wins=trades.filter(t=>t.net>0),losses=trades.filter(t=>t.net<=0),net=trades.reduce((s,t)=>s+t.net,0)
  let a=12345;const rand=()=>(a=Math.imul(a,1103515245)+12345>>>0)/4294967296,sums=[]
  for(let i=0;i<5000&&v.length;i++){let x=0;for(let j=0;j<v.length;j++)x+=v[Math.floor(rand()*v.length)];sums.push(x)}
  sums.sort((x,y)=>x-y)
  return {trades:trades.length,net:money(net),winRate:+(wins.length/(trades.length||1)).toFixed(3),
    avgWin:money(wins.reduce((s,t)=>s+t.net,0)/(wins.length||1)),avgLoss:money(losses.reduce((s,t)=>s+t.net,0)/(losses.length||1)),
    avgR:+(trades.reduce((s,t)=>s+t.R,0)/(trades.length||1)).toFixed(3),daysTraded:v.length,positiveDays:+(v.filter(x=>x>0).length/(v.length||1)).toFixed(3),
    weeks:weeks.size,positiveWeeks:+([...weeks.values()].filter(x=>x>0).length/(weeks.size||1)).toFixed(3),
    worstDrawdown:+dd.toFixed(4),ci95:sums.length?[money(sums[Math.floor(sums.length*.025)]),money(sums[Math.floor(sums.length*.975)])]:null,years,
    exits:Object.fromEntries([...new Set(trades.map(t=>t.how))].map(h=>[h,trades.filter(t=>t.how===h).length]))}
}
function isoWeek(d){const t=new Date(d+'T12:00:00Z');t.setUTCDate(t.getUTCDate()+3-((t.getUTCDay()+6)%7));const y=new Date(Date.UTC(t.getUTCFullYear(),0,4))
  return t.getUTCFullYear()+'-W'+String(1+Math.round(((t-y)/864e5-3+((y.getUTCDay()+6)%7))/7)).padStart(2,'0')}

function run(){
  const cand=load('candidates.json.gz'),store=has('prints.json.gz')?load('prints.json.gz'):{}
  const newsAll={};for(const [,n] of months('news'))Object.assign(newsAll,n)
  // full: no news filter, whole period. news: the same days from NEWS_FROM, with and without the news filter.
  const full={},withNews={},withoutNews={};for(const name of Object.keys(CASES)){full[name]=[];withNews[name]=[];withoutNews[name]=[]}
  let amb=0,resolved=0
  for(const [,minute] of months('minute'))for(const d of Object.keys(minute).sort()){const cs=candidatesFor(cand,minute,newsAll,d),pr=printsFrom(store,d)
    for(const [name,c] of Object.entries(CASES)){
      const t=session(d,cs,{...c,newsRequired:false,prints:(k,i,b)=>{const p=pr(k,i,b);if(name==='base'){amb++;if(p)resolved++};return p}})
      full[name].push(...t)
      if(d>=NEWS_FROM){withoutNews[name].push(...t);withNews[name].push(...session(d,cs,{...c,newsRequired:true,prints:pr}))}}}
  const sum=o=>Object.fromEntries(Object.entries(o).map(([k,t])=>[k,summarize(t)]))
  const res={note:'Replay on data read by earlier rounds; not evidence of an edge.',equity:EQUITY,
    candidateSymbolDays:Object.values(cand).reduce((s,x)=>s+Object.keys(x).length,0),ambiguousBarsBase:{total:amb,resolvedFromPrints:resolved},
    full:{period:[FROM,TO],newsFilter:false,...sum(full)},
    newsPeriod:{period:[NEWS_FROM,TO],withNews:sum(withNews),withoutNews:sum(withoutNews)},
    sampleTrades:full.base.slice(0,5)}
  fs.mkdirSync(new URL('results/',HERE),{recursive:true});fs.writeFileSync(new URL('results/replay.json',HERE),JSON.stringify(res,null,1)+'\n')
  save('trades-base.json.gz',{full:full.base,withNews:withNews.base});console.log(JSON.stringify(res,null,1))
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  Promise.resolve().then(()=>({daily,minute,news,ticks,run}[cmd]??(()=>{throw Error('usage: daily | minute | news | ticks | run')}))()).catch(e=>{console.error(e);process.exit(1)})
}
