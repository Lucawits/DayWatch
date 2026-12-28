// Round 12 (PLAN.md): short SPY put spreads, chosen on 2024-02..2025-06 and tested once on 2025-07..2026-12.
// Research only: nothing here places an order. Read-only Alpaca market data (keys from the environment) and Yahoo.
//   node research/options/options.mjs fetch dev | dev | fetch test | test
import fs from 'node:fs'
import zlib from 'node:zlib'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {get} from '../daily/fetch.mjs'
import {easternTime,easternDate} from '../../quant/feed.mjs'
import {auctionPrices,summary} from '../overnight/overnight.mjs'
import {impliedVol,normCdf,ols} from '../quant/numerics.mjs'
import {tbillToContinuous} from '../quant/study.mjs'

const STORE=new URL('../../.automation/options/',import.meta.url),OVERNIGHT=new URL('../../.automation/overnight/SPY.json.gz',import.meta.url)
const DEV_OUT=new URL('results-dev.json',import.meta.url),TEST_OUT=new URL('results-test.json',import.meta.url)
export const DEV=['2024-02-01','2025-06-30'],TEST=['2025-07-01','2026-12-18'],BOOK=100000,RISK=2000,MIN_TRADES=60
export const GRID=['1d','5d'].flatMap(tenor=>[.10,.25].flatMap(delta=>['always','premium'].map(filter=>({id:`${tenor}-d${Math.round(delta*100)}-${filter}`,tenor,delta,filter}))))
export const CASES={base:{slip:.01,fee:.70,itm:0},stress:{slip:.03,fee:1.00,itm:1.00}}
const money=x=>Math.round(x*100)/100,r4=x=>Math.round(x*1e4)/1e4
const save=(n,v)=>{fs.mkdirSync(STORE,{recursive:true});fs.writeFileSync(new URL(n,STORE),zlib.gzipSync(JSON.stringify(v)))}
const load=n=>JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(n,STORE))))
const has=n=>fs.existsSync(new URL(n,STORE))

// ---------- schedule ----------
const monday=d=>{const t=new Date(d+'T12:00:00Z'),k=(t.getUTCDay()+6)%7;return new Date(t-k*864e5).toISOString().slice(0,10)}
// sessions: [{date, close:'HH:MM'}] sorted. 1d: every full session, expiring the next session. 5d: each week's last
// session, expiring the following week's last session. No entry on an early close. Expiry must fall in [from, to].
export function entries(sessions,tenor,[from,to]){const out=[]
  for(let i=0;i<sessions.length-1;i++){const s=sessions[i];if(s.date<from||s.close!=='16:00')continue
    let e
    if(tenor==='1d')e=sessions[i+1]
    else{if(monday(sessions[i+1].date)===monday(s.date))continue
      const wk=monday(sessions[i+1].date);let j=i+1;while(j+1<sessions.length&&monday(sessions[j+1].date)===wk)j++
      if(j+1>=sessions.length)continue;e=sessions[j]}
    if(e.date>to)continue;out.push({entry:s.date,expiry:e.date,expiryClose:e.close,prev:sessions[i-1]?.date})}
  return out}

// ---------- the rule ----------
// bars: [[tMs, volume, vwap], ...]; volume-weighted price of the 1-minute bars starting in [a, b]
export function vwap(bars,a,b){let pv=0,v=0;for(const [t,vol,vw] of bars??[])if(t>=a&&t<=b){pv+=vw*vol;v+=vol}return v>0?pv/v:null}
export const putDelta=(S,K,T,r,sigma)=>normCdf((Math.log(S/K)+(r+sigma*sigma/2)*T)/(sigma*Math.sqrt(T)))-1
// Short leg: among puts with strikes in [0.85 S, S] that traded in the decision window, the one whose |delta| is
// closest to the target (ties: the lower strike). Long leg: the nearest listed strike at or below short - W.
export function decide({S,r,T,contracts,bars,win:[a,b],target}){const cands=[]
  for(const c of contracts){if(c.K<.85*S||c.K>S)continue;const px=vwap(bars[c.symbol],a,b);if(px==null)continue
    const iv=impliedVol(px,{S,K:c.K,T,r,q:0,type:'put'});if(!iv.sigma)continue
    cands.push({...c,px,iv:iv.sigma,delta:putDelta(S,c.K,T,r,iv.sigma)})}
  if(!cands.length)return {skip:'no short-leg candidate traded'}
  const err=c=>Math.abs(Math.abs(c.delta)-target)
  const short=cands.reduce((x,c)=>err(c)<err(x)||(err(c)===err(x)&&c.K<x.K)?c:x),W=Math.max(1,Math.round(.01*S))
  const below=contracts.filter(c=>c.K<=short.K-W);if(!below.length)return {skip:'no long strike listed'}
  return {short,long:below.reduce((x,c)=>c.K>x.K?c:x),W}}
