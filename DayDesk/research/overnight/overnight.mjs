// Round 7 (PLAN.md): hold SPY overnight, closing auction to the next opening auction, at IBKR Canada costs.
// Research only: nothing here places an order. Read-only Alpaca market data (keys from the environment) and Yahoo.
// node research/overnight/overnight.mjs fetch | test
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {get} from '../daily/fetch.mjs'
import {CostModel} from '../../quant/src/costs.mjs'

const STORE=new URL('../../.automation/overnight/',import.meta.url),OUT=new URL('results.json',import.meta.url)
export const SYMS=['SPY','QQQ','IWM'],PRIMARY='SPY',FROM='2007-01-03',TO='2026-12-18',SIP_FROM='2016-01-04'
export const BOOK=100000,WITHHOLD=.85,STRESS=2e-4,CAT=3e-5
const money=x=>Math.round(x*100)/100
const save=(n,v)=>{fs.mkdirSync(STORE,{recursive:true});fs.writeFileSync(new URL(n,STORE),zlib.gzipSync(JSON.stringify(v)))}
const load=n=>JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(n,STORE))))
const ET=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}),etDay=ms=>ET.format(new Date(ms))
const ibkr=new CostModel({commissionPerShare:.005,minimumCommission:1,maxCommissionFraction:.01})
export const fees=(side,qty,px,ts)=>ibkr.fees(side,qty,px,ts)+CAT*qty

// ---- data ----------------------------------------------------------------------------------------------
async function yahoo(sym){
  const url=`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?period1=${Date.parse('2006-12-01')/1000}&period2=${Date.parse('2027-01-01')/1000}&interval=1d&events=div,splits&includeAdjustedClose=false`
  for(let i=0;;i++){try{const r=await fetch(url,{headers:{'user-agent':'Mozilla/5.0'},signal:AbortSignal.timeout(30000)});if(r.ok)return (await r.json()).chart.result[0];throw Error(r.status)}
    catch(e){if(i>4)throw e;await new Promise(r=>setTimeout(r,2000*2**i))}}
}
async function paged(url,key,sym){const out=[];let token=''
  do{const j=await get(url+(token?'&page_token='+token:''));out.push(...(j[key]?.[sym]??[]));token=j.next_page_token}while(token)
  return out}
async function fetchAll(){
  for(const s of SYMS){const y=await yahoo(s)
    const au=await paged(`https://data.alpaca.markets/v2/stocks/auctions?symbols=${s}&start=${SIP_FROM}&end=${TO}&feed=sip&limit=10000`,'auctions',s)
    const bars=await paged(`https://data.alpaca.markets/v2/stocks/bars?symbols=${s}&timeframe=1Day&start=${SIP_FROM}&end=${TO}&adjustment=raw&feed=sip&limit=10000`,'bars',s)
    save(s+'.json.gz',{yahoo:y,auctions:au,bars});console.log(s,y.timestamp.length,'yahoo days,',au.length,'auction days,',bars.length,'SIP bars')}
}

// ---- series --------------------------------------------------------------------------------------------
// Largest print of the opening (condition O) and closing (condition 6) auctions.
export function auctionPrices(a){const big=(l,c)=>{let b=null;for(const x of l??[])if(x.c===c&&(!b||x.s>b.s))b=x;return b?.p??null}
  return {o:big(a.o,'O'),c:big(a.c,'6')}}
// date -> {o, c, src}; dividends: ex-date -> amount; splits: dates
export function series(raw){
  const y=raw.yahoo,q=y.indicators.quote[0],px=new Map(),fallback={o:0,c:0}
  for(let i=0;i<y.timestamp.length;i++){const d=etDay(y.timestamp[i]*1000);if(d<FROM||d>=SIP_FROM)continue
    if(q.open[i]>0&&q.close[i]>0)px.set(d,{o:q.open[i],c:q.close[i],src:'yahoo'})}
  const bar=new Map(raw.bars.map(b=>[etDay(Date.parse(b.t)),b]))
  const auc=new Map(raw.auctions.map(a=>[a.d,auctionPrices(a)]))
  for(const [d,b] of bar){if(d<SIP_FROM||d>TO)continue;const a=auc.get(d)??{}
    if(a.o==null)fallback.o++;if(a.c==null)fallback.c++
    px.set(d,{o:a.o??b.o,c:a.c??b.c,src:'sip'})}
  const div=new Map(Object.values(y.events?.dividends??{}).map(e=>[etDay(e.date*1000),e.amount]))
  const splits=new Set(Object.values(y.events?.splits??{}).map(e=>etDay(e.date*1000)))
  return {px,div,splits,fallback}
}
const closeTs=d=>Date.parse(d+'T21:00:00Z'),openTs=d=>Date.parse(d+'T14:30:00Z')
// One night: buy at the close of d0, sell at the open of d1. stress: each fill worse by that fraction.
export function night(d0,p0,d1,p1,dividend=0,stress=0){
  const buy=p0.c*(1+stress),sell=p1.o*(1-stress),qty=Math.floor(BOOK/p0.c)
  const f=fees('buy',qty,buy,closeTs(d0))+fees('sell',qty,sell,openTs(d1))
  return {d:d1,qty,buy:+buy.toFixed(4),sell:+sell.toFixed(4),div:money(dividend*qty*WITHHOLD),net:money(qty*(sell-buy)+dividend*qty*WITHHOLD-f)}
}
export function nights(s,{stress=0,from=FROM,to=TO}={}){
  const days=[...s.px.keys()].sort().filter(d=>d>=from&&d<=to),out=[];let skipped=0
  for(let i=0;i+1<days.length;i++){const d0=days[i],d1=days[i+1];if(s.splits.has(d1)){skipped++;continue}
    out.push(night(d0,s.px.get(d0),d1,s.px.get(d1),s.div.get(d1)??0,stress))}
  return {trades:out,skipped}
}
// gross comparisons on the same $100,000: holding all the time (close to close + dividends) and the daytime leg
export function comparisons(s){
  const days=[...s.px.keys()].sort(),hold=[],day=[]
  for(let i=0;i+1<days.length;i++){const a=s.px.get(days[i]),b=s.px.get(days[i+1]),q=Math.floor(BOOK/a.c),q2=Math.floor(BOOK/b.o)
    hold.push({d:days[i+1],net:money(q*(b.c-a.c)+(s.div.get(days[i+1])??0)*q*WITHHOLD)});day.push({d:days[i+1],net:money(q2*(b.c-b.o))})}
  return {holdAllDay:summary(hold),daytimeOnly:summary(day)}
}

