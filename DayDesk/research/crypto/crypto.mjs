// Round 13 (PLAN.md): rounds 9 and 10's rules, frozen, on Bitcoin and Ether, 2015-07..2026-12, at crypto costs.
// Selects nothing. Research only: nothing here places an order. node research/crypto/crypto.mjs fetch | check | test
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {rsi2,signalAt,GRID} from '../meanrev/meanrev.mjs'
import {monthEnds,signal,guardOnce} from '../trend/trend.mjs'
import {summary,BOOK} from '../overnight/overnight.mjs'

const STORE=new URL('../../.automation/crypto/',import.meta.url),OUT=new URL('results.json',import.meta.url)
export const COINS=['BTC-USD','ETH-USD'],FROM='2015-07-01',TO='2026-12-26',YEARS=9
export const SLOTS={trend:BOOK/5,swing:BOOK/9}
export const CASES={base:{fee:.0025,slip:.0005},stress:{fee:.008,slip:.001}}
const CAND=GRID.find(g=>g.id==='r10-rsi70'),money=x=>Math.round(x*100)/100

async function fetchAll(){fs.mkdirSync(STORE,{recursive:true})
  for(const s of COINS){const url=`https://query1.finance.yahoo.com/v8/finance/chart/${s}?period1=${Date.parse('2014-01-01')/1000}&period2=${Date.parse('2027-01-01')/1000}&interval=1d`
    const r=await fetch(url,{headers:{'user-agent':'Mozilla/5.0'},signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(s+' '+r.status)
    const y=(await r.json()).chart.result[0];fs.writeFileSync(new URL(s+'.json.gz',STORE),zlib.gzipSync(JSON.stringify(y)));console.log(s,y.timestamp.length,'days')}}
const load=s=>JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(s+'.json.gz',STORE))))

// {d:[UTC date], o:[], c:[]}; rows without a positive open and close are dropped; a repeated date keeps the last row
export function seriesOf(y){const q=y.indicators.quote[0],m=new Map()
  for(let i=0;i<y.timestamp.length;i++)if(q.open[i]>0&&q.close[i]>0)m.set(new Date(y.timestamp[i]*1000).toISOString().slice(0,10),[q.open[i],q.close[i]])
  const d=[...m.keys()].sort();return {d,o:d.map(x=>m.get(x)[0]),c:d.map(x=>m.get(x)[1])}}

// Round 10's r10-rsi70 on one coin: buy at the next open after a close above the 200-bar mean with RSI(2) < 10,
// sell at the next open after RSI(2) closes above 70. Fractional quantity slot/open; fee and slippage per fill.
export function swing(s,{fee,slip},{from=FROM,to=TO,slot=SLOTS.swing}={}){
  const r=rsi2(s.c),days=new Map(),trades=[];let qty=0,pend=null,entry=null
  for(let i=0;i<s.d.length;i++){const d=s.d[i];if(d>to)break
    let net=0
    if(pend==='buy'){const px=s.o[i]*(1+slip),q=slot/s.o[i],f=q*px*fee;qty=q;net+=q*(s.c[i]-px)-f;entry={d,i,px,f};pend=null}
    else if(pend==='sell'){const px=s.o[i]*(1-slip),f=qty*px*fee;net+=qty*(px-s.c[i-1])-f
      trades.push({in:entry.d,out:d,days:i-entry.i,net:money(qty*(px-entry.px)-entry.f-f)});qty=0;pend=null}
    else if(qty)net+=qty*(s.c[i]-s.c[i-1])
    if(qty&&!pend)pend=signalAt(s,r,i,CAND,true)
    else if(!qty&&!pend&&d>=from&&d<to)pend=signalAt(s,r,i,CAND,false)
    if(d>=from)days.set(d,net)}
  return {days,trades}}

// Round 9's rule on one coin: at each month-end close, hold slot/close of the coin if its close is above the mean
// of the last 10 month-end closes (inclusive), else none; traded at that close. Positions start at the last
// month-end before `from`; that trade's cost is carried into the first day.
export function trend(s,{fee,slip},{from=FROM,to=TO,slot=SLOTS.trend}={}){
  const close=new Map(s.d.map((d,i)=>[d,s.c[i]])),me=monthEnds(s.d),idx=new Map(me.map((d,k)=>[d,k]))
  const start=me.filter(d=>d<from).at(-1)??me[0],days=new Map();let pos=0,carry=0,held=0,months=0
  for(let i=0;i<s.d.length;i++){const d=s.d[i];if(d>to)break
    let net=carry;carry=0
    if(i&&pos)net+=pos*(s.c[i]-s.c[i-1])
    if(idx.has(d)&&d>=start&&d<to){const k=idx.get(d),c=close.get(d),target=signal(close,me,k)===true?slot/c:0
      net-=Math.abs(target-pos)*c*(fee+slip);pos=target;months++;if(target)held++}
    if(d>=from)days.set(d,net);else carry=net}
  return {days,months,held}}

