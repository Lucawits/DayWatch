// Post hoc diagnostic for round 10 (not part of the pre-registered test; selects nothing).
// The test filled every order at Yahoo's daily open. Here 2016-2026 is re-run with fills at the official
// opening-auction print (Alpaca SIP auctions, condition O), the price a market-on-open order actually gets.
import fs from 'node:fs'
import zlib from 'node:zlib'
import {ETFS,GRID,CASES,seriesOf,simulate} from './meanrev.mjs'
import {auctionPrices,summary} from '../overnight/overnight.mjs'
import {get} from '../daily/fetch.mjs'
const STORE=new URL('../../.automation/meanrev/',import.meta.url),FROM='2016-01-04',TO='2026-12-18'
const etDay=ms=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(new Date(ms))
const raw=k=>JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(k+'.json.gz',STORE))))
async function auctions(){const f=new URL('auctions.json.gz',STORE)
  if(fs.existsSync(f))return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)))
  const out={}
  for(const k of ETFS){let token='';out[k]={}
    do{const j=await get(`https://data.alpaca.markets/v2/stocks/auctions?symbols=${k}&start=${FROM}&end=${TO}&feed=sip&limit=10000${token?'&page_token='+token:''}`)
      for(const a of j.auctions?.[k]??[])out[k][a.d]=auctionPrices(a).o;token=j.next_page_token}while(token)
    console.log(k,Object.keys(out[k]).length,'auction days')}
  fs.writeFileSync(f,zlib.gzipSync(JSON.stringify(out)));return out}
const au=await auctions(),cand=GRID.find(g=>g.id==='r10-rsi70')
const S={},diff=[];let replaced=0,missing=0
for(const k of ETFS){const y=raw(k),s={...seriesOf(y),sym:k}
  // raw prints are put on Yahoo's split-adjusted scale: divide by every later split's ratio
  const splits=Object.values(y.events?.splits??{}).map(e=>({d:etDay(e.date*1000),r:e.numerator/e.denominator}))
  const scale=d=>splits.filter(x=>x.d>d).reduce((a,x)=>a/x.r,1)
  s.oAuction=s.o.map((o,i)=>{const d=s.d[i];if(d<FROM||d>TO)return o;const p=au[k][s.d[i]];if(p==null){missing++;return o}
    replaced++;const q=p*scale(d);diff.push(Math.abs(q/o-1)*1e4);return q})
  S[k]=s}
diff.sort((a,b)=>a-b)
const out={note:'post hoc; selected rule r10-rsi70; fills at official opening-auction prints instead of Yahoo opens',period:[FROM,TO],
  replaced,missing,openGapBp:{median:+diff[diff.length>>1].toFixed(2),p90:+diff[Math.floor(diff.length*.9)].toFixed(2),max:+diff.at(-1).toFixed(1)}}
for(const [name,slip] of Object.entries(CASES)){
  const run=key=>{const all=new Map();let n=0
    for(const k of ETFS){const r=simulate({...S[k],o:S[k][key]},cand,{from:FROM,to:TO,slip});n+=r.trades.length;for(const [d,v] of r.days)all.set(d,(all.get(d)??0)+v)}
    const sm=summary([...all.keys()].sort().map(d=>({d,net:all.get(d)})));return {net:sm.net,dd:sm.dd,positiveYears:Object.values(sm.years).filter(x=>x>0).length,years:sm.years,trades:n}}
  out[name]={yahooOpens:run('o'),auctionOpens:run('oAuction')}}
fs.writeFileSync(new URL('results-opens.json',import.meta.url),JSON.stringify(out,null,1)+'\n')
console.log('opens replaced',replaced,'missing',missing,'|Yahoo open - auction| bp',JSON.stringify(out.openGapBp))
for(const n of Object.keys(CASES))console.log(n.padEnd(6),'yahoo opens',Math.round(out[n].yahooOpens.net),'auction opens',Math.round(out[n].auctionOpens.net),'trades',out[n].auctionOpens.trades,'years+',out[n].auctionOpens.positiveYears,'of 11')
