// Round 5 (PLAN.md): market-neutral long/short in large caps, entered in the opening auction and closed in the
// closing auction, at Alpaca's cost schedule. Research only: no order is placed by any of this.
// node research/longshort/longshort.mjs rows | check | auctions | dev | test
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {CostModel} from '../../quant/src/costs.mjs'
import {stats} from '../orb/orb.mjs'
import {dayIndex,sharpe,weeks,robust,auctionPrint} from '../auction/auction.mjs'
import {loadRows,F} from '../auction/data.mjs'
import {get,openUtc} from '../daily/fetch.mjs'
import {STORE,writeRows,yahooBars as yahooBarsAll} from './yahoo.mjs'

const HERE=new URL('./',import.meta.url),AUCTION=new URL('../../.automation/auction/',import.meta.url)
const money=x=>Math.round(x*100)/100
export const BOOK=100000,MINPX=10,STRESS=3e-4,CAT=3e-5
export const PERIODS={dev:['2016-01-01','2020-12-31'],A:['2021-01-01','2026-12-18'],B:['2000-01-01','2015-12-31']}
export const GRID=[];for(const signal of ['r1','r5','r20','att'])for(const N of [10,25])for(const U of [500,1000])GRID.push({id:`${signal}-n${N}-u${U}`,signal,N,U})

// Alpaca: no commission, no borrow fee on easy-to-borrow shorts; SEC fee and FINRA TAF on sells (dated in
// CostModel); CAT fee assumed at $0.00003 a share on every fill. commission: per-share sensitivity (old model).
export const costModel=(commission=0)=>new CostModel({commissionPerShare:commission,minimumCommission:commission?1:0,borrowFeeAnnual:0})

// The U largest names by 20-day dollar volume with prior close ≥ $10 (ties by symbol index).
export function universe(R,s,e,U){const ids=[];for(let i=s;i<e;i++)if(R.px[i]>=MINPX)ids.push(i)
  return ids.sort((a,b)=>R.dv[b]-R.dv[a]||R.sym[a]-R.sym[b]).slice(0,U)}

// Reversal: long the N lowest and short the N highest past returns. Attention: short the N highest volume
// ratios among up days, long the N lowest volume ratios.
export function legs(R,ids,{signal,N}){
  if(signal==='att'){
    const shorts=ids.filter(i=>R.r1[i]>0).sort((a,b)=>R.vr[b]-R.vr[a]||R.sym[a]-R.sym[b]).slice(0,N),sh=new Set(shorts)
    const longs=ids.filter(i=>!sh.has(i)).sort((a,b)=>R.vr[a]-R.vr[b]||R.sym[a]-R.sym[b]).slice(0,N)
    return {longs,shorts}}
  const s=ids.slice().sort((a,b)=>R[signal][a]-R[signal][b]||R.sym[a]-R.sym[b])
  return {longs:s.slice(0,N),shorts:s.length>=2*N?s.slice(-N):[]}
}

const opens=new Map(),openAt=d=>opens.get(d)??opens.set(d,openUtc(d)).get(d)
// One position, auction to auction. stress: every fill 3 bp worse.
export function position(date,side,o,c,size,{stress=0,cost=costModel()}={}){
  const te=openAt(date),tx=te+390*60e3,adv=stress*STRESS
  const entry=side==='long'?o*(1+adv):o*(1-adv),exit=side==='long'?c*(1-adv):c*(1+adv),qty=Math.floor(size/entry);if(qty<1)return null
  const fees=side==='long'?cost.fees('buy',qty,entry,te)+cost.fees('sell',qty,exit,tx):cost.fees('sell',qty,entry,te)+cost.fees('buy',qty,exit,tx)
  const gross=side==='long'?qty*(exit-entry):qty*(entry-exit)
  return {qty,notional:qty*entry,net:money(gross-fees-2*CAT*qty)}
}

