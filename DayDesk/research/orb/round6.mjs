// Round 6 (ROUND6.md): 5-minute ORB on Stocks in Play at real broker costs, with the spread measured at 09:35.
// Development 2023-01-03..2026-12-18 (cached ORB data); one test on 2016-01-04..2022-12-30.
// node research/orb/round6.mjs quotes-dev | ticks-dev | dev | fetch-test daily|open|minute|quotes|ticks | test
// Read-only Alpaca market data; keys from the environment. Nothing here places an order.
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {CostModel} from '../../quant/src/costs.mjs'
import {get,openUtc} from '../daily/fetch.mjs'
import {STORE,save,load,has,universe,allOpens,inPlay,trade,stats,NO_HL,daily,open,minute} from './orb.mjs'

export const DEV={from:'2023-01-03',to:'2026-12-18',root:STORE}
export const TEST={from:'2016-01-04',to:'2022-12-30',root:new URL('../../.automation/orb16/',import.meta.url)}
const OUT=n=>new URL(`results-round6-${n}.json`,import.meta.url)
const iso=t=>new Date(t).toISOString()
const median=a=>{const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2}

// ---- grid: 3 spread limits x 2 stop widths x 2 sides --------------------------------------------------
export const GRID=[]
for(const maxH of [Infinity,3,1.5])for(const stop of [.1,.25])for(const side of ['both','long'])
  GRID.push({id:`h${maxH===Infinity?'any':maxH}-s${stop}-${side}`,maxH,stop,side})
export const BASELINE='hany-s0.1-both'

// ---- costs ---------------------------------------------------------------------------------------------
// h: quoted half-spread at 09:35 in dollars. Entry and stop fills pay k*h + s*price; the close fill pays c*price.
export const CASES={gross:{k:0,s:0,c:0,fees:false},base:{k:1,s:1e-4,c:0},stress:{k:2,s:3e-4,c:2e-4}}
// Commission schedules (ROUND6.md). Regulatory fees (SEC, FINRA TAF on sells) come from quant/src/costs.mjs;
// CAT $0.00003 a share on every fill.
export const BROKERS={
  ibkr:{commissionPerShare:.005,minimumCommission:1,maxCommissionFraction:.01},
  alpaca:{commissionPerShare:0,minimumCommission:0,maxCommissionFraction:.01}}
export const PRIMARY='ibkr',CAT=3e-5
const models=Object.fromEntries(Object.entries(BROKERS).map(([k,v])=>[k,new CostModel(v)]))
export const feesOf=broker=>(side,qty,px,ts)=>models[broker].fees(side,qty,px,ts)+CAT*qty
export function fillFor(q,c,broker){
  return {side:p=>c.k*q.h+c.s*p,close:p=>c.c*p,fees:c.fees===false?()=>0:feesOf(broker)}
}

// ---- quotes: NBBO at 09:35 -----------------------------------------------------------------------------
// Median half-spread of the quotes strictly before the cutoff; crossed or empty quotes are skipped.
export function spreadOf(qs,cutoff){
  const h=[],b=[]
  for(const x of qs){if(!(Date.parse(x.t)<cutoff&&x.bp>0&&x.ap>=x.bp))continue;h.push((x.ap-x.bp)/2);b.push((x.ap-x.bp)/(x.ap+x.bp)*1e4)}
  return h.length?{h:+median(h).toFixed(5),hbp:+median(b).toFixed(3),n:h.length}:null
}
async function pagesOf(url,key){const out={};let token=''
  do{const j=await get(url+(token?'&page_token='+token:''));for(const [k,v] of Object.entries(j[key]??{}))(out[k]??=[]).push(...v);token=j.next_page_token}while(token)
  return out}
