// Penny day-trading rule search, exactly as pre-registered in PLAN.md. Paper research only.
//   node research/search/search.mjs search     2025 development + validation, writes selection.json
//   node research/search/search.mjs holdout    one run of the frozen selection on 2026-01-02..2026-09-24
import fs from 'node:fs'
import crypto from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {CostModel} from '../../quant/src/costs.mjs'
import {tradingDays} from '../../quant/src/calendar.mjs'

const here=new URL('./',import.meta.url)
export const cache=new URL('../../.automation/forward/alpaca/',import.meta.url)
const costs=new CostModel()
const STEP=300000
export const DEV=['2025-01-02','2025-06-30'],VAL=['2025-07-01','2025-12-31'],HOLD=['2026-01-02','2026-09-24']
const money=x=>Math.round(x*100)/100
export const slip=p=>Math.max(.0005*p,.0025)

// ---- the 23 pre-registered rules + random benchmark --------------------------------------------
export function rules(){
  const out=[]
  for(const x of [.06,.10,.15])for(const hold of [30,60]){
    out.push({id:`reversal-${x*100}-${hold}`,hold,lastEntry:null,signal:s=>s.r30<=-x})
    out.push({id:`momentum-${x*100}-${hold}`,hold,lastEntry:null,signal:s=>s.r30>=x&&s.rvol>=3})
  }
  for(const r of [3,5,8])for(const hold of [30,60])out.push({id:`newhigh-${r}-${hold}`,hold,lastEntry:null,signal:s=>s.j>=12&&s.newHigh&&s.rvol>=r})
  for(const hold of [30,60,120])out.push({id:`vwapreclaim-${hold}`,hold,lastEntry:54,signal:s=>s.prevBelowVwap&&s.c>s.vwap&&s.dayRet<=-.05})
  out.push({id:'lateday-up',hold:'close',lastEntry:null,signal:s=>s.n===78&&s.j===65&&s.dayRet>=.10&&s.rvol>=3})
  out.push({id:'lateday-down',hold:'close',lastEntry:null,signal:s=>s.n===78&&s.j===65&&s.dayRet<=-.10&&s.rvol>=3})
  out.push({id:'random',hold:60,lastEntry:null,benchmark:true,signal:s=>hash(s.k+s.date+s.j)<.004})
  return out
}
function hash(str){let h=2166136261;for(const c of str)h=Math.imul(h^c.charCodeAt(0),16777619)>>>0;return h/4294967296}

// ---- one trade -----------------------------------------------------------------------------------
export function simulate(bars,j,hold,day,{stressMult=1}={}){
  const n=bars.length,e=j+1,entryBar=bars[e]
  if(!entryBar)return null
  const vol30=bars.slice(j-5,j+1).reduce((a,b)=>a+b.v,0)
  const buy=entryBar.o+stressMult*slip(entryBar.o)
  const qty=Math.floor(Math.min(1000/buy,.01*vol30))
  if(qty<1)return null
  let px,exitTs
  const target=hold==='close'?n:e+hold/5
  if(target>=n){const last=bars.findLast(b=>b);px=last.c;exitTs=day.close}
  else{
    let x=target;while(x<n&&!bars[x])x++
    if(x>=n){const last=bars.findLast(b=>b);px=last.c;exitTs=day.close}else{px=bars[x].o;exitTs=day.open+x*STEP}
  }
  const sell=Math.max(0,px-stressMult*slip(px))
  const entryTs=day.open+e*STEP
  const fee=costs.fees('buy',qty,buy,entryTs)+costs.fees('sell',qty,sell,exitTs)
  return {qty,buy:+buy.toFixed(4),sell:+sell.toFixed(4),entryTs,exitTs,fee:money(fee),gross:money(qty*(px-entryBar.o)),pnl:money(qty*(sell-buy)-fee)}
}

// ---- scan sessions -------------------------------------------------------------------------------
// onSignal(rule, ctx) is called for the first signal of each rule per stock per session.
export function scan(months,{from,to,universe,onSignal,onDay=()=>{}}){
  const rs=rules(),hist=new Map() // k -> Map(j -> last ten 30-minute volumes)
  for(const month of months){
    const raw=JSON.parse(fs.readFileSync(new URL(month+'.json',cache),'utf8'))
    const days=tradingDays(month+'-01',month+'-31').filter(d=>d.date.startsWith(month))
    for(const day of days){
      const n=(day.close-day.open)/STEP,trading=day.date>=from&&day.date<=to
      for(const k of universe){
        const list=raw[k];if(!list)continue
        const bars=new Array(n).fill(null)
        for(const b of list){const t=b[0]*1000;if(t>=day.open&&t<day.close){const i=(t-day.open)/STEP;if(Number.isInteger(i)&&b[5]>0)bars[i]={o:b[1],h:b[2],l:b[3],c:b[4],v:b[5]}}}
        if(!bars.some(Boolean))continue
        const h=hist.get(k)??new Map();hist.set(k,h)
        const open=bars.find(Boolean).o,fired=new Set()
        let pv=0,vv=0,prevVwap=null,prevClose=null,hi=-Infinity
        for(let j=0;j<n;j++){
          const b=bars[j]
          if(!b){continue}
          pv+=b.c*b.v;vv+=b.v
          const vwap=pv/vv
          const win=j>=5?bars.slice(j-5,j+1):null
          if(win&&win.every(Boolean)){
            const vol30=win.reduce((a,x)=>a+x.v,0),dollars=win.reduce((a,x)=>a+x.c*x.v,0)
            const past=h.get(j)??[]
            if(trading&&b.c>=1&&b.c<5&&dollars>=250000&&j+1>=3&&j+1<=n-7&&past.length>=10){
              const s={k,date:day.date,j,n,c:b.c,r30:b.c/win[0].o-1,rvol:vol30/(past.reduce((a,x)=>a+x,0)/past.length),
                newHigh:b.c>hi,vwap,prevBelowVwap:prevClose!==null&&prevVwap!==null&&prevClose<prevVwap,dayRet:b.c/open-1}
              for(const r of rs){
                if(fired.has(r.id)||(r.lastEntry!==null&&j+1>r.lastEntry)||!r.signal(s))continue
                fired.add(r.id)
                onSignal(r,{k,day,j,bars,s})
              }
            }
            past.push(vol30);h.set(j,past.slice(-10))
          }
          prevVwap=vwap;prevClose=b.c;hi=Math.max(hi,b.h)
        }
      }
      onDay(day)
    }
  }
}