// prices(date, i) -> [open auction, close auction] or null (then the daily open and close are used, counted).
export function simulate(R,start,rule,[from,to],{prices=()=>null,...opt}={}){
  const out=[];out.fallback=0
  for(let d=0;d<R.days.length;d++){const date=R.days[d];if(date<from||date>to)continue
    const {longs,shorts}=legs(R,universe(R,start[d],start[d+1],rule.U),rule);if(!longs.length||!shorts.length)continue
    for(const [side,ids] of [['long',longs],['short',shorts]])for(const i of ids){const k=R.syms[R.sym[i]]
      let px=prices(date,k);if(!px){px=[R.o[i],R.c[i]];out.fallback++}
      const p=position(date,side,px[0],px[1],BOOK/rule.N,opt);if(p)out.push({d:date,k,side,...p})}}
  return out
}

// SIP rows rebuilt from the round-3 daily store with the $2M floor (round 4's rows.bin is left untouched).
function rows(){const SRC=new URL('../../.automation/daily/daily/',import.meta.url)
  writeRows((function*(){for(const f of fs.readdirSync(SRC).sort())yield* Object.entries(loadGz(new URL(f,SRC)))})(),'sip-rows')}

// Opening and closing auction prints (Alpaca /v2/stocks/auctions, SIP) for every symbol-day any rule picks in
// 2016–2026. Picks depend only on data known before the open. Open: largest print in the opening auction;
// close: largest print in the closing auction.
async function auctions(){
  const R=sipRows(),start=dayIndex(R),need=new Map()
  for(let d=0;d<R.days.length;d++){const date=R.days[d];if(date<PERIODS.dev[0]||date>PERIODS.A[1])continue
    const sets=new Map();for(const U of [500,1000])sets.set(U,universe(R,start[d],start[d+1],U))
    for(const rule of GRID){const {longs,shorts}=legs(R,sets.get(rule.U),rule);for(const i of [...longs,...shorts]){const k=R.syms[R.sym[i]];(need.get(k)??need.set(k,new Set()).get(k)).add(date)}}}
  const syms=[...need.keys()].sort(),out={};let req=0,found=0
  const big=a=>a?.length?a.reduce((b,x)=>x.s>b.s?x:b).p:null
  for(let b=0;b<syms.length;b+=50){const batch=syms.slice(b,b+50);let token=''
    do{const j=await get(`https://data.alpaca.markets/v2/stocks/auctions?symbols=${batch.join(',')}&start=${PERIODS.dev[0]}&end=${PERIODS.A[1]}&feed=sip&limit=10000`+(token?'&page_token='+token:''));req++
      for(const [k,list] of Object.entries(j.auctions??{}))for(const a of list){if(!need.get(k)?.has(a.d))continue
        const o=big(a.o),c=big(a.c);if(o>0&&c>0){out[a.d+'|'+k]=[o,c];found++}}
      token=j.next_page_token}while(token)
    console.log(b+batch.length,'of',syms.length,'symbols',req,'requests',found,'auction pairs')}
  fs.writeFileSync(new URL('auctions.json.gz',STORE),zlib.gzipSync(JSON.stringify(out)))
  console.log('done',found,'of',[...need.values()].reduce((s,x)=>s+x.size,0),'needed')
}
const auctionPrices=()=>{const A=loadGz(new URL('auctions.json.gz',STORE));return (d,k)=>A[d+'|'+k]??null}

const sipRows=()=>loadRows(STORE,'sip-rows')
const yahooRows=()=>loadRows(STORE,'yahoo-rows')
const loadGz=u=>JSON.parse(zlib.gunzipSync(fs.readFileSync(u)))

