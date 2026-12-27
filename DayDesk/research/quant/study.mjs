// Applies the seven methods in numerics.mjs (STUDY.md). Research only: nothing here places an order.
//   node research/quant/study.mjs bots     -> results-bots.json: OLS and Monte Carlo on the two paper rules. Descriptive,
//                                             on the 2007-2026 data their tests already used; it selects nothing.
//   node research/quant/study.mjs options  -> results-options.json: implied volatility of SPY's option chain (read-only
//                                             Alpaca market data, keys from DAYWATCH_DATA_KEY / _SECRET; Yahoo for ^IRX, ^VIX)
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import * as trend from '../trend/trend.mjs'
import * as mr from '../meanrev/meanrev.mjs'
import {get} from '../daily/fetch.mjs'
import {ols,blockBootstrap,quantile,naturalCubicSpline,impliedVol,bsPrice,crankNicolson,greeks,monteCarlo} from './numerics.mjs'

const AUTO=new URL('../../.automation/',import.meta.url),BOOK=100000
const gz=(dir,name)=>JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(`${dir}/${name}.json.gz`,AUTO))))
const r2=x=>Math.round(x*100)/100,r4=x=>Math.round(x*1e4)/1e4
const ET=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}),etDay=ms=>ET.format(new Date(ms))
const sumMaps=maps=>{const m=new Map();for(const x of maps)for(const [d,v] of x)m.set(d,(m.get(d)??0)+v);return m}
const toMap=days=>new Map(days.map(x=>[x.d,x.net]))

// ---------- the paper rules: OLS and Monte Carlo ----------
// Daily total returns (close plus any dividend over the prior close; split days skipped) from dates and closes
export function returnsOf(dates,closes,div=new Map(),splits=new Set()){const out=new Map()
  for(let i=1;i<dates.length;i++)if(!splits.has(dates[i])&&closes[i-1]>0&&closes[i]>0)out.set(dates[i],(closes[i]+(div.get(dates[i])??0))/closes[i-1]-1)
  return out}
// Equal weight, rebalanced daily: the mean return of the assets that traded that day
export const equalWeight=maps=>{const s=new Map(),n=new Map();for(const m of maps)for(const [d,v] of m){s.set(d,(s.get(d)??0)+v);n.set(d,(n.get(d)??0)+1)}
  return new Map([...s].map(([d,v])=>[d,v/n.get(d)]))}
export function books(){
  const T=Object.fromEntries(trend.ASSETS.map(a=>[a,trend.seriesOf(gz('trend',a))]))
  const M=Object.fromEntries(mr.ETFS.map(k=>[k,{...mr.seriesOf(gz('meanrev',k)),sym:k}]))
  const cand=mr.GRID.find(g=>g.id===JSON.parse(fs.readFileSync(new URL('../meanrev/results-test.json',import.meta.url))).selected),[from,to]=mr.TEST
  const y=gz('overnight','SPY').yahoo,q=y.indicators.quote[0],keep=y.timestamp.map((_,i)=>q.close[i]>0)
  const spy=returnsOf(y.timestamp.filter((_,i)=>keep[i]).map(t=>etDay(t*1000)),q.close.filter((_,i)=>keep[i]),new Map(Object.values(y.events?.dividends??{}).map(e=>[etDay(e.date*1000),e.amount])))
  const trendAssets=equalWeight(trend.ASSETS.map(a=>{const ds=[...T[a].close.keys()].sort();return returnsOf(ds,ds.map(d=>T[a].close.get(d)),T[a].div,T[a].splits)}))
  const swingAssets=equalWeight(mr.ETFS.map(k=>returnsOf(M[k].d,M[k].c,M[k].div,M[k].splits)))
  return {trend:toMap(trend.simulate(T).days),swing:sumMaps(mr.ETFS.map(k=>mr.simulate(M[k],cand,{from,to,slip:mr.CASES.base}).days)),spy,trendAssets,swingAssets,swingRule:cand.id}}

