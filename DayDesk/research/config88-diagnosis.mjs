// Read-only diagnosis of logistic configuration 88 from the committed snapshot. No network, no new fits.
// Usage (from DayDesk): node research/config88-diagnosis.mjs [--json]
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'

const dir=fileURLToPath(new URL('./snapshot/all-penny/',import.meta.url))
const csv=f=>{const [h,...rows]=fs.readFileSync(dir+f,'utf8').trim().split(/\r?\n/).map(l=>l.split(','));return rows.map(r=>Object.fromEntries(h.map((k,i)=>[k,r[i]])))}
const sum=a=>a.reduce((s,x)=>s+x,0)
const median=a=>{const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2}
const round=x=>Math.round(x*100)/100

// mulberry32: deterministic bootstrap
function rng(seed){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}

export function diagnose(){
  const configs=csv('logistic-configurations.csv'),ledger=csv('logistic-ledgers.csv')
  const timing=[0,1,2,3].map(i=>JSON.parse(fs.readFileSync(dir+`timing-test-${i}.json`,'utf8')).result[87])
  const groups={}
  for(const [i,g] of ['A','B','C','D'].entries()){
    const t=ledger.filter(r=>r.Study==='highlight'&&r.Group===g),net=t.map(r=>+r['Net USD'])
    const bySym={};for(const r of t)bySym[r.Symbol]=(bySym[r.Symbol]||0)+ +r['Net USD']
    const top=Object.entries(bySym).sort((a,b)=>b[1]-a[1])[0]
    const s=timing[i].stats
    groups[g]={trades:t.length,attempts:s.attempts,net:round(sum(net)),gross:s.gross,fees:s.fees,stressNet:timing[i].stress.net,
      withoutBest:s.withoutBest,winners:s.winners,medianTradeNet:round(median(net)),
      medianNotional:Math.round(median(t.map(r=>r.Quantity*r['Entry USD']))),medianPrice:round(median(t.map(r=>+r['Entry USD']))),
      exitReasons:[...new Set(t.map(r=>r['Exit reason']))],topSymbol:{symbol:top[0],net:round(top[1]),share:round(top[1]/sum(net))},
      symbols:Object.keys(bySym).length,hits:s.hits,expectedHits:round(s.expectedHits),randomNet:s.randomNet}
  }
  // How config 88 ranks among all 192 configurations (all four groups, after the fact)
  const by={};for(const r of configs)(by[r.Config]??={})[r.Group]=r
  const totals=Object.entries(by).map(([c,g])=>({c:+c,net:sum('ABCD'.split('').map(k=>+g[k]['Net USD'])),
    positive:'ABCD'.split('').filter(k=>+g[k]['Net USD']>0).length,withoutBest:sum('ABCD'.split('').map(k=>+g[k]['Without best trade USD']))}))
  totals.sort((a,b)=>b.net-a.net)
  const positiveGroups={};for(const t of totals)positiveGroups[t.positive]=(positiveGroups[t.positive]||0)+1
  const chosen='ABCD'.split('').map(k=>{const c=Object.keys(by).find(c=>by[c][k]['Validation choice']==='true');return{group:k,config:+c,net:+by[c][k]['Net USD']}})
  // Pooled day-clustered bootstrap of config 88 (ignores the selection among 192 rules, so it is optimistic)
  const days={};for(const r of ledger.filter(r=>r.Study==='highlight'))days[r.Group+r.Date]=(days[r.Group+r.Date]||0)+ +r['Net USD']
  const v=Object.values(days),R=rng(7),bs=[]
  for(let i=0;i<20000;i++){let s=0;for(let j=0;j<v.length;j++)s+=v[Math.floor(R()*v.length)];bs.push(s)}
  bs.sort((a,b)=>a-b)
  const all=ledger.filter(r=>r.Study==='highlight').map(r=>+r['Net USD']).sort((a,b)=>b-a)
  const hourly={};for(const g of 'ABCD'){const n=ledger.filter(r=>r.Study==='hourly'&&r.Group===g).map(r=>+r['Net USD']);hourly[g]={trades:n.length,net:round(sum(n))}}
  return{groups,
    selection:{configs:totals.length,rankOf88:totals.findIndex(t=>t.c===88)+1,positiveGroupCounts:positiveGroups,
      medianConfigNet:round(median(totals.map(t=>t.net))),configsWithPositiveNetWithoutBest:totals.filter(t=>t.withoutBest>0).map(t=>t.c),
      validationChosen:chosen,validationChosenTotal:round(sum(chosen.map(c=>c.net)))},
    pooled:{trades:all.length,net:round(sum(all)),topFour:all.slice(0,4),restNet:round(sum(all.slice(4))),
      dayClusters:v.length,ci95:[Math.round(bs[500]),Math.round(bs[19500])],pNonPositive:round(bs.filter(x=>x<=0).length/bs.length),
      hits:sum(timing.map(t=>t.stats.hits)),expectedHits:round(sum(timing.map(t=>t.stats.expectedHits)))},
    hourly:{...hourly,net:round(sum(Object.values(hourly).map(h=>h.net)))}}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const d=diagnose()
  if(process.argv.includes('--json')){console.log(JSON.stringify(d,null,2));process.exit(0)}
  console.table(Object.fromEntries(Object.entries(d.groups).map(([g,x])=>[g,{trades:x.trades,net:x.net,fees:x.fees,withoutBest:x.withoutBest,
    medianTrade:x.medianTradeNet,top:`${x.topSymbol.symbol} ${x.topSymbol.net}`,hits:`${x.hits}/${x.expectedHits}`}])))
  console.log(JSON.stringify({selection:d.selection,pooled:d.pooled,hourly:d.hourly},null,1))
}