// Fill at the fill window's VWAP worsened by the slippage; hold to expiry; settle at the official close
export function trade({short,long,bars,win:[a,b],settle,cse}){
  const ps=vwap(bars[short.symbol],a,b),pl=vwap(bars[long.symbol],a,b)
  if(ps==null||pl==null)return {missed:'a leg did not trade in the fill window'}
  const credit=ps-cse.slip-(pl+cse.slip),width=short.K-long.K
  if(credit<=.05)return {skip:'credit at or below $0.05'}
  if(credit>=width)return {skip:'credit at or above the width'}
  const n=Math.floor(RISK/(100*(width-credit)));if(n<1)return {skip:'size below one spread'}
  const fees=2*n*cse.fee+n*cse.itm*((settle<short.K)+(settle<long.K)),payoff=-Math.max(short.K-settle,0)+Math.max(long.K-settle,0)
  return {n,credit:r4(credit),width,settle,fees:money(fees),net:money(100*n*(credit+payoff)-fees)}}

// prior-close VIX against SPY's 21-session realized volatility (close-to-close log returns, annualized, in points)
export function realizedVol(closes,i,n=21){if(i<n)return null;let s=0,s2=0
  for(let k=i-n+1;k<=i;k++){const x=Math.log(closes[k][1]/closes[k-1][1]);s+=x;s2+=x*x}
  const m=s/n;return Math.sqrt((s2-n*m*m)/(n-1)*252)*100}
const lastOnOrBefore=(pairs,d)=>{let lo=0,hi=pairs.length-1,ans=null;while(lo<=hi){const m=(lo+hi)>>1;if(pairs[m][0]<=d){ans=pairs[m];lo=m+1}else hi=m-1}return ans}