// Checks that read no returns: universe size per day, today's borrow flags for development picks, and the
// gap between the opening-auction print and the daily open for 200 random development picks.
async function check(){
  const res={}
  for(const [name,R,P] of [['sip',sipRows(),[PERIODS.dev[0],PERIODS.A[1]]],...(fs.existsSync(new URL('yahoo-rows.json',STORE))?[['yahoo',yahooRows(),PERIODS.B]]:[])]){
    const start=dayIndex(R);let min=Infinity,minDay=null,days=0,short1000=0
    for(let d=0;d<R.days.length;d++){if(R.days[d]<P[0]||R.days[d]>P[1])continue;days++
      let n=0;for(let i=start[d];i<start[d+1];i++)if(R.px[i]>=MINPX)n++
      if(n<1000)short1000++;if(n<min){min=n;minDay=R.days[d]}}
    res['universe_'+name]={days,minNamesWithPx10:min,minDay,daysUnder1000:short1000}
  }
  const R=sipRows(),start=dayIndex(R),A=loadGz(new URL('assets.json.gz',AUCTION)),picks=[]
  for(const rule of GRID){let s=0,etb=0,l=0,letb=0
    for(let d=0;d<R.days.length;d++){const date=R.days[d];if(date<PERIODS.dev[0]||date>PERIODS.dev[1])continue
      const {longs,shorts}=legs(R,universe(R,start[d],start[d+1],rule.U),rule)
      for(const i of shorts){s++;const a=A[R.syms[R.sym[i]]];if(a&&a[0]==='active'&&a[2])etb++;picks.push([date,i])}
      for(const i of longs){l++;const a=A[R.syms[R.sym[i]]];if(a&&a[0]==='active')letb++;picks.push([date,i])}}
    res['etb_'+rule.id]={shorts:s,etbToday:+(etb/s).toFixed(3),longsStillListed:+(letb/l).toFixed(3)}}
  let a=987654321;const rand=()=>(a=Math.imul(a,1103515245)+12345>>>0)/4294967296,gaps=[];let missing=0
  const seen=new Set();while(seen.size<200){const p=picks[Math.floor(rand()*picks.length)];const key=p[0]+'|'+p[1];if(seen.has(key))continue;seen.add(key)
    const [date,i]=p,k=R.syms[R.sym[i]],o=openUtc(date),iso=t=>new Date(t).toISOString();let best=null
    for(const [x,y] of [[o,o+5e3],[o+5e3,o+300e3]]){let token=''
      do{const j=await get(`https://data.alpaca.markets/v2/stocks/trades?symbols=${k}&start=${iso(x)}&end=${iso(y)}&feed=sip&limit=10000`+(token?'&page_token='+token:''))
        const b=auctionPrint(j.trades?.[k]??[]);if(b&&(!best||b.s>best.s))best=b;token=j.next_page_token}while(token)
      if(best&&best.s>=1000)break}
    if(best)gaps.push((best.p/R.o[i]-1)*1e4);else missing++}
  gaps.sort((x,y)=>x-y);const abs=gaps.map(Math.abs).sort((x,y)=>x-y),q=(v,p)=>+v[Math.floor(p*(v.length-1))].toFixed(2)
  res.auctionGapBp={n:gaps.length,missing,mean:+(gaps.reduce((s,x)=>s+x,0)/gaps.length).toFixed(2),median:q(gaps,.5),meanAbs:+(abs.reduce((s,x)=>s+x,0)/abs.length).toFixed(2),abs90:q(abs,.9),identical:abs.filter(x=>x<.01).length}
  fs.mkdirSync(new URL('results/',HERE),{recursive:true});fs.writeFileSync(new URL('results/check.json',HERE),JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify(res,null,1))
}

function dev(){
  const R=sipRows(),start=dayIndex(R),prices=auctionPrices(),rows=[]
  for(const rule of GRID){const t=simulate(R,start,rule,PERIODS.dev,{prices}),s=stats(t),days=new Set(t.map(x=>x.d)).size
    rows.push({id:rule.id,net:s.net,sharpe:+sharpe(t,PERIODS.dev,R).toFixed(2),dd:s.dd,days,positions:t.length,fallback:t.fallback,years:s.years});console.log(JSON.stringify(rows.at(-1)))}
  const ok=rows.filter(r=>r.days>=500).sort((a,b)=>b.sharpe-a.sharpe),chosen=ok[0]?.id??null
  const res={chosen,rules:rows}
  if(chosen){const rule=GRID.find(r=>r.id===chosen),t=simulate(R,start,rule,PERIODS.dev);res.chosenWithDailyOpenClose={net:stats(t).net,sharpe:+sharpe(t,PERIODS.dev,R).toFixed(2)}}
  fs.mkdirSync(new URL('results/',HERE),{recursive:true});fs.writeFileSync(new URL('results/dev.json',HERE),JSON.stringify(res,null,1)+'\n');console.log('chosen',chosen,JSON.stringify(res.chosenWithDailyOpenClose))
}

