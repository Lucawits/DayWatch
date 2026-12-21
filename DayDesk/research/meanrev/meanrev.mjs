// Round 10 (PLAN.md): RSI(2) mean reversion on nine sector ETFs, auction to auction, at IBKR Canada costs.
// Research only: nothing here places an order. node research/meanrev/meanrev.mjs fetch | dev | test
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {summary,fees,BOOK} from '../overnight/overnight.mjs'

const STORE=new URL('../../.automation/meanrev/',import.meta.url),DEV_OUT=new URL('results-dev.json',import.meta.url),TEST_OUT=new URL('results-test.json',import.meta.url)
export const ETFS=['XLB','XLE','XLF','XLI','XLK','XLP','XLU','XLV','XLY'],SLOT=BOOK/9,WITHHOLD=.85,MIN_TRADES=150
export const DEV=['1999-10-01','2008-12-31'],TEST=['2009-01-02','2026-12-18']
export const GRID=[5,10].flatMap(theta=>['sma5','rsi70'].map(exit=>({id:`r${theta}-${exit}`,theta,exit})))
export const CASES={base:1e-4,stress:5e-4}
const money=x=>Math.round(x*100)/100
const ET=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}),etDay=ms=>ET.format(new Date(ms))
const ts=(d,hh)=>Date.parse(d+`T${hh}:00:00Z`)

async function fetchAll(){fs.mkdirSync(STORE,{recursive:true})
  for(const s of ETFS){const url=`https://query1.finance.yahoo.com/v8/finance/chart/${s}?period1=${Date.parse('1998-12-01')/1000}&period2=${Date.parse('2027-01-01')/1000}&interval=1d&events=div,splits&includeAdjustedClose=false`
    const r=await fetch(url,{headers:{'user-agent':'Mozilla/5.0'},signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(s+' '+r.status)
    const y=(await r.json()).chart.result[0];fs.writeFileSync(new URL(s+'.json.gz',STORE),zlib.gzipSync(JSON.stringify(y)));console.log(s,y.timestamp.length,'days')}}
const load=s=>JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(s+'.json.gz',STORE))))

// {d:[], o:[], c:[], div: Map exdate->amount, splits: Set}
export function seriesOf(y){const q=y.indicators.quote[0],s={d:[],o:[],c:[]}
  for(let i=0;i<y.timestamp.length;i++)if(q.open[i]>0&&q.close[i]>0){s.d.push(etDay(y.timestamp[i]*1000));s.o.push(q.open[i]);s.c.push(q.close[i])}
  s.div=new Map(Object.values(y.events?.dividends??{}).map(e=>[etDay(e.date*1000),e.amount]))
  s.splits=new Set(Object.values(y.events?.splits??{}).map(e=>etDay(e.date*1000)));return s}
// Wilder RSI(2): averages start as the means of the first 2 changes, then avg = (avg + x) / 2
export function rsi2(c){const out=new Array(c.length).fill(null);let g=0,l=0
  for(let i=1;i<c.length;i++){const ch=c[i]-c[i-1],up=Math.max(ch,0),dn=Math.max(-ch,0)
    if(i<=2){g+=up/2;l+=dn/2}else{g=(g+up)/2;l=(l+dn)/2}
    if(i>=2)out[i]=l===0?100:100-100/(1+g/l)}
  return out}
export function sma(c,i,n){if(i<n-1)return null;let s=0;for(let j=i-n+1;j<=i;j++)s+=c[j];return s/n}

// The signal at the close of session i (r = rsi2(s.c)): 'sell' when held and the exit fires, 'buy' when flat and
// the entry fires, else null. Acted on at the next open.
export function signalAt(s,r,i,cand,held){
  if(held)return (cand.exit==='sma5'?s.c[i]>sma(s.c,i,5):r[i]>70)?'sell':null
  const m=sma(s.c,i,200);return m!=null&&r[i]!=null&&s.c[i]>m&&r[i]<cand.theta?'buy':null}