// y = a + b x on daily returns of the $100k book against a factor's daily returns; alpha in dollars a year,
// t-statistics from Newey-West errors
export function regress(book,factor){const ds=[...book.keys()].filter(d=>factor.has(d)).sort()
  const f=ols(ds.map(d=>[1,factor.get(d)]),ds.map(d=>book.get(d)/BOOK))
  return {from:ds[0],to:ds.at(-1),days:ds.length,alphaPerYear:r2(f.beta[0]*252*BOOK),alphaT:+f.hac.t[0].toFixed(2),beta:r4(f.beta[1]),betaT:+f.hac.t[1].toFixed(1),r2:r4(f.r2),hacLags:f.hac.lags}}

const H={swingPaperTest:20,trendPaperTest:26,quarter:63,year:252,threeYears:756,fiveYears:1260,tenYears:2520}
export function risk(v,{horizons=H,paths=10000,block=20,seed=17}={}){const out={}
  for(const [name,h] of Object.entries(horizons)){const b=blockBootstrap(v,{horizon:h,paths,block,seed}),s=[...b.sum].sort((a,c)=>a-c),dd=[...b.dd].sort((a,c)=>a-c)
    out[name]={sessions:h,probLoss:r4(b.sum.filter(x=>x<0).length/paths),p5:r2(quantile(s,.05)),median:r2(quantile(s,.5)),p95:r2(quantile(s,.95)),
      ddMedian:r2(quantile(dd,.5)),dd95:r2(quantile(dd,.95)),probProven99:r4(b.t.filter(t=>t>2.326).length/paths)}}
  const m=v.reduce((a,b)=>a+b,0)/v.length,sd=Math.sqrt(v.reduce((a,b)=>a+(b-m)**2,0)/(v.length-1)),sr=m/sd*Math.sqrt(252)
  return {days:v.length,meanPerYear:r2(m*252),sharpe:+sr.toFixed(3),yearsToProveAtHalfPower:+((2.326/sr)**2).toFixed(1),horizons:out}}

function bots(){const b=books(),[from,to]=mr.TEST
  const inTest=m=>new Map([...m].filter(([d])=>d>=from&&d<=to)),combined=sumMaps([inTest(b.trend),b.swing])
  const corr=(()=>{const ds=[...b.swing.keys()].filter(d=>b.trend.has(d)),x=ds.map(d=>b.trend.get(d)),y=ds.map(d=>b.swing.get(d))
    const mx=x.reduce((a,c)=>a+c)/x.length,my=y.reduce((a,c)=>a+c)/y.length;let sxy=0,sxx=0,syy=0
    for(let i=0;i<x.length;i++){sxy+=(x[i]-mx)*(y[i]-my);sxx+=(x[i]-mx)**2;syy+=(y[i]-my)**2}return r4(sxy/Math.sqrt(sxx*syy))})()
  const sum=m=>r2([...m.values()].reduce((a,c)=>a+c,0))
  const series=m=>[...m.keys()].sort().map(d=>m.get(d))
  const res={note:'Descriptive, on data the round 9 and 10 tests already used (2007-2026). Selects and changes nothing.',
    swingRule:b.swingRule,check:{trendNet:sum(b.trend),swingNet:sum(b.swing),combinedNet:sum(combined)},dailyCorrelation:corr,
    ols:{trendOnSpy:regress(b.trend,b.spy),trendOnItsAssets:regress(b.trend,b.trendAssets),
      swingOnSpy:regress(b.swing,b.spy),swingOnItsAssets:regress(b.swing,b.swingAssets),combinedOnSpy:regress(combined,b.spy),
      itsAssetsOnSpy:{trend:regress(new Map([...b.trendAssets].map(([d,v])=>[d,v*BOOK])),b.spy),swing:regress(new Map([...b.swingAssets].map(([d,v])=>[d,v*BOOK])),b.spy)}},
    monteCarlo:{method:'stationary block bootstrap, mean block 20 sessions, 10,000 paths, seed 17',
      trend:risk(series(inTest(b.trend))),swing:risk(series(b.swing)),combined:risk(series(combined))}}
  fs.writeFileSync(new URL('results-bots.json',import.meta.url),JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify(res,null,1))}

