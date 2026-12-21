// Round 8 (PLAN.md): fade SPY's opening gap, exit in the closing auction, at IBKR Canada costs.
// Research only: nothing here places an order. node research/spygap/spygap.mjs fetch | dev | test
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {series,summary,fees,BOOK} from '../overnight/overnight.mjs'

const STORE=new URL('../../.automation/spygap/',import.meta.url),OUT=n=>new URL(`results-${n}.json`,import.meta.url)
export const DEV=['1998-01-02','2006-12-29'],TEST=['2007-01-03','2026-12-18']
export const GRID=[.0025,.005,.01].flatMap(t=>['both','long'].map(side=>({id:`g${+(t*100).toFixed(2)}-${side}`,t,side})))
export const CASES={base:{entry:1e-4,close:0},stress:{entry:3e-4,close:2e-4}}
const money=x=>Math.round(x*100)/100
const ET=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}),etDay=ms=>ET.format(new Date(ms))
const openTs=d=>Date.parse(d+'T14:31:00Z'),closeTs=d=>Date.parse(d+'T21:00:00Z')

// One day. p0: prior session {c}; p1: this session {o, c}; div: dividend going ex today.
export function day(d,p0,p1,div,cand,cs){
  const gap=(p1.o+div)/p0.c-1;let sg=0
  if(gap<=-cand.t)sg=1;else if(gap>=cand.t&&cand.side==='both')sg=-1
  if(!sg)return null
  const entry=p1.o*(1+sg*cs.entry),exit=p1.c*(1-sg*cs.close),qty=Math.floor(BOOK/p1.o)
  const f=fees(sg>0?'buy':'sell',qty,entry,openTs(d))+fees(sg>0?'sell':'buy',qty,exit,closeTs(d))
  return {d,side:sg>0?'long':'short',gap:+(gap*1e4).toFixed(1),qty,entry:+entry.toFixed(4),exit:+exit.toFixed(4),net:money(sg*qty*(exit-entry)-f)}
}
export function run(s,[from,to],cand,cs){
  const days=[...s.px.keys()].sort(),out=[]
  for(let i=1;i<days.length;i++){const d=days[i];if(d<from||d>to)continue
    const t=day(d,s.px.get(days[i-1]),s.px.get(d),s.div.get(d)??0,cand,cs);if(t)out.push(t)}
  return out
}
export const qualifies=r=>r.base.n>=100&&r.stress.net>0
export function pick(res){const ok=Object.entries(res).filter(([,r])=>qualifies(r)).sort((a,b)=>b[1].base.net-a[1].base.net);return ok.length?ok[0][0]:null}
export function verdict(base,stress){
  const yrs=Object.values(base.years).filter(x=>x>0).length
  const p={net:base.net>0,ci99:base.ci99[0]>0,stress:stress.net>0,years:yrs>=14,drawdown:base.dd<.25}
  return {...p,positiveYears:yrs,of:20,all:Object.values(p).every(Boolean)}
}
export function guardOnce(url){if(fs.existsSync(url))throw Error(`${fileURLToPath(url)} exists: the test runs once (PLAN.md)`)}

// ---- data ----------------------------------------------------------------------------------------------
async function fetchDev(){
  const url=`https://query1.finance.yahoo.com/v8/finance/chart/SPY?period1=${Date.parse('1997-12-01')/1000}&period2=${Date.parse('2007-01-10')/1000}&interval=1d&events=div,splits&includeAdjustedClose=false`
  const r=await fetch(url,{headers:{'user-agent':'Mozilla/5.0'},signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(r.status)
  fs.mkdirSync(STORE,{recursive:true});fs.writeFileSync(new URL('SPY-dev.json.gz',STORE),zlib.gzipSync(JSON.stringify((await r.json()).chart.result[0])));console.log('saved')
}
export function devSeries(y){
  const q=y.indicators.quote[0],px=new Map()
  for(let i=0;i<y.timestamp.length;i++){const d=etDay(y.timestamp[i]*1000);if(d>DEV[1])continue;if(q.open[i]>0&&q.close[i]>0)px.set(d,{o:q.open[i],c:q.close[i]})}
  return {px,div:new Map(Object.values(y.events?.dividends??{}).map(e=>[etDay(e.date*1000),e.amount]))}
}
const loadGz=u=>JSON.parse(zlib.gunzipSync(fs.readFileSync(u)))
function evaluate(s,period){const res={}
  for(const g of GRID)res[g.id]={base:summary(run(s,period,g,CASES.base),{boot:10000}),stress:summary(run(s,period,g,CASES.stress))}
  return res}
function dev(){
  const s=devSeries(loadGz(new URL('SPY-dev.json.gz',STORE))),res=evaluate(s,DEV),selected=pick(res)
  for(const [id,r] of Object.entries(res))console.log(id.padEnd(12),'n',r.base.n,'base',r.base.net,'stress',r.stress.net,'years+',Object.values(r.base.years).filter(x=>x>0).length+'/'+Object.keys(r.base.years).length)
  fs.writeFileSync(OUT('dev'),JSON.stringify({period:DEV,selected,results:res},null,1)+'\n');console.log('selected:',selected??'none')
}
function test(){
  guardOnce(OUT('test'));const sel=JSON.parse(fs.readFileSync(OUT('dev'))).selected
  if(!sel)throw Error('development selected nothing: no test (PLAN.md)')
  const s=series(loadGz(new URL('../../.automation/overnight/SPY.json.gz',import.meta.url))),cand=GRID.find(g=>g.id===sel)
  const base=run(s,TEST,cand,CASES.base),stress=run(s,TEST,cand,CASES.stress)
  const res={period:TEST,selected:sel,base:summary(base,{boot:10000}),stress:summary(stress),after2013:summary(base.filter(t=>t.d>='2013-01-01')),
    bySide:Object.fromEntries(['long','short'].map(k=>[k,summary(base.filter(t=>t.side===k))]).filter(([,v])=>v.n>0)),
    notSelected:Object.fromEntries(GRID.filter(g=>g.id!==sel).map(g=>[g.id,{base:money(run(s,TEST,g,CASES.base).reduce((a,t)=>a+t.net,0)),stress:money(run(s,TEST,g,CASES.stress).reduce((a,t)=>a+t.net,0))}]))}
  res.pass=verdict(res.base,res.stress)
  fs.writeFileSync(OUT('test'),JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify(res,null,1))
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  Promise.resolve().then(()=>({fetch:fetchDev,dev,test}[cmd]??(()=>{throw Error('usage: fetch | dev | test')}))()).catch(e=>{console.error(e);process.exit(1)})
}