// One ETF under candidate `cand`, fills `slip` worse than the official open. Returns daily nets and trades.
export function simulate(s,cand,{from,to,slip,slot=SLOT}){
  const r=rsi2(s.c),days=new Map(),trades=[];let qty=0,pend=null,entry=null
  for(let i=0;i<s.d.length;i++){const d=s.d[i];if(d>to)break
    let net=0
    if(qty&&s.div.has(d))net+=qty*s.div.get(d)*WITHHOLD            // held at the prior close
    if(pend==='buy'){const px=s.o[i]*(1+slip),q=Math.floor(slot/s.o[i]),f=fees('buy',q,px,ts(d,'14'))
      qty=q;net+=q*(s.c[i]-px)-f;entry={d,px,fee:f,div:0};pend=null}
    else if(pend==='sell'){const px=s.o[i]*(1-slip),f=fees('sell',qty,px,ts(d,'14')),dv=s.div.has(d)?qty*s.div.get(d)*WITHHOLD:0
      net+=qty*(px-s.c[i-1])-f
      trades.push({k:s.sym,in:entry.d,out:d,days:i-s.d.indexOf(entry.d),net:money(qty*(px-entry.px)-entry.fee-f+entry.div+dv)})
      qty=0;pend=null}
    else if(qty&&!s.splits.has(d))net+=qty*(s.c[i]-s.c[i-1])
    if(qty&&entry&&s.div.has(d)&&entry.d!==d)entry.div+=qty*s.div.get(d)*WITHHOLD
    // signals at the close, acted on at the next open
    if(qty&&!pend)pend=signalAt(s,r,i,cand,true)
    else if(!qty&&!pend&&d>=from&&d<to)pend=signalAt(s,r,i,cand,false)
    if(d>=from)days.set(d,(days.get(d)??0)+net)}
  return {days,trades}
}
// Buy at the first open of the period and hold, for comparison
export function hold(s,{from,to,slot=SLOT}){const days=new Map();let qty=0
  for(let i=0;i<s.d.length;i++){const d=s.d[i];if(d<from)continue;if(d>to)break
    let net=0
    if(!qty){qty=Math.floor(slot/s.o[i]);net+=qty*(s.c[i]-s.o[i])-fees('buy',qty,s.o[i],ts(d,'14'))}
    else{if(s.div.has(d))net+=qty*s.div.get(d)*WITHHOLD;if(!s.splits.has(d))net+=qty*(s.c[i]-s.c[i-1])}
    days.set(d,net)}
  return days}
const combine=maps=>{const all=new Map();for(const m of maps)for(const [d,v] of m)all.set(d,(all.get(d)??0)+v)
  return [...all.keys()].sort().map(d=>({d,net:money(all.get(d))}))}

export function evaluate(S,cand,period,{boot=0}={}){const [from,to]=period,out={}
  for(const [name,slip] of Object.entries(CASES)){const runs=ETFS.map(k=>({k,...simulate(S[k],cand,{from,to,slip})}))
    const trades=runs.flatMap(r=>r.trades),sm=summary(combine(runs.map(r=>r.days)),name==='base'?{boot}:{})
    out[name]={...sm,trades:trades.length,winRate:trades.length?+(trades.filter(t=>t.net>0).length/trades.length).toFixed(3):null,
      avgDays:trades.length?+(trades.reduce((a,t)=>a+t.days,0)/trades.length).toFixed(2):null,
      byEtf:Object.fromEntries(runs.map(r=>[r.k,money([...r.days.values()].reduce((a,b)=>a+b,0))]))}}
  return out}
export function pick(results){const ok=GRID.filter(g=>results[g.id].base.trades>=MIN_TRADES&&results[g.id].stress.net>0)
  return ok.sort((a,b)=>results[b.id].base.net-results[a.id].base.net)[0]?.id??null}
export function verdict(base,stress){const yrs=Object.values(base.years).filter(x=>x>0).length
  const p={net:base.net>0,ci99:base.ci99[0]>0,stress:stress.net>0,years:yrs>=13,drawdown:base.dd<.25}
  return {...p,positiveYears:yrs,of:Object.keys(base.years).length,all:Object.values(p).every(Boolean)}}
export function guardOnce(url){if(fs.existsSync(url))throw Error(`${fileURLToPath(url)} exists: the test runs once (PLAN.md)`)}

const loadAll=()=>Object.fromEntries(ETFS.map(k=>[k,{...seriesOf(load(k)),sym:k}]))
function dev(){const S=loadAll(),results={}
  for(const g of GRID)results[g.id]=evaluate(S,g,DEV)
  const selected=pick(results),res={period:DEV,selected,rule:'highest base net with >= 150 trades and stress net > 0',results,
    data:Object.fromEntries(ETFS.map(k=>[k,{first:S[k].d[0],days:S[k].d.length,splits:[...S[k].splits],dividends:S[k].div.size}]))}
  fs.writeFileSync(DEV_OUT,JSON.stringify(res,null,1)+'\n')
  for(const g of GRID){const r=results[g.id];console.log(g.id.padEnd(10),'base',Math.round(r.base.net),'stress',Math.round(r.stress.net),'trades',r.base.trades,'win',r.base.winRate,'days',r.base.avgDays)}
  console.log('selected',selected)}
function test(){guardOnce(TEST_OUT)
  const d=JSON.parse(fs.readFileSync(DEV_OUT,'utf8'));if(!d.selected)throw Error('nothing was selected in development: the test is not run (PLAN.md)')
  const S=loadAll(),cand=GRID.find(g=>g.id===d.selected),r=evaluate(S,cand,TEST,{boot:10000})
  const res={period:TEST,selected:d.selected,base:r.base,stress:r.stress,
    others:Object.fromEntries(GRID.filter(g=>g.id!==d.selected).map(g=>{const o=evaluate(S,g,TEST);return [g.id,{base:o.base.net,stress:o.stress.net,trades:o.base.trades}]})),
    buyAndHold:summary(combine(ETFS.map(k=>hold(S[k],{from:TEST[0],to:TEST[1]}))))}
  res.pass=verdict(res.base,res.stress)
  fs.writeFileSync(TEST_OUT,JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify(res,null,1))}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  Promise.resolve().then(()=>({fetch:fetchAll,dev,test}[cmd]??(()=>{throw Error('usage: fetch | dev | test')}))()).catch(e=>{console.error(e);process.exit(1)})}