async function fetchQuotes(picks,{root,from,to}){
  const name='round6/quotes.json.gz',store=has(name,root)?load(name,root):{}
  let n=0,fb=0,miss=0;const t0=Date.now()
  for(const d of Object.keys(picks).sort()){if(d<from||d>to||d in store||!picks[d].length)continue
    const cut=openUtc(d)+300e3,syms=picks[d].map(p=>p.k),day={}
    const got=await pagesOf(`https://data.alpaca.markets/v2/stocks/quotes?symbols=${syms.join(',')}&start=${iso(cut-5e3)}&end=${iso(cut)}&feed=sip&limit=10000`,'quotes')
    for(const k of syms){let s=spreadOf(got[k]??[],cut)
      if(!s){const j=await get(`https://data.alpaca.markets/v2/stocks/quotes?symbols=${k}&start=${iso(cut-300e3)}&end=${iso(cut)}&feed=sip&limit=1&sort=desc`)
        s=spreadOf(j.quotes?.[k]??[],cut);if(s){s.fallback=1;fb++}else miss++}
      day[k]=s}
    store[d]=day
    if(++n%50===0){save(name,store,root);console.log(d,n,'days',fb,'fallbacks',miss,'missing',((Date.now()-t0)/1000).toFixed(0)+'s')}}
  save(name,store,root);console.log('quotes',n,'days fetched,',fb,'fallbacks,',miss,'missing')
  return store
}

// ---- SIP prints of ambiguous entry minutes, batched by (date, minute) ---------------------------------
async function fetchTicks(want,store,name,root){
  const groups=new Map()
  for(const [key,em] of want){if(key in store)continue;const [d,k]=key.split('|'),g=d+'|'+em;(groups.get(g)??groups.set(g,[]).get(g)).push(k)}
  let n=0;const t0=Date.now()
  for(const [g,ks] of groups){const [d,em]=g.split('|'),s=openUtc(d)+(+em)*60e3
    for(let j=0;j<ks.length;j+=100){const b=ks.slice(j,j+100)
      const got=await pagesOf(`https://data.alpaca.markets/v2/stocks/trades?symbols=${b.join(',')}&start=${iso(s)}&end=${iso(s+60e3)}&feed=sip&limit=10000`,'trades')
      for(const k of b)store[d+'|'+k]=(got[k]??[]).filter(x=>Date.parse(x.t)<s+60e3&&!(x.c??[]).some(c=>NO_HL.has(c))).map(x=>x.p)}
    if(++n%500===0){save(name,store,root);console.log(n,'of',groups.size,'minute groups',((Date.now()-t0)/1000).toFixed(0)+'s')}}
  save(name,store,root);console.log('ticks:',want.size,'wanted,',groups.size,'minute groups fetched')
  return store
}