// Buy at the first open on or after `from` and hold, for comparison
export function hold(s,{fee,slip},{from=FROM,to=TO,slot=SLOTS.trend}={}){const days=new Map();let qty=0
  for(let i=0;i<s.d.length;i++){const d=s.d[i];if(d<from)continue;if(d>to)break
    if(!qty){const px=s.o[i]*(1+slip);qty=slot/s.o[i];days.set(d,qty*(s.c[i]-px)-qty*px*fee)}else days.set(d,qty*(s.c[i]-s.c[i-1]))}
  return days}

export const combine=maps=>{const all=new Map();for(const m of maps)for(const [d,v] of m)all.set(d,(all.get(d)??0)+v)
  return [...all.keys()].sort().map(d=>({d,net:money(all.get(d))}))}
export function verdict(base,stress){const yrs=Object.values(base.years).filter(x=>x>0).length
  const p={net:base.net>0,ci99:base.ci99[0]>0,stress:stress.net>0,years:yrs>=YEARS,drawdown:base.dd<.25}
  return {...p,positiveYears:yrs,of:Object.keys(base.years).length,all:Object.values(p).every(Boolean)}}
const sumOf=m=>money([...m.values()].reduce((a,b)=>a+b,0))
export function run(S,cse,boot=0){
  const sw=COINS.map(k=>({k,...swing(S[k],cse)})),tr=COINS.map(k=>({k,...trend(S[k],cse)})),trades=sw.flatMap(r=>r.trades)
  return {swing:{...summary(combine(sw.map(r=>r.days)),{boot}),trades:trades.length,
      winRate:trades.length?+(trades.filter(t=>t.net>0).length/trades.length).toFixed(3):null,
      avgDays:trades.length?+(trades.reduce((a,t)=>a+t.days,0)/trades.length).toFixed(2):null,byCoin:Object.fromEntries(sw.map(r=>[r.k,sumOf(r.days)]))},
    trend:{...summary(combine(tr.map(r=>r.days)),{boot}),byCoin:Object.fromEntries(tr.map(r=>[r.k,{net:sumOf(r.days),monthsHeld:r.held,of:r.months}]))}}}

// data quality only: coverage, gaps and the largest daily moves; no rule is run
function check(){for(const k of COINS){const s=seriesOf(load(k));let gaps=0,big=[]
  for(let i=1;i<s.d.length;i++){if(Date.parse(s.d[i])-Date.parse(s.d[i-1])>864e5)gaps++;big.push([Math.abs(Math.log(s.c[i]/s.c[i-1])),s.d[i]])}
  big.sort((a,b)=>b[0]-a[0]);console.log(k,'first',s.d[0],'last',s.d.at(-1),'days',s.d.length,'gaps',gaps,'largest |log move|',big.slice(0,3).map(([x,d])=>d+' '+x.toFixed(3)).join(', '))}}
function test(){guardOnce(OUT)
  const S=Object.fromEntries(COINS.map(k=>[k,seriesOf(load(k))])),base=run(S,CASES.base,10000),stress=run(S,CASES.stress)
  const res={period:[FROM,TO],coins:COINS,costs:CASES,data:Object.fromEntries(COINS.map(k=>[k,{first:S[k].d[0],last:S[k].d.at(-1),days:S[k].d.length}])),
    trend:{base:base.trend,stress:stress.trend},swing:{base:base.swing,stress:stress.swing},
    buyAndHold:Object.fromEntries(COINS.map(k=>{const h=summary(combine([hold(S[k],CASES.base)]));return [k,{slot:SLOTS.trend,net:h.net,dd:h.dd,years:h.years}]})),
    pass:{trend:verdict(base.trend,stress.trend),swing:verdict(base.swing,stress.swing)}}
  fs.writeFileSync(OUT,JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify(res,null,1))}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  Promise.resolve().then(()=>({fetch:fetchAll,check,test}[cmd]??(()=>{throw Error('usage: fetch | check | test')}))()).catch(e=>{console.error(e);process.exit(1)})}
