// Round 4 post hoc diagnostic (written after the single validation/holdout run; changes no rule and no result).
// Question: could the frozen rule's shorts have been borrowed? Historical borrow data is not available, so this uses
// Alpaca's asset flags as of the run date (shortable, easy_to_borrow, status). That is today's state, not the state
// on each trade day: a stock that collapsed may since have been delisted (inactive) or made hard to borrow.
// node research/auction/borrow.mjs
import fs from 'node:fs'
import zlib from 'node:zlib'
import {get} from '../daily/fetch.mjs'
import {loadRows} from './data.mjs'
import {GRID,PERIODS,ADJ,dayIndex,picks,simulate,ssr} from './auction.mjs'

const STORE=new URL('../../.automation/auction/',import.meta.url),HERE=new URL('./',import.meta.url)
const load=n=>JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(n,STORE))))
const money=x=>Math.round(x*100)/100

async function assets(){const f=new URL('assets.json.gz',STORE);if(fs.existsSync(f))return load('assets.json.gz')
  const out={}
  for(const status of ['inactive','active'])for(const a of await get(`https://paper-api.alpaca.markets/v2/assets?status=${status}&asset_class=us_equity`))
    out[a.symbol]=[a.status,a.shortable?1:0,a.easy_to_borrow?1:0]
  fs.writeFileSync(f,zlib.gzipSync(JSON.stringify(out)));return out}

const group=a=>!a?'not listed now':a[0]!=='active'?'inactive now':a[2]?'easy to borrow now':a[1]?'shortable, hard to borrow now':'not shortable now'

const A=await assets(),R=loadRows(),start=dayIndex(R),L=load('lows.json.gz'),pr=load('prints.json.gz'),spyD=load('spy.json.gz')
const id=JSON.parse(fs.readFileSync(new URL('results/dev.json',HERE))).chosen,rule=GRID.find(r=>r.id===id)
const pick=d=>picks(R,start[d],start[d+1],{...rule,N:1e9}).filter(i=>!ssr(L,R.syms[R.sym[i]],R.days,d)).slice(0,rule.N)
const key=i=>R.days[R.day[i]]+'|'+R.syms[R.sym[i]],opens=i=>{const p=pr[key(i)];return p?p[0]:R.o[i]*(1-ADJ)}
const res={note:'post hoc diagnostic; asset flags as of '+new Date().toISOString().slice(0,10)+', not historical',rule:id}
for(const [name,P] of [['validation',PERIODS.val],['holdout',PERIODS.hold]]){
  const tr=simulate(R,start,rule,P,spyD,opens,{pick}),shorts=tr.filter(t=>t.k!=='SPY'),spy=tr.filter(t=>t.k==='SPY').reduce((a,t)=>a+t.net,0)
  const g={};for(const t of shorts){const k=group(A[t.k]);(g[k]??={shorts:0,net:0}).shorts++;g[k].net+=t.net}
  for(const v of Object.values(g))v.net=money(v.net)
  const by=(f,cuts)=>{const o={};for(const t of shorts){const x=f(t),k=cuts.find(([,lo,hi])=>x>=lo&&x<hi)?.[0]??'other';(o[k]??={shorts:0,net:0}).shorts++;o[k].net+=t.net}
    for(const v of Object.values(o))v.net=money(v.net);return o}
  res[name]={shortsNet:money(shorts.reduce((a,t)=>a+t.net,0)),spyHedgeNet:money(spy),byBorrowFlag:g,
    byEntryPrice:by(t=>t.o,[['$5-10',0,10],['$10-20',10,20],['$20-50',20,50],['$50+',50,1e9]])}}
fs.writeFileSync(new URL('results/borrow.json',HERE),JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify(res,null,1))