// ---- statistics ----------------------------------------------------------------------------------
function rng(seed){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
export function summary(trades){
  const pnl=trades.map(t=>t.pnl),net=pnl.reduce((a,x)=>a+x,0),sorted=[...pnl].sort((a,b)=>b-a)
  const days={};for(const t of trades)days[t.date]=(days[t.date]||0)+t.pnl
  const v=Object.values(days),R=rng(7),bs=[]
  if(v.length>=5)for(let i=0;i<10000;i++){let s=0;for(let k=0;k<v.length;k++)s+=v[Math.floor(R()*v.length)];bs.push(s)}
  bs.sort((a,b)=>a-b)
  return {trades:trades.length,net:money(net),perTrade:trades.length?money(net/trades.length):null,
    win:trades.length?+(pnl.filter(x=>x>0).length/trades.length).toFixed(3):null,
    withoutTop5:money(net-sorted.slice(0,5).filter(x=>x>0).reduce((a,x)=>a+x,0)),
    fees:money(trades.reduce((a,t)=>a+t.fee,0)),stress:money(trades.reduce((a,t)=>a+t.stress,0)),
    ci95:bs.length?[money(bs[250]),money(bs[9750])]:null,days:v.length}
}
const universe=()=>JSON.parse(fs.readFileSync(new URL('../snapshot/all-penny/symbols.json',import.meta.url),'utf8')).filter(s=>s.liquid>0).map(s=>s.k)
const monthsBetween=(a,b)=>[...new Set(tradingDays(a,b).map(d=>d.date.slice(0,7)))]

export function search(){
  const trades={}
  scan(monthsBetween(DEV[0],VAL[1]),{from:DEV[0],to:VAL[1],universe:universe(),onSignal:(r,{k,day,j,bars})=>{
    const t=simulate(bars,j,r.hold,day);if(!t)return
    const st=simulate(bars,j,r.hold,day,{stressMult:3})
    ;(trades[r.id]??=[]).push({date:day.date,k,j,...t,stress:st?.pnl??0})
  },onDay:d=>{if(d.date.endsWith('-28'))console.error(d.date)}})
  const table=rules().map(r=>{
    const all=trades[r.id]??[]
    const dev=summary(all.filter(t=>t.date<=DEV[1])),val=summary(all.filter(t=>t.date>=VAL[0]))
    const qualified=!r.benchmark&&dev.trades>=100&&val.trades>=100&&dev.net>0&&val.net>0&&val.withoutTop5>0
    return {id:r.id,benchmark:!!r.benchmark,dev,val,qualified}
  })
  const q=table.filter(t=>t.qualified).sort((a,b)=>b.val.perTrade-a.val.perTrade||b.val.trades-a.val.trades)
  const chosen=q[0]?.id??null
  const out={generated:new Date().toISOString(),plan:'research/search/PLAN.md',chosen,
    frozenSha256:chosen?crypto.createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))+chosen).digest('hex'):null,table}
  fs.writeFileSync(new URL('selection.json',here),JSON.stringify(out,null,1)+'\n')
  const cols=['date','k','j','qty','buy','sell','fee','gross','pnl','stress']
  fs.mkdirSync(new URL('../search/',cache),{recursive:true});fs.writeFileSync(new URL('../search/search-trades.csv',cache),['rule,'+cols.join(','),...Object.entries(trades).flatMap(([id,ts])=>ts.map(t=>id+','+cols.map(c=>t[c]).join(',')))].join('\n')+'\n')
  return out
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  if(cmd==='search'){
    const out=search()
    console.table(Object.fromEntries(out.table.map(t=>[t.id,{devN:t.dev.trades,devNet:t.dev.net,devPer:t.dev.perTrade,valN:t.val.trades,valNet:t.val.net,valPer:t.val.perTrade,valNoTop5:t.val.withoutTop5,valStress:t.val.stress,ok:t.qualified}])))
    console.log('chosen:',out.chosen??'NONE — no rule qualifies; the search stops here')
  }else console.log('Use: search | holdout')
}
