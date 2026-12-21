// Development diagnostic (2023-2026 only, after round 6): what a stop-market order actually meets.
// A fixed random sample of the published rule's trades. For each, the first SIP print through the trigger (entry) and
// through the stop (stopped trades) is found, and the NBBO prevailing at that print is read. A market buy then pays
// the ask, a market sell the bid. Cost per side = how much worse than the trigger/stop price, in bp.
// Read-only Alpaca data; keys from the environment. node research/orb/effective.mjs
import fs from 'node:fs'
import {get,openUtc} from '../daily/fetch.mjs'
import {STORE,NO_HL} from './orb.mjs'
import {context,simulate,GRID,CASES,BASELINE,DEV} from './round6.mjs'

const N=400,SEED=20261221,iso=t=>new Date(t).toISOString()
let a=SEED;const rand=()=>(a=Math.imul(a,1103515245)+12345>>>0)/4294967296
async function firstPrint(k,d,minute,hit){const s=openUtc(d)+minute*60e3;let token=''
  do{const j=await get(`https://data.alpaca.markets/v2/stocks/trades?symbols=${k}&start=${iso(s)}&end=${iso(s+60e3)}&feed=sip&limit=10000`+(token?'&page_token='+token:''))
    for(const x of j.trades?.[k]??[])if(Date.parse(x.t)<s+60e3&&!(x.c??[]).some(c=>NO_HL.has(c))&&hit(x.p))return x
    token=j.next_page_token}while(token)
  return null}
async function nbboAt(k,t){ // last quote at or before t (t: RFC3339 with nanoseconds)
  const ms=Date.parse(t),j=await get(`https://data.alpaca.markets/v2/stocks/quotes?symbols=${k}&start=${iso(ms-10e3)}&end=${t}&feed=sip&limit=1&sort=desc`)
  const q=j.quotes?.[k]?.[0];return q&&q.bp>0&&q.ap>=q.bp?q:null}
const bp=(x,ref)=>+((x/ref)*1e4).toFixed(3)

const ctx=context(STORE),cand=GRID.find(g=>g.id===BASELINE)
const all=simulate(ctx,DEV,cand,CASES.gross,'ibkr').trades
const idx=new Set();while(idx.size<N)idx.add(Math.floor(rand()*all.length))
const out=[]
for(const i of [...idx].sort((x,y)=>x-y)){const t=all[i],sg=t.side==='long'?1:-1,r={d:t.d,k:t.k,side:t.side,price:t.trig,hbp935:t.hbp,how:t.how}
  const p=await firstPrint(t.k,t.d,t.em,x=>sg>0?x>=t.trig:x<=t.trig)
  if(p){const q=await nbboAt(t.k,p.t);if(q){const fill=sg>0?q.ap:q.bp;r.entryCost=bp(sg*(fill-t.trig),t.trig);r.entryHalfSpread=bp((q.ap-q.bp)/2,(q.ap+q.bp)/2)}}
  if(t.how!=='close'){const p2=await firstPrint(t.k,t.d,t.xm-1,x=>sg>0?x<=t.stop:x>=t.stop)
    if(p2){const q=await nbboAt(t.k,p2.t);if(q){const fill=sg>0?q.bp:q.ap;r.exitCost=bp(sg*(t.stop-fill),t.stop);r.exitHalfSpread=bp((q.ap-q.bp)/2,(q.ap+q.bp)/2)}}}
  out.push(r);if(out.length%50===0)console.log(out.length,'of',N)}
const stat=v=>{const s=v.filter(x=>x!=null).sort((x,y)=>x-y);if(!s.length)return null
  return {n:s.length,mean:+(s.reduce((a,b)=>a+b,0)/s.length).toFixed(2),p25:s[Math.floor(s.length*.25)],median:s[s.length>>1],p75:s[Math.floor(s.length*.75)]}}
const by=f=>{const m={};for(const r of out)(m[f(r)]??=[]).push(r);return Object.fromEntries(Object.entries(m).sort().map(([k,v])=>[k,{entry:stat(v.map(r=>r.entryCost)),exit:stat(v.map(r=>r.exitCost))}]))}
const res={what:'development diagnostic, not a test; published rule, gross trades 2023-2026, fixed random sample',n:N,seed:SEED,
  entryCostBp:stat(out.map(r=>r.entryCost)),exitCostBp:stat(out.map(r=>r.exitCost)),
  halfSpreadAtTriggerBp:stat(out.map(r=>r.entryHalfSpread)),halfSpread0935Bp:stat(out.map(r=>r.hbp935)),
  byPrice:by(r=>r.price<20?'a <20':r.price<50?'b 20-50':r.price<100?'c 50-100':'d 100+'),
  by0935Spread:by(r=>r.hbp935<=3?'a <=3':r.hbp935<=10?'b 3-10':r.hbp935<=25?'c 10-25':'d >25'),trades:out}
fs.writeFileSync(new URL('results-effective.json',import.meta.url),JSON.stringify(res,null,1)+'\n')
const {trades,...head}=res;console.log(JSON.stringify(head,null,1))