// 2016 overlap (development period): Yahoo's open-to-close return against the SIP auction-to-auction return and
// the SIP daily open-to-close return, for every picked symbol-day in 2016 that has all three.
function overlap(){
  const A=loadGz(new URL('auctions.json.gz',STORE)),R=sipRows(),sip=new Map()
  for(let i=0;i<R.n;i++){const d=R.days[R.day[i]];if(d<'2017')sip.set(d+'|'+R.syms[R.sym[i]],R.y[i])}
  const dA=[],dS=[];let pairs=0
  for(const [k,x] of yahooBarsAll())for(let t=0;t<x.d.length;t++){const d=x.d[t];if(d<'2016'||d>'2016-12-31')continue
    const key=d+'|'+k,a=A[key],y=sip.get(key);if(!a||y==null)continue;pairs++
    const yy=x.c[t]/x.o[t]-1;dA.push((yy-(a[1]/a[0]-1))*1e4);dS.push((yy-y)*1e4)}
  const sum=v=>{const s=v.slice().sort((a,b)=>a-b),abs=v.map(Math.abs).sort((a,b)=>a-b),q=(w,p)=>+w[Math.floor(p*(w.length-1))].toFixed(2)
    return {mean:+(v.reduce((a,b)=>a+b,0)/v.length).toFixed(2),median:q(s,.5),meanAbs:+(abs.reduce((a,b)=>a+b,0)/abs.length).toFixed(2),abs90:q(abs,.9),within1bp:+(abs.filter(x=>x<=1).length/abs.length).toFixed(3)}}
  const res={pairs,yahooMinusAuctionBp:sum(dA),yahooMinusSipDailyBp:sum(dS)}
  fs.writeFileSync(new URL('results/overlap.json',HERE),JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify(res,null,1))
}

function summary(R,t,P,boot){const s=stats(t,{boot});return {...s,sharpe:+sharpe(t,P,R).toFixed(2),...weeks(t)}}
function test(){
  const id=JSON.parse(fs.readFileSync(new URL('results/dev.json',HERE))).chosen,rule=GRID.find(r=>r.id===id),res={rule:id}
  for(const [name,R,P] of [['A',sipRows(),PERIODS.A],['B',yahooRows(),PERIODS.B]]){
    const prices=name==='A'?auctionPrices():()=>null,start=dayIndex(R)
    const base=simulate(R,start,rule,P,{prices}),stress=simulate(R,start,rule,P,{prices,stress:1}),old=simulate(R,start,rule,P,{prices,cost:costModel(.005)})
    const yrs=summary(R,base,P,10000)
    res[name]={base:yrs,stress:{net:stats(stress).net,years:stats(stress).years,dd:stats(stress).dd},
      commission005:{net:stats(old).net},longLegOnly:summary(R,base.filter(x=>x.side==='long'),P,10000),
      shortLegOnly:{net:stats(base.filter(x=>x.side==='short')).net},robust:robust(base),dailyPriceFallback:base.fallback,positions:base.length}}
  const ok=x=>{const ys=Object.values(x.base.years);return {net:x.base.net>0,stress:x.stress.net>0,ci:x.base.ci95[0]>0,years:ys.filter(v=>v>0).length>=.7*ys.length,drawdown:x.base.dd<.15}}
  res.pass={A:ok(res.A),B:ok(res.B)};res.pass.all=[...Object.values(res.pass.A),...Object.values(res.pass.B)].every(Boolean)
  fs.writeFileSync(new URL('results/test.json',HERE),JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify(res,null,1))
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  Promise.resolve().then(()=>({rows,check,auctions,dev,overlap,test}[cmd]??(()=>{throw Error('usage: rows | check | auctions | dev | overlap | test')}))()).catch(e=>{console.error(e);process.exit(1)})
}
