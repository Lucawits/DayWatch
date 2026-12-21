// Round 11 (PLAN.md): the two passing rules, unchanged, on 17 country ETFs, 2001-2026. Selects nothing.
// Research only: nothing here places an order. node research/replicate/replicate.mjs fetch | check | test
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {seriesOf as swingSeries,simulate as swingSim,hold,GRID} from '../meanrev/meanrev.mjs'
import {seriesOf as trendSeries,simulate as trendSim} from '../trend/trend.mjs'
import {summary,BOOK} from '../overnight/overnight.mjs'

const STORE=new URL('../../.automation/replicate/',import.meta.url),OUT=new URL('results.json',import.meta.url)
export const FUNDS=['EWA','EWC','EWD','EWG','EWH','EWI','EWJ','EWK','EWL','EWM','EWN','EWO','EWP','EWQ','EWS','EWU','EWW']
export const FROM='2001-01-02',TO='2026-12-18',SLOT=BOOK/17,YEARS=18,STALE=.05
export const COSTS={swing:{base:2e-4,stress:1e-3},trend:{base:0,stress:1e-3}}
const CAND=GRID.find(g=>g.id==='r10-rsi70'),money=x=>Math.round(x*100)/100

async function fetchAll(){fs.mkdirSync(STORE,{recursive:true})
  for(const s of FUNDS){const url=`https://query1.finance.yahoo.com/v8/finance/chart/${s}?period1=${Date.parse('1996-01-01')/1000}&period2=${Date.parse('2027-01-01')/1000}&interval=1d&events=div,splits&includeAdjustedClose=false`
    const r=await fetch(url,{headers:{'user-agent':'Mozilla/5.0'},signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(s+' '+r.status)
    const y=(await r.json()).chart.result[0];fs.writeFileSync(new URL(s+'.json.gz',STORE),zlib.gzipSync(JSON.stringify(y)));console.log(s,y.timestamp.length,'days')}}
const load=s=>JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(s+'.json.gz',STORE))))

// share of sessions from `from` on whose open equals the prior close (a stale open)
export function staleShare(s,from=FROM){let n=0,k=0;for(let i=1;i<s.d.length;i++){if(s.d[i]<from)continue;n++;if(s.o[i]===s.c[i-1])k++}return n?+(k/n).toFixed(4):null}
const combine=maps=>{const all=new Map();for(const m of maps)for(const [d,v] of m)all.set(d,(all.get(d)??0)+v)
  return [...all.keys()].sort().map(d=>({d,net:money(all.get(d))}))}
export function swing(M,{slip,funds=FUNDS,boot=0}){
  const runs=funds.map(k=>({k,...swingSim(M[k],CAND,{from:FROM,to:TO,slip,slot:SLOT})})),trades=runs.flatMap(r=>r.trades)
  return {...summary(combine(runs.map(r=>r.days)),{boot}),trades:trades.length,winRate:trades.length?+(trades.filter(t=>t.net>0).length/trades.length).toFixed(3):null,
    byFund:Object.fromEntries(runs.map(r=>[r.k,money([...r.days.values()].reduce((a,b)=>a+b,0))]))}}
export function trend(T,{stress,funds=FUNDS,boot=0}){
  const r=trendSim(T,{delay:-1,assets:funds,slot:SLOT,stress,from:FROM,to:TO})
  return {...summary(r.days,{boot}),byFund:r.byAsset}}
export function verdict(base,stress){const yrs=Object.values(base.years).filter(x=>x>0).length
  const p={net:base.net>0,ci99:base.ci99[0]>0,stress:stress.net>0,years:yrs>=YEARS,drawdown:base.dd<.25}
  return {...p,positiveYears:yrs,of:Object.keys(base.years).length,all:Object.values(p).every(Boolean)}}
export function guardOnce(url){if(fs.existsSync(url))throw Error(`${fileURLToPath(url)} exists: the test runs once (PLAN.md)`)}

function loadAll(){const M={},T={};for(const k of FUNDS){const y=load(k);M[k]={...swingSeries(y),sym:k};T[k]=trendSeries(y)}return {M,T}}
function check(){const {M}=loadAll()
  for(const k of FUNDS){const s=M[k];console.log(k,'first',s.d[0],'sessions',s.d.length,'last',s.d.at(-1),'stale opens',staleShare(s),'splits',[...s.splits].join(',')||'-','dividends',s.div.size)}}
function test(){guardOnce(OUT)
  const {M,T}=loadAll(),stale=Object.fromEntries(FUNDS.map(k=>[k,staleShare(M[k])])),clean=FUNDS.filter(k=>stale[k]<=STALE)
  const res={period:[FROM,TO],funds:FUNDS,stale,
    swing:{base:swing(M,{slip:COSTS.swing.base,boot:10000}),stress:swing(M,{slip:COSTS.swing.stress})},
    trend:{base:trend(T,{stress:COSTS.trend.base,boot:10000}),stress:trend(T,{stress:COSTS.trend.stress})},
    buyAndHold:summary(combine(FUNDS.map(k=>hold(M[k],{from:FROM,to:TO,slot:SLOT}))))}
  if(clean.length<FUNDS.length)res.withoutStale={funds:clean,swing:swing(M,{slip:COSTS.swing.base,funds:clean}).net,trend:trend(T,{stress:0,funds:clean}).net}
  res.pass={swing:verdict(res.swing.base,res.swing.stress),trend:verdict(res.trend.base,res.trend.stress)}
  fs.writeFileSync(OUT,JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify(res,null,1))}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  Promise.resolve().then(()=>({fetch:fetchAll,check,test}[cmd]??(()=>{throw Error('usage: fetch | check | test')}))()).catch(e=>{console.error(e);process.exit(1)})}