// ---- simulation ----------------------------------------------------------------------------------------
export function context(root){
  return {picks:inPlay(universe(root),allOpens(root)),cal:new Map(load('../im/calendar.json.gz').map(x=>[x.date,x.close])),
    quotes:has('round6/quotes.json.gz',root)?load('round6/quotes.json.gz',root):{}}
}
function ticksOf(root){
  const t={};if(fs.existsSync(new URL('ticks/',root)))for(const f of fs.readdirSync(new URL('ticks/',root)).sort())Object.assign(t,load('ticks/'+f,root))
  if(has('round6/ticks.json.gz',root))Object.assign(t,load('round6/ticks.json.gz',root))
  return t
}
// One candidate under one cost case. ticks: object keyed date|symbol, or undefined (no print resolution).
export function simulate(ctx,{root,from,to},cand,c,broker,ticks){
  const out=[],skip={noBars:0,noQuote:0,spread:0,short:0};let month=null,mins={}
  for(const d of Object.keys(ctx.picks).sort()){if(d<from||d>to)continue
    if(d.slice(0,7)!==month){month=d.slice(0,7);mins=has(`minute/${month}.json.gz`,root)?load(`minute/${month}.json.gz`,root):{}}
    const [h,m]=ctx.cal.get(d).split(':').map(Number),closeMin=h*60+m-570
    for(const p of ctx.picks[d]){const b=mins[d]?.[p.k];if(!b){skip.noBars++;continue}
      const q=ctx.quotes[d]?.[p.k];if(!q){skip.noQuote++;continue}
      if(q.hbp>cand.maxH){skip.spread++;continue}
      const t=trade(b,p.atr,p.close,closeMin,d,{stopMult:cand.stop,fill:fillFor(q,c,broker),...(ticks&&{ticks:ticks[d+'|'+p.k]??null})})
      if(!t)continue
      if(cand.side==='long'&&t.side==='short'){skip.short++;continue}
      out.push({d,k:p.k,hbp:q.hbp,...t})}}
  return {trades:out,skip}
}
// Every entry minute whose range reaches the stop under any candidate and case: the widest set is the
// 10%-ATR stop at stress costs (highest entry, nearest stop).
function wanted(ctx,period){
  const want=new Map()
  for(const broker of Object.keys(BROKERS))for(const t of simulate(ctx,period,GRID.find(g=>g.id===BASELINE),CASES.stress,broker).trades)if(t.amb)want.set(t.d+'|'+t.k,t.em)
  return want
}
export const unresolved=tr=>tr.filter(t=>t.res==='unresolved').length
// upper bound of the gross exposure a day needs: the sum of that day's entry notionals
export function peakDay(tr){const m=new Map();for(const t of tr)m.set(t.d,(m.get(t.d)??0)+t.qty*t.entry);return Math.round(Math.max(0,...m.values()))}
function evaluate(ctx,period,cand,ticks){
  const r={}
  for(const broker of Object.keys(BROKERS)){const b={}
    for(const [name,c] of Object.entries(CASES)){if(name==='gross'&&broker!==PRIMARY)continue
      const {trades,skip}=simulate(ctx,period,cand,c,broker,ticks)
      b[name]={...stats(trades,{boot:name==='base'?10000:0}),unresolved:unresolved(trades),...(name==='base'&&{skip,
        bp:+(trades.reduce((s,t)=>s+t.net,0)/trades.reduce((s,t)=>s+t.qty*t.entry,0)*1e4).toFixed(2),peakDayNotional:peakDay(trades)})}}
    r[broker]=b}
  return r
}
export function qualifies(r){return r.base.n>=1000&&r.stress.net>0}
export function pick(results){
  const ok=Object.entries(results).filter(([,r])=>qualifies(r[PRIMARY])).sort((a,b)=>b[1][PRIMARY].base.net-a[1][PRIMARY].base.net)
  return ok.length?ok[0][0]:null
}
export function verdict(r){
  const b=r.base,years=['2016','2017','2018','2019','2020','2021','2022'].filter(y=>(b.years[y]??0)>0).length
  const p={net:b.net>0,ci:b.ci95[0]>0,stress:r.stress.net>0,years:years>=5,drawdown:b.dd<.25}
  return {...p,positiveYears:years,all:Object.values(p).every(Boolean)}
}
export function guardOnce(url){if(fs.existsSync(url))throw Error(`${fileURLToPath(url)} exists: the test runs once (ROUND6.md)`)}