// ---- statistics ----------------------------------------------------------------------------------------
function isoWeek(d){const t=new Date(d+'T12:00:00Z');t.setUTCDate(t.getUTCDate()+3-((t.getUTCDay()+6)%7));const y=new Date(Date.UTC(t.getUTCFullYear(),0,4))
  return t.getUTCFullYear()+'-W'+String(1+Math.round(((t-y)/864e5-3+((y.getUTCDay()+6)%7))/7)).padStart(2,'0')}
const share=m=>{const v=[...m.values()];return +(v.filter(x=>x>0).length/v.length).toFixed(3)}
export function summary(tr,{boot=0}={}){
  const years={},wk=new Map(),mo=new Map();let cum=0,peak=0,dd=0
  for(const t of tr){years[t.d.slice(0,4)]=money((years[t.d.slice(0,4)]??0)+t.net);wk.set(isoWeek(t.d),(wk.get(isoWeek(t.d))??0)+t.net);mo.set(t.d.slice(0,7),(mo.get(t.d.slice(0,7))??0)+t.net)
    cum+=t.net;peak=Math.max(peak,cum);dd=Math.max(dd,(peak-cum)/(BOOK+peak))}
  const v=tr.map(t=>t.net),n=v.length,m=v.reduce((a,b)=>a+b,0)/n,sd=Math.sqrt(v.reduce((a,b)=>a+(b-m)**2,0)/(n-1))
  const s={n,net:money(m*n),years,dd:+dd.toFixed(4),sharpe:+(m/sd*Math.sqrt(252)).toFixed(3),positiveNights:+(v.filter(x=>x>0).length/n).toFixed(3),positiveWeeks:share(wk),positiveMonths:share(mo)}
  if(boot){let a=12345;const rand=()=>(a=Math.imul(a,1103515245)+12345>>>0)/4294967296,sums=[]
    for(let i=0;i<boot;i++){let x=0;for(let j=0;j<n;j++)x+=v[Math.floor(rand()*n)];sums.push(x)}
    sums.sort((x,y)=>x-y);s.ci95=[money(sums[Math.floor(boot*.025)]),money(sums[Math.floor(boot*.975)])];s.ci99=[money(sums[Math.floor(boot*.005)]),money(sums[Math.floor(boot*.995)])]}
  return s
}
export function verdict(base,stress){
  const yrs=Object.values(base.years).filter(x=>x>0).length
  const p={net:base.net>0,ci:base.ci95[0]>0,stress:stress.net>0,years:yrs>=14,drawdown:base.dd<.25}
  return {...p,positiveYears:yrs,of:Object.keys(base.years).length,all:Object.values(p).every(Boolean)}
}
export function guardOnce(url){if(fs.existsSync(url))throw Error(`${fileURLToPath(url)} exists: the test runs once (PLAN.md)`)}

function test(){
  guardOnce(OUT);const res={period:[FROM,TO],primary:PRIMARY,costs:'IBKR Pro Fixed; stress 2 bp a fill'}
  for(const sym of SYMS){const s=series(load(sym+'.json.gz')),b=nights(s),st=nights(s,{stress:STRESS})
    res[sym]={fallbackPrints:s.fallback,skippedSplitNights:b.skipped,dividendNights:b.trades.filter(t=>t.div>0).length,
      base:summary(b.trades,{boot:10000}),stress:summary(st.trades),
      afterPublication:summary(nights(s,{from:'2009-01-01'}).trades),gross:comparisons(s)}
    res[sym].verdict=verdict(res[sym].base,res[sym].stress)}
  res.pass=res[PRIMARY].verdict
  fs.writeFileSync(OUT,JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify(res,null,1))
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  Promise.resolve().then(()=>({fetch:fetchAll,test}[cmd]??(()=>{throw Error('usage: fetch | test')}))()).catch(e=>{console.error(e);process.exit(1)})
}
