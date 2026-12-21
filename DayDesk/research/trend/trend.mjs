// Round 9 (PLAN.md): Faber's 10-month trend rule on five asset-class ETFs, monthly, at IBKR Canada costs.
// Research only: nothing here places an order. node research/trend/trend.mjs fetch | test
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {summary,fees,BOOK} from '../overnight/overnight.mjs'

const STORE=new URL('../../.automation/trend/',import.meta.url),OUT=new URL('results.json',import.meta.url)
export const ASSETS=['VTI','EFA','IEF','VNQ','GSG'],FROM='2007-01-03',TO='2026-12-18',WITHHOLD=.85,STRESS=5e-4,SLOT=BOOK/5
const money=x=>Math.round(x*100)/100
const ET=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}),etDay=ms=>ET.format(new Date(ms))
const ts=d=>Date.parse(d+'T21:00:00Z')

async function fetchAll(){fs.mkdirSync(STORE,{recursive:true})
  for(const s of ASSETS){const url=`https://query1.finance.yahoo.com/v8/finance/chart/${s}?period1=${Date.parse('2005-01-01')/1000}&period2=${Date.parse('2027-01-01')/1000}&interval=1d&events=div,splits&includeAdjustedClose=false`
    const r=await fetch(url,{headers:{'user-agent':'Mozilla/5.0'},signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(s+' '+r.status)
    const y=(await r.json()).chart.result[0];fs.writeFileSync(new URL(s+'.json.gz',STORE),zlib.gzipSync(JSON.stringify(y)));console.log(s,y.timestamp.length,'days')}}

// {close: Map date->close, div: Map exdate->amount, splits: Set}
export function seriesOf(y){const q=y.indicators.quote[0],close=new Map()
  for(let i=0;i<y.timestamp.length;i++)if(q.close[i]>0)close.set(etDay(y.timestamp[i]*1000),q.close[i])
  return {close,div:new Map(Object.values(y.events?.dividends??{}).map(e=>[etDay(e.date*1000),e.amount])),splits:new Set(Object.values(y.events?.splits??{}).map(e=>etDay(e.date*1000)))}}
// month-end sessions of a calendar (sorted dates)
export const monthEnds=days=>days.filter((d,i)=>i+1===days.length||days[i+1].slice(0,7)!==d.slice(0,7))
// held next month? close above the mean of the last 10 month-end closes (inclusive); null before 10 are known
export function signal(closes,me,k){if(k<9)return null;let s=0;for(let j=k-9;j<=k;j++)s+=closes.get(me[j]);return closes.get(me[k])>s/10}
// the schedule a bot can trade: the close one session before month end k stands in for the month-end close
export function earlySignal(closes,me,k,prevClose){if(k<9||!prevClose)return null;let m=prevClose;for(let j=k-9;j<k;j++)m+=closes.get(me[j]);return prevClose>m/10}

// Daily book: positions set at each month-end close, starting at the last month-end before `from`.
// stress: every fill worse by that fraction. rule 'hold': every asset held at 20% (comparison).
// delay (post hoc diagnostic, default 0 as tested): 1 = trade at the next session's close; -1 = signal from the
// close one session before month end (in place of the month-end close), traded at the month-end close.
export function simulate(S,{stress=0,from=FROM,to=TO,rule='trend',delay=0,assets=ASSETS,slot=SLOT}={}){
  const ASSETS=assets,SLOT=slot,days=[...S[ASSETS[0]].close.keys()].sort(),ends=monthEnds(days),start=ends.filter(d=>d<from).at(-1)
  const meOf=Object.fromEntries(ASSETS.map(a=>[a,monthEnds(days.filter(d=>S[a].close.has(d)))]))
  const at=new Map(days.map((d,i)=>[d,i])),execOf=new Map(ends.map(e=>[days[at.get(e)+delay],e]).filter(([x])=>x))
  const sig=(a,e,k)=>delay>=0?signal(S[a].close,meOf[a],k):earlySignal(S[a].close,meOf[a],k,S[a].close.get(days[at.get(e)-1]))
  const isEnd=new Set(execOf.keys()),pos=Object.fromEntries(ASSETS.map(a=>[a,0])),byAsset=Object.fromEntries(ASSETS.map(a=>[a,0])),out=[]
  let prev=null,carry=0
  for(const d of days){if(d>to)break
    let net=carry;carry=0
    if(prev)for(const a of ASSETS){const q=pos[a],c0=S[a].close.get(prev),c1=S[a].close.get(d);if(!q||!(c0&&c1)||S[a].splits.has(d))continue
      const p=q*(c1-c0)+(S[a].div.get(d)??0)*q*WITHHOLD;net+=p;byAsset[a]+=p}
    if(isEnd.has(d)&&execOf.get(d)>=start&&execOf.get(d)<to)for(const a of ASSETS){const e=execOf.get(d),c=S[a].close.get(d),k=c?meOf[a].indexOf(e):-1
      const hold=k<0?false:rule==='hold'?true:sig(a,e,k)===true,target=hold?Math.floor(SLOT/c):0,dq=target-pos[a]
      if(dq){const cost=fees(dq>0?'buy':'sell',Math.abs(dq),c*(1+Math.sign(dq)*stress),ts(d))+Math.abs(dq)*c*stress;net-=cost;byAsset[a]-=cost}
      pos[a]=target}
    if(d>=from)out.push({d,net:money(net)});else carry=net
    prev=d}
  return {days:out,byAsset:Object.fromEntries(Object.entries(byAsset).map(([k,v])=>[k,money(v)]))}
}
export function verdict(base,stress){
  const yrs=Object.values(base.years).filter(x=>x>0).length
  const p={net:base.net>0,ci99:base.ci99[0]>0,stress:stress.net>0,years:yrs>=14,drawdown:base.dd<.25}
  return {...p,positiveYears:yrs,of:Object.keys(base.years).length,all:Object.values(p).every(Boolean)}}
export function guardOnce(url){if(fs.existsSync(url))throw Error(`${fileURLToPath(url)} exists: the test runs once (PLAN.md)`)}

function test(){guardOnce(OUT)
  const S=Object.fromEntries(ASSETS.map(a=>[a,seriesOf(JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(a+'.json.gz',STORE)))))]))
  const b=simulate(S),st=simulate(S,{stress:STRESS}),h=simulate(S,{rule:'hold'})
  const res={period:[FROM,TO],assets:ASSETS,base:summary(b.days,{boot:10000}),stress:summary(st.days),byAsset:b.byAsset,
    buyAndHoldGross:{...summary(h.days),note:'same five ETFs at 20% each, monthly rebalanced, with IBKR fees'}}
  res.pass=verdict(res.base,res.stress)
  fs.writeFileSync(OUT,JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify(res,null,1))}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  Promise.resolve().then(()=>({fetch:fetchAll,test}[cmd]??(()=>{throw Error('usage: fetch | test')}))()).catch(e=>{console.error(e);process.exit(1)})}