// ---- commands ------------------------------------------------------------------------------------------
async function etbFlags(syms){
  const out={};for(const s of syms){try{const a=await get(`https://paper-api.alpaca.markets/v2/assets/${s}`);out[s]=a.easy_to_borrow?'etb':'not-etb'}catch{out[s]='unknown'}}
  return out
}
async function dev(){
  const ctx=context(DEV.root),ticks=ticksOf(DEV.root),results={}
  for(const g of GRID){results[g.id]=evaluate(ctx,DEV,g,ticks);const x=results[g.id][PRIMARY]
    console.log(g.id.padEnd(20),'n',x.base.n,'gross',x.gross.net,'base',x.base.net,'stress',x.stress.net,'| alpaca base',results[g.id].alpaca.base.net,'stress',results[g.id].alpaca.stress.net)}
  const selected=pick(results)
  // diagnostic only: shorts of the baseline split by Alpaca's current easy-to-borrow flag
  const shorts=simulate(ctx,DEV,GRID.find(g=>g.id===(selected??BASELINE)),CASES.base,PRIMARY,ticks).trades.filter(t=>t.side==='short')
  const flags=await etbFlags([...new Set(shorts.map(t=>t.k))]),etb={}
  for(const t of shorts){const f=flags[t.k];etb[f]??={n:0,net:0};etb[f].n++;etb[f].net=+(etb[f].net+t.net).toFixed(2)}
  const hbp=Object.values(ctx.quotes).flatMap(d=>Object.values(d)).filter(Boolean).map(q=>q.hbp)
  const res={period:DEV,primary:PRIMARY,grid:GRID.map(g=>g.id),selected,shortsByCurrentBorrowFlag:{candidate:selected??BASELINE,...etb},
    spreads:{n:hbp.length,medianHalfSpreadBp:+median(hbp).toFixed(2),share:{le1_5:+(hbp.filter(x=>x<=1.5).length/hbp.length).toFixed(3),le3:+(hbp.filter(x=>x<=3).length/hbp.length).toFixed(3)}},
    results}
  fs.writeFileSync(OUT('dev'),JSON.stringify(res,null,1)+'\n')
  console.log('selected:',selected??'none (no candidate has >= 1,000 trades and stress net > 0 at '+PRIMARY+' costs)')
}
async function fetchTest(step){
  const {root,from,to}=TEST
  if(step==='daily')return daily({root,start:'2015-10-01',end:to})
  if(step==='open')return open({root,from:'2015-12-01',to})
  if(step==='minute')return minute({root,from,to})
  const ctx=context(root)
  if(step==='quotes')return fetchQuotes(ctx.picks,TEST)
  if(step==='ticks'){const sel=JSON.parse(fs.readFileSync(OUT('dev'))).selected;if(!sel)throw Error('no candidate selected: no test data needed')
    const name='round6/ticks.json.gz';return fetchTicks(wanted(ctx,TEST),has(name,root)?load(name,root):{},name,root)}
  throw Error('fetch-test daily|open|minute|quotes|ticks')
}
async function test(){
  guardOnce(OUT('test'))
  const sel=JSON.parse(fs.readFileSync(OUT('dev'))).selected
  if(!sel)throw Error('development selected no candidate: no test (ROUND6.md)')
  const ctx=context(TEST.root),ticks=ticksOf(TEST.root),res={period:TEST,primary:PRIMARY,selected:sel}
  res.candidate=evaluate(ctx,TEST,GRID.find(g=>g.id===sel),ticks)
  res.baseline=sel===BASELINE?'same as candidate':evaluate(ctx,TEST,GRID.find(g=>g.id===BASELINE),ticks)
  res.pass=verdict(res.candidate[PRIMARY]);res.alpacaCosts=verdict(res.candidate.alpaca)
  fs.writeFileSync(OUT('test'),JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify(res,null,1))
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [cmd,arg]=process.argv.slice(2)
  const cmds={
    'quotes-dev':()=>fetchQuotes(context(DEV.root).picks,DEV),
    'ticks-dev':()=>{const name='round6/ticks.json.gz',ctx=context(DEV.root),have=ticksOf(DEV.root),want=wanted(ctx,DEV)
      for(const k of [...want.keys()])if(k in have)want.delete(k)
      if(process.env.ROUND6_LIST_ONLY){console.log(want.size,'missing entry minutes');return}
      return fetchTicks(want,has(name,DEV.root)?load(name,DEV.root):{},name,DEV.root)},
    dev,'fetch-test':()=>fetchTest(arg),test}
  Promise.resolve().then(()=>(cmds[cmd]??(()=>{throw Error('usage: quotes-dev | ticks-dev | dev | fetch-test <step> | test')}))()).catch(e=>{console.error(e);process.exit(1)})
}