// ---------- data ----------
const ETD=ms=>easternDate(ms)
async function yahooDaily(sym){const url=`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${Date.parse('2023-06-01')/1000}&period2=${Date.parse('2027-01-01')/1000}&interval=1d`
  for(let i=0;;i++){try{const r=await fetch(url,{headers:{'user-agent':'Mozilla/5.0'},signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(sym+' '+r.status)
    const y=(await r.json()).chart.result[0],c=y.indicators.quote[0].close;return y.timestamp.map((t,k)=>[ETD(t*1000),c[k]]).filter(([,v])=>v>0)}
    catch(e){if(i>3)throw e;await new Promise(r=>setTimeout(r,2000*2**i))}}}
// Follows next_page_token. An array under `key` is concatenated; an object of arrays (bars by symbol) is merged.
async function paged(url,key){let out=null,token=''
  do{const j=await get(url+(token?`&page_token=${token}`:''));const v=j[key]??(out&&!Array.isArray(out)?{}:[])
    if(Array.isArray(v))(out??=[]).push(...v);else{out??={};for(const [k,a] of Object.entries(v))(out[k]??=[]).push(...a)}
    token=j.next_page_token}while(token)
  return out??[]}
function committed(url){const p=fileURLToPath(url)
  try{execFileSync('git',['ls-files','--error-unmatch',p],{stdio:'ignore'});execFileSync('git',['diff','--quiet','HEAD','--',p],{stdio:'ignore'});return true}catch{return false}}

async function fetchPeriod(name){const period=name==='dev'?DEV:TEST
  if(name==='test'){const d=fs.existsSync(DEV_OUT)&&JSON.parse(fs.readFileSync(DEV_OUT))
    if(!d?.selected)throw Error('no development choice: the test is not run (PLAN.md)')
    if(!committed(DEV_OUT))throw Error('commit results-dev.json before fetching test data (PLAN.md)')}
  if(!has('calendar.json.gz'))save('calendar.json.gz',(await get('https://paper-api.alpaca.markets/v2/calendar?start=2024-01-01&end=2027-01-31')).map(c=>({date:c.date,close:c.close})))
  if(!has('yahoo.json.gz'))save('yahoo.json.gz',{vix:await yahooDaily('^VIX'),irx:await yahooDaily('^IRX')})
  const sessions=load('calendar.json.gz'),file=name+'.json.gz',D=has(file)?load(file):{spot:{},jobs:{}}
  const jobs=[...new Map(['1d','5d'].flatMap(t=>entries(sessions,t,period)).map(e=>[e.entry+'|'+e.expiry,e])).values()]
  let k=0
  for(const e of jobs){const key=e.entry+'|'+e.expiry;if(D.jobs[key])continue
    if(D.spot[e.entry]==null){const b=(await get(`https://data.alpaca.markets/v2/stocks/bars?symbols=SPY&timeframe=1Min&start=${new Date(easternTime(e.entry,'15:30')).toISOString()}&end=${new Date(easternTime(e.entry,'15:44')).toISOString()}&feed=sip&adjustment=raw`)).bars?.SPY??[]
      D.spot[e.entry]=b.length?b.at(-1).c:null}
    const S=D.spot[e.entry];if(S==null){D.jobs[key]={contracts:[],bars:{},note:'no SPY bar'};continue}
    const cs=(await paged(`https://paper-api.alpaca.markets/v2/options/contracts?underlying_symbols=SPY&status=inactive&type=put&expiration_date=${e.expiry}&strike_price_gte=${Math.floor(.8*S)}&strike_price_lte=${Math.ceil(S)}&limit=10000`,'option_contracts'))
      .filter(c=>c.root_symbol==='SPY'&&c.expiration_date===e.expiry).map(c=>({symbol:c.symbol,K:+c.strike_price}))
    const bars={},a=new Date(easternTime(e.entry,'15:35')).toISOString(),z=new Date(easternTime(e.entry,'15:54')).toISOString()
    for(let i=0;i<cs.length;i+=100){const got=await paged(`https://data.alpaca.markets/v1beta1/options/bars?symbols=${cs.slice(i,i+100).map(c=>c.symbol).join(',')}&timeframe=1Min&start=${a}&end=${z}&limit=10000`,'bars')
      for(const [s,l] of Object.entries(got))bars[s]=l.map(x=>[Date.parse(x.t),x.v,x.vw])}
    D.jobs[key]={contracts:cs,bars}
    if(++k%20===0){save(file,D);console.log(name,Object.keys(D.jobs).length,'of',jobs.length,e.entry)}}
  save(file,D);console.log(name,'done:',Object.keys(D.jobs).length,'entry/expiry pairs')}

// Inputs the rule needs, from the caches. Settlement: official closing auction print, else the SIP daily close.
export function inputs(name){const sessions=load('calendar.json.gz'),{vix,irx}=load('yahoo.json.gz'),D=load(name+'.json.gz')
  const sp=JSON.parse(zlib.gunzipSync(fs.readFileSync(OVERNIGHT))),settle=new Map(sp.bars.map(b=>[ETD(Date.parse(b.t)),b.c]))
  for(const a of sp.auctions){const c=auctionPrices(a).c;if(c!=null)settle.set(a.d,c)}
  const y=sp.yahoo,q=y.indicators.quote[0],closes=y.timestamp.map((t,i)=>[ETD(t*1000),q.close[i]]).filter(([,c])=>c>0)
  const idx=new Map(closes.map(([d],i)=>[d,i]))
  const premium=d=>{const v=lastOnOrBefore(vix,d),i=idx.get(d);const rv=i==null?null:realizedVol(closes,i);return v&&rv!=null?v[1]>rv:null}
  return {sessions,D,settle,premium,rate:d=>tbillToContinuous(lastOnOrBefore(irx,d)[1]),spyCloses:closes}}

export function simulate(I,cand,cse,period){const trades=[],skips={},count=k=>skips[k]=(skips[k]??0)+1
  for(const e of entries(I.sessions,cand.tenor,period)){
    if(cand.filter==='premium'){const p=I.premium(e.prev);if(p==null)throw Error('no VIX or realized vol for '+e.prev);if(!p){count('filter: VIX at or below realized');continue}}
    const j=I.D.jobs[e.entry+'|'+e.expiry];if(!j)throw Error('missing data for '+e.entry+' -> '+e.expiry)
    if(j.note){count(j.note);continue}
    if(!j.contracts.length){count('no contracts listed');continue}
    if(!Object.keys(j.bars).length){count('no option bars at all that day (an Alpaca gap; its trades exist)');continue}
    const S=I.D.spot[e.entry],T=(easternTime(e.expiry,e.expiryClose)-easternTime(e.entry,'15:45'))/(365*864e5),r=I.rate(e.prev)
    const d=decide({S,r,T,contracts:j.contracts,bars:j.bars,win:[easternTime(e.entry,'15:35'),easternTime(e.entry,'15:44')],target:cand.delta})
    if(d.skip){count(d.skip);continue}
    const settle=I.settle.get(e.expiry);if(settle==null)throw Error('no settlement price for '+e.expiry)
    const t=trade({short:d.short,long:d.long,bars:j.bars,win:[easternTime(e.entry,'15:45'),easternTime(e.entry,'15:54')],settle,cse})
    if(t.missed||t.skip){count(t.missed??t.skip);continue}
    trades.push({entry:e.entry,expiry:e.expiry,S,K:[d.short.K,d.long.K],delta:r4(d.short.delta),iv:r4(d.short.iv),...t})}
  return {trades,skips}}

const quarter=d=>`${d.slice(0,4)}Q${Math.ceil(+d.slice(5,7)/3)}`
export function describe(run,{boot=0}={}){const t=run.trades,rows=t.map(x=>({d:x.expiry,net:x.net}))
  if(!t.length)return {trades:0,net:0,skips:run.skips}
  const s=summary(rows,{boot}),q={};for(const x of t)q[quarter(x.expiry)]=money((q[quarter(x.expiry)]??0)+x.net)
  const worst=t.reduce((a,b)=>b.net<a.net?b:a)
  return {trades:t.length,net:s.net,winRate:r4(t.filter(x=>x.net>0).length/t.length),avgCredit:r4(t.reduce((a,b)=>a+b.credit,0)/t.length),
    avgContracts:money(t.reduce((a,b)=>a+b.n,0)/t.length),fees:money(t.reduce((a,b)=>a+b.fees,0)),dd:s.dd,quarters:q,
    worst:{entry:worst.entry,expiry:worst.expiry,net:worst.net,K:worst.K,settle:worst.settle},...(s.ci99?{ci99:s.ci99}:{}),skips:run.skips}}
export function pick(res){const ok=GRID.filter(g=>res[g.id].base.trades>=MIN_TRADES&&res[g.id].stress.net>0)
  return ok.sort((a,b)=>res[b.id].base.net-res[a.id].base.net)[0]?.id??null}
export function verdict(base,stress){const qs=Object.values(base.quarters??{}),pos=qs.filter(x=>x>0).length
  const p={net:base.net>0,ci99:(base.ci99?.[0]??-1)>0,stress:stress.net>0,quarters:pos>=4,drawdown:base.dd<.15}
  return {...p,positiveQuarters:pos,of:qs.length,all:Object.values(p).every(Boolean)}}
// daily book P&L (booked on expiry dates, 0 on other sessions) against SPY's daily return
export function betaToSpy(trades,closes,[from,to]){const pnl=new Map();for(const t of trades)pnl.set(t.expiry,(pnl.get(t.expiry)??0)+t.net)
  const X=[],y=[];for(let i=1;i<closes.length;i++){const d=closes[i][0];if(d<from||d>to)continue;X.push([1,closes[i][1]/closes[i-1][1]-1]);y.push((pnl.get(d)??0)/BOOK)}
  const f=ols(X,y);return {alphaPerYear:money(f.beta[0]*252*BOOK),alphaT:+f.hac.t[0].toFixed(2),beta:r4(f.beta[1]),betaT:+f.hac.t[1].toFixed(1),r2:r4(f.r2)}}

function dev(){const I=inputs('dev'),res={}
  for(const g of GRID)res[g.id]=Object.fromEntries(Object.entries(CASES).map(([n,c])=>[n,describe(simulate(I,g,c,DEV))]))
  const out={period:DEV,costs:CASES,minTrades:MIN_TRADES,candidates:res,selected:pick(res)}
  fs.writeFileSync(DEV_OUT,JSON.stringify(out,null,1)+'\n');console.log(JSON.stringify({selected:out.selected,table:Object.fromEntries(GRID.map(g=>[g.id,{trades:res[g.id].base.trades,base:res[g.id].base.net,stress:res[g.id].stress.net}]))},null,1))}
function test(){if(fs.existsSync(TEST_OUT))throw Error(fileURLToPath(TEST_OUT)+' exists: the test runs once (PLAN.md)')
  const d=JSON.parse(fs.readFileSync(DEV_OUT));if(!d.selected)throw Error('no development choice: the test is not run')
  if(!committed(DEV_OUT))throw Error('commit results-dev.json first')
  const I=inputs('test'),g=GRID.find(x=>x.id===d.selected),b=simulate(I,g,CASES.base,TEST)
  const base=describe(b,{boot:10000}),stress=describe(simulate(I,g,CASES.stress,TEST))
  const others=Object.fromEntries(GRID.filter(x=>x.id!==g.id).map(x=>[x.id,{base:describe(simulate(I,x,CASES.base,TEST)).net,stress:describe(simulate(I,x,CASES.stress,TEST)).net}]))
  const out={period:TEST,selected:g.id,base,stress,spy:betaToSpy(b.trades,I.spyCloses,TEST),verdict:verdict(base,stress),othersNotSelected:others,trades:b.trades}
  fs.writeFileSync(TEST_OUT,JSON.stringify(out,null,1)+'\n');console.log(JSON.stringify({...out,trades:out.trades.length},null,1))}

if(process.argv[1]===fileURLToPath(import.meta.url)){const [cmd,arg]=process.argv.slice(2)
  const run=cmd==='fetch'&&(arg==='dev'||arg==='test')?()=>fetchPeriod(arg):{dev,test}[cmd]
  Promise.resolve().then(()=>(run??(()=>{throw Error('usage: fetch dev | dev | fetch test | test')}))()).catch(e=>{console.error(e);process.exit(1)})}