// ---------- SPY options: root finders, splines, finite differences, Monte Carlo ----------
const easternClose=d=>{for(const h of [21,20]){const ms=Date.parse(`${d}T${h}:00:00Z`);if(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',hour12:false}).format(new Date(ms))==='16')return ms}}
export const parseOcc=s=>{const m=/^([A-Z]+)(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(s);return m&&{root:m[1],exp:`20${m[2]}-${m[3]}-${m[4]}`,type:m[5]==='C'?'call':'put',K:+m[6]/1000}}
// bank-discount T-bill yield (percent, 91 days) to a continuous rate
export const tbillToContinuous=y=>Math.log(1/(1-y/100*91/360))*365/91
export async function yahooLast(sym,onOrBefore){const r=await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1mo&interval=1d`,{headers:{'user-agent':'Mozilla/5.0'},signal:AbortSignal.timeout(30000)})
  const y=(await r.json()).chart.result[0],c=y.indicators.quote[0].close;let best=null
  y.timestamp.forEach((t,i)=>{const d=etDay(t*1000);if(d<=onOrBefore&&c[i]>0)best={d,v:c[i]}});return best}

// One expiry's quotes -> forward by put-call parity, OTM implied vols by three root finders, smile spline
export function analyzeExpiry(rows,{S,r,T}){
  const by=new Map();for(const x of rows){const o=by.get(x.K)??{};o[x.type]=x;by.set(x.K,o)}
  const pairs=[...by].filter(([,o])=>o.call&&o.put).map(([K,o])=>({K,d:o.call.mid-o.put.mid})).sort((a,b)=>Math.abs(a.d)-Math.abs(b.d)).slice(0,5)
  if(pairs.length<3)return null
  const Fs=pairs.map(p=>p.K+Math.exp(r*T)*p.d).sort((a,b)=>a-b),F=Fs[2],q=r-Math.log(F/S)/T
  const otm=rows.filter(x=>x.type==='put'?x.K<F:x.K>=F).sort((a,b)=>a.K-b.K),pts=[],stats={bisection:[],newton:[],secant:[]},disagree=[]
  for(const x of otm){const opt={S,K:x.K,T,r,q,type:x.type},ivs={}
    for(const method of ['bisection','newton','secant']){const iv=impliedVol(x.mid,opt,{method});if(iv.sigma==null)break;ivs[method]=iv.sigma;stats[method].push(iv.iter+(iv.fallback?1000:0))}
    if(Object.keys(ivs).length<3)continue
    disagree.push(Math.max(Math.abs(ivs.bisection-ivs.newton),Math.abs(ivs.secant-ivs.newton)))
    pts.push({K:x.K,type:x.type,k:Math.log(x.K/F),iv:ivs.newton,alpaca:x.alpacaIv,mid:x.mid})}
  if(pts.length<4)return null
  const w=naturalCubicSpline(pts.map(p=>p.k),pts.map(p=>p.iv*p.iv*T)),ivAt=k=>Math.sqrt(Math.max(w(k),0)/T)
  const avg=a=>a.length?r2(a.filter(x=>x<1000).reduce((s,x)=>s+x,0)/a.filter(x=>x<1000).length):null
  return {F,q,points:pts,atmIv:ivAt(0),iv95:ivAt(Math.log(.95)),iv105:ivAt(Math.log(1.05)),wAtm:w(0),
    iterations:{bisection:avg(stats.bisection),newton:avg(stats.newton),secant:avg(stats.secant),fallbacks:Object.fromEntries(Object.entries(stats).map(([k,a])=>[k,a.filter(x=>x>=1000).length]))},
    maxDisagreement:Math.max(...disagree)}}

async function options(){
  const today=etDay(Date.now()),snaps={};let token=''
  const spot0=(await get(`https://data.alpaca.markets/v2/stocks/bars?symbols=SPY&timeframe=1Day&start=2026-09-01&feed=sip&adjustment=all&limit=10000`)).bars.SPY
  const ref=spot0.at(-1).c,lo=Math.floor(ref*.85),hi=Math.ceil(ref*1.15)
  do{const j=await get(`https://data.alpaca.markets/v1beta1/options/snapshots/SPY?feed=indicative&limit=1000&expiration_date_gte=${new Date(Date.parse(today)+864e5).toISOString().slice(0,10)}&expiration_date_lte=2027-04-30&strike_price_gte=${lo}&strike_price_lte=${hi}`+(token?`&page_token=${token}`:''))
    Object.assign(snaps,j.snapshots);token=j.next_page_token}while(token)
  const rows=[];for(const [sym,s] of Object.entries(snaps)){const c=parseOcc(sym),qt=s.latestQuote;if(!c||!qt)continue
    const mid=(qt.bp+qt.ap)/2;if(!(qt.bp>0&&qt.ap>qt.bp&&mid>=.05&&(qt.ap-qt.bp)/mid<=.3))continue
    rows.push({...c,mid,bid:qt.bp,ask:qt.ap,t:Date.parse(qt.t),alpacaIv:s.impliedVolatility??null,alpacaGreeks:s.greeks??null})}
  const times=rows.map(x=>x.t).sort((a,b)=>a-b),qt=times[Math.floor(times.length/2)],qday=etDay(qt)
  const mins=(await get(`https://data.alpaca.markets/v2/stocks/bars?symbols=SPY&timeframe=1Min&start=${new Date(qt-30*6e4).toISOString()}&end=${new Date(qt).toISOString()}&feed=sip`)).bars.SPY
  const S=mins.at(-1).c,irx=await yahooLast('^IRX',qday),vix=await yahooLast('^VIX',qday),r=tbillToContinuous(irx.v)
  const closes=spot0.filter(b=>etDay(Date.parse(b.t))<=qday).map(b=>b.c),lr=closes.slice(1).map((c,i)=>Math.log(c/closes[i]))
  const rv=n=>{const x=lr.slice(-n),m=x.reduce((a,b)=>a+b,0)/n;return Math.sqrt(x.reduce((a,b)=>a+(b-m)**2,0)/(n-1)*252)}
  const exps=[...new Set(rows.map(x=>x.exp))].sort(),expiries=[]
  for(const e of exps){const T=(easternClose(e)-qt)/(365*864e5);if(T<4/365)continue
    const a=analyzeExpiry(rows.filter(x=>x.exp===e),{S,r,T});if(a)expiries.push({exp:e,T,...a})}
  // term structure of ATM total variance, natural cubic spline in T
  const ts=naturalCubicSpline(expiries.map(x=>x.T),expiries.map(x=>x.wAtm)),ivT=days=>Math.sqrt(ts(days/365)/(days/365))
  const near30=expiries.reduce((b,x)=>Math.abs(x.T-30/365)<Math.abs(b.T-30/365)?x:b)
  // American puts: implied vol by the secant method on the Crank-Nicolson American price, against the European one
  const amer=[]
  for(const days of [7,30,60,90]){const x=expiries.reduce((b,y)=>Math.abs(y.T-days/365)<Math.abs(b.T-days/365)?y:b)
    for(const p of x.points.filter(p=>p.type==='put'&&p.k>-.08)){const opt={S,K:p.K,T:x.T,r,q:x.q,type:'put'}
      const am=impliedVol(p.mid,opt,{method:'secant',pricer:o=>crankNicolson({...o,american:true,M:200,N:200}).price,tol:1e-6})
      if(am.sigma)amer.push({days,exp:x.exp,K:p.K,european:r4(p.iv),american:r4(am.sigma),iter:am.iter})}}
  // Greeks of the ~30-day ATM put: finite differences on the American PDE price, against Alpaca's numbers
  const atmPut=near30.points.filter(p=>p.type==='put').reduce((b,p)=>Math.abs(p.k)<Math.abs(b.k)?p:b)
  const g=greeks(o=>crankNicolson({...o,american:true,M:300,N:300}).price,{S,K:atmPut.K,T:near30.T,r,q:near30.q,sigma:atmPut.iv,type:'put'},{hV:.005})
  const al=rows.find(x=>x.exp===near30.exp&&x.K===atmPut.K&&x.type==='put')?.alpacaGreeks
  // Monte Carlo price of the ~30-day ATM call at its implied vol, against Black-Scholes and the market mid
  const atmCall=near30.points.filter(p=>p.type==='call').reduce((b,p)=>Math.abs(p.k)<Math.abs(b.k)?p:b),co={S,K:atmCall.K,T:near30.T,r,q:near30.q,sigma:atmCall.iv,type:'call'}
  const mc=monteCarlo({...co,paths:400000,antithetic:true,seed:23})
  const alDiff=expiries.flatMap(x=>x.points.filter(p=>p.alpaca).map(p=>Math.abs(p.iv-p.alpaca))).sort((a,b)=>a-b)
  const it=k=>r2(expiries.reduce((s,x)=>s+x.iterations[k]*x.points.length,0)/expiries.reduce((s,x)=>s+x.points.length,0))
  const res={note:'Snapshot from the indicative feed: Alpaca says its quotes are modified derivatives of OPRA, not actual quotes. Descriptive only.',
    quotesAt:new Date(qt).toISOString(),spot:S,rate:{tbillDiscountYieldPct:irx.v,continuous:r4(r),date:irx.d},contracts:rows.length,expiries:expiries.length,optionsUsed:expiries.reduce((s,x)=>s+x.points.length,0),
    rootFinders:{meanIterations:{bisection:it('bisection'),newton:it('newton'),secant:it('secant')},
      fallbacksToBisection:Object.fromEntries(['bisection','newton','secant'].map(k=>[k,expiries.reduce((s,x)=>s+x.iterations.fallbacks[k],0)])),
      maxDisagreementVolPts:+(Math.max(...expiries.map(x=>x.maxDisagreement))*100).toExponential(2),
      vsAlpacaIvVolPts:{median:r2(quantile(alDiff,.5)*100),p90:r2(quantile(alDiff,.9)*100),n:alDiff.length}},
    smiles:expiries.map(x=>({exp:x.exp,days:r2(x.T*365),forward:r2(x.F),impliedYield:r4(x.q),points:x.points.length,atmIv:r4(x.atmIv),iv95:r4(x.iv95),iv105:r4(x.iv105)})),
    termStructure:Object.fromEntries([7,14,30,60,90].map(d=>[d+'d',r4(ivT(d))])),
    comparison:{iv30:r4(ivT(30)),vix:vix.v,vixDate:vix.d,realized21:r4(rv(21)),realized63:r4(rv(63)),premium30vs21:r4(ivT(30)-rv(21))},
    americanPuts:{n:amer.length,medianAmericanMinusEuropeanVolPts:r2(quantile(amer.map(x=>(x.american-x.european)*100).sort((a,b)=>a-b),.5)),
      meanSecantIterations:r2(amer.reduce((s,x)=>s+x.iter,0)/amer.length),sample:amer.filter((_,i)=>i%Math.max(1,Math.floor(amer.length/8))===0)},
    atm30Put:{exp:near30.exp,K:atmPut.K,iv:r4(atmPut.iv),fd:{delta:r4(g.delta),gamma:r4(g.gamma),vegaPerVolPt:r4(g.vega/100),thetaPerDay:r4(g.theta/365)},alpaca:al??null},
    atm30Call:{exp:near30.exp,K:atmCall.K,mid:atmCall.mid,iv:r4(atmCall.iv),blackScholes:r4(bsPrice(co)),monteCarlo:r4(mc.price),mcStdErr:r4(mc.se)}}
  fs.writeFileSync(new URL('results-options.json',import.meta.url),JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify({...res,smiles:res.smiles.length+' expiries'},null,1))}

if(process.argv[1]===fileURLToPath(import.meta.url)){const cmd=process.argv[2]
  Promise.resolve().then(()=>({bots,options}[cmd]??(()=>{throw Error('usage: bots | options')}))()).catch(e=>{console.error(e);process.exit(1)})}
