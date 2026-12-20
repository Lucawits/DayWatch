// Diagnostic only (after the holdout failed): quoted NBBO spread one minute after the open for each
// holdout trade of the frozen rule. It cannot turn the failed holdout into a pass.
import fs from 'node:fs'
import {get,openUtc} from './fetch.mjs'
const trades=JSON.parse(fs.readFileSync(new URL('results/holdout-trades.json',import.meta.url)))
const out=[]
for(const t of trades){
  const s=new Date(openUtc(t.d)+60e3).toISOString()
  const j=await get(`https://data.alpaca.markets/v2/stocks/quotes?symbols=${t.k}&start=${s}&limit=50&feed=sip`)
  const q=(j.quotes?.[t.k]??[]).filter(q=>q.ap>0&&q.bp>0&&q.ap>=q.bp).map(q=>(q.ap-q.bp)/((q.ap+q.bp)/2)).sort((a,b)=>a-b)
  out.push({d:t.d,k:t.k,entry:t.entry,net:t.net,quotes:q.length,spread:q.length?+q[q.length>>1].toFixed(5):null})
}
fs.writeFileSync(new URL('results/spreads.json',import.meta.url),JSON.stringify(out)+'\n')
const v=out.map(o=>o.spread).filter(x=>x!=null).sort((a,b)=>a-b),p=f=>v[Math.floor(f*(v.length-1))]
console.log('trades',out.length,'with quotes',v.length,'median spread',p(.5),'p25',p(.25),'p75',p(.75),'p90',p(.9))
