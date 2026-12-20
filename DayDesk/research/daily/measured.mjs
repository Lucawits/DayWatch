// Walk-forward with measured costs (WALKFORWARD.md addendum). Selections and trades unchanged.
import fs from 'node:fs'
import {CostModel} from '../../quant/src/costs.mjs'
import {PERIODS,RULES,BENCH,run,stats} from './daily.mjs'
import {walk} from './walkforward.mjs'
import {get,openUtc} from './fetch.mjs'

const cost=new CostModel({borrowFeeAnnual:1}),money=x=>Math.round(x*100)/100
const R=f=>new URL('results/'+f,import.meta.url)
// undo round 3's assumed slippage to recover the 09:30-bar close and the official close
export const baseOf=entry=>entry/(1-.0075)>=.005/.0075?entry/(1-.0075):entry+.005
export const closeOf=exit=>exit/1.005>=1?exit/1.005:exit-.005

export function net(t,halfSpread,locate){
  const base=baseOf(t.entry),close=closeOf(t.exit),qty=Math.floor(1000/base)
  const entry=base*(1-halfSpread-.001),o=openUtc(t.d),te=o+(t.k?60e3:0),tx=o+390*60e3
  const fees=cost.fees('sell',qty,entry,te)+cost.fees('buy',qty,close,tx)+cost.borrow(qty*entry,tx-te)+qty*locate
  return money(qty*(entry-close)-fees)
}

async function spreadOf(d,k){
  const s=new Date(openUtc(d)+60e3).toISOString()
  const j=await get(`https://data.alpaca.markets/v2/stocks/quotes?symbols=${k}&start=${s}&limit=50&feed=sip`)
  const q=(j.quotes?.[k]??[]).filter(q=>q.ap>0&&q.bp>0&&q.ap>=q.bp).map(q=>(q.ap-q.bp)/((q.ap+q.bp)/2)).sort((a,b)=>a-b)
  return q.length?q[q.length>>1]:null
}

if(process.argv[1]?.endsWith('measured.mjs')){
  PERIODS.all=['2016-01-04','2026-12-18']
  const rules=[...RULES,...BENCH],w=walk(run(rules,'all'),run(rules,'all',{stress:2}),[2017,2018,2019,2020,2021,2022,2023,2024,2025,2026])
  const trades=w.flatMap(x=>x.base.map(t=>({...t,rule:x.rule})))
  const cache=new Map(JSON.parse(fs.readFileSync(R('spreads.json'))).map(s=>[s.d+s.k,s.spread]))
  if(fs.existsSync(R('spreads-wf.json')))for(const s of JSON.parse(fs.readFileSync(R('spreads-wf.json'))))cache.set(s.d+s.k,s.spread)
  for(const t of trades)if(!cache.has(t.d+t.k)){cache.set(t.d+t.k,await spreadOf(t.d,t.k))
    fs.writeFileSync(R('spreads-wf.json'),JSON.stringify([...cache].map(([key,spread])=>({d:key.slice(0,10),k:key.slice(10),spread}))))}
  const missing=trades.filter(t=>cache.get(t.d+t.k)==null).length
  const out={}
  for(const locate of [.02,.05]){
    const m=trades.map(t=>{const s=cache.get(t.d+t.k);return {...t,net:s==null?t.net:net(t,s/2,locate)}})
    const st=stats(m,{boot:10000});out['locate'+locate]=st
    console.log(`locate $${locate}: n ${st.n} net ${st.net} perTrade ${st.perTrade} CI ${st.ci95} dd ${st.dd} w/o top5 ${st.withoutTop5}`,JSON.stringify(st.years))
  }
  out.missingQuotes=missing
  fs.writeFileSync(R('walkforward-measured.json'),JSON.stringify(out,null,1)+'\n')
  console.log('trades without quotes (kept at assumed costs):',missing)
}
