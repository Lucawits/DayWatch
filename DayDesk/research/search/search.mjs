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

// ---- round 2: short the spike -------------------------------------------------------------------
export function shortRules(){
  const out=[]
  for(const x of [.06,.10,.15])for(const hold of [30,60])out.push({id:`fade-${x*100}-${hold}`,x,hold,lastEntry:null,signal:s=>s.r30>=x&&s.rvol>=3})
  out.push({id:'random-short',hold:60,lastEntry:null,benchmark:true,signal:s=>hash(s.k+s.date+s.j)<.004})
  return out
}
const shortCosts=new CostModel({borrowFeeAnnual:1})
export function simulateShort(bars,j,hold,day,{stressMult=1,locate=0}={}){
  const n=bars.length,e=j+1,entryBar=bars[e]
  if(!entryBar)return null
  const vol30=bars.slice(j-5,j+1).reduce((a,b)=>a+b.v,0)
  const sellPx=entryBar.o-stressMult*slip(entryBar.o)
  const qty=Math.floor(Math.min(1000/entryBar.o,.01*vol30))
  if(qty<1||sellPx<=0)return null
  let px,exitTs
  const target=e+hold/5
  let x=target;while(x<n&&!bars[x])x++
  if(x>=n){const last=bars.findLast(b=>b);px=last.c;exitTs=day.close}else{px=bars[x].o;exitTs=day.open+x*STEP}
  const buyPx=px+stressMult*slip(px)
  const entryTs=day.open+e*STEP
  const fee=shortCosts.fees('sell',qty,sellPx,entryTs)+shortCosts.fees('buy',qty,buyPx,exitTs)+shortCosts.borrow(qty*sellPx,exitTs-entryTs)+locate*qty
  return {qty,buy:+buyPx.toFixed(4),sell:+sellPx.toFixed(4),entryTs,exitTs,fee:money(fee),gross:money(qty*(entryBar.o-px)),pnl:money(qty*(sellPx-buyPx)-fee)}
}
export function round2(){
  const trades={},rs=shortRules()
  scan(monthsBetween(DEV[0],VAL[1]),{from:DEV[0],to:VAL[1],universe:universe(),rs,onSignal:(r,{k,day,j,bars})=>{
    const t=simulateShort(bars,j,r.hold,day);if(!t)return
    ;(trades[r.id]??=[]).push({date:day.date,k,j,...t,stress:simulateShort(bars,j,r.hold,day,{stressMult:3})?.pnl??0,
      locate:simulateShort(bars,j,r.hold,day,{locate:.02})?.pnl??0,both:simulateShort(bars,j,r.hold,day,{stressMult:3,locate:.02})?.pnl??0})
  }})
  const table=rs.map(r=>{
    const all=trades[r.id]??[],y=summary(all),h1=summary(all.filter(t=>t.date<=DEV[1])),h2=summary(all.filter(t=>t.date>=VAL[0]))
    const locate=money(all.reduce((a,t)=>a+t.locate,0)),both=money(all.reduce((a,t)=>a+t.both,0))
    const qualified=!r.benchmark&&y.trades>=200&&h1.net>0&&h2.net>0&&y.withoutTop5>0&&locate>0
    return {id:r.id,benchmark:!!r.benchmark,year:y,h1:h1.net,h2:h2.net,locate,both,qualified}
  })
  const q=table.filter(t=>t.qualified).sort((a,b)=>b.year.perTrade-a.year.perTrade||b.year.trades-a.year.trades)
  const chosen=q[0]?.id??null
  const out={generated:new Date().toISOString(),plan:'research/search/PLAN.md#round-2-december-20-2026-short-the-spike',chosen,
    frozenSha256:chosen?crypto.createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))+chosen).digest('hex'):null,table}
  fs.writeFileSync(new URL('round2-selection.json',here),JSON.stringify(out,null,1)+'\n')
  return out
}

// Portfolio holdout of the frozen round-2 rule: $10,000, $1,000 per trade, at most 5 open, halt at 5% drawdown.
export function holdout(){
  const sel=JSON.parse(fs.readFileSync(new URL('round2-selection.json',here),'utf8'))
  if(!sel.chosen)throw Error('No rule was chosen; the plan forbids a holdout run')
  const sha=crypto.createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))+sel.chosen).digest('hex')
  if(sha!==sel.frozenSha256)throw Error('Code changed after the rule was frozen')
  const rule=shortRules().find(r=>r.id===sel.chosen),bench=shortRules().find(r=>r.benchmark)
  const books={main:[],stress:[],locate:[],both:[],random:[]}
  // December 2025 supplies the volume history; trading starts 2026-01-02.
  scan(monthsBetween('2025-12-01',HOLD[1]),{from:HOLD[0],to:HOLD[1],universe:universe(),rs:[rule,bench],onSignal:(r,{k,day,j,bars})=>{
    const mk=o=>{const t=simulateShort(bars,j,r.hold,day,o);return t&&{date:day.date,k,...t}}
    if(r.benchmark){const t=mk();if(t)books.random.push(t);return}
    for(const [b,o] of [['main',{}],['stress',{stressMult:3}],['locate',{locate:.02}],['both',{stressMult:3,locate:.02}]]){const t=mk(o);if(t)books[b].push(t)}
  }})
  const portfolio=trades=>{
    trades=[...trades].sort((a,b)=>a.entryTs-b.entryTs||a.k.localeCompare(b.k))
    let cash=10000,peak=cash,dd=0,halt=null;const open=[],taken=[]
    for(const t of trades){
      for(let i=open.length-1;i>=0;i--)if(open[i].exitTs<=t.entryTs){cash=money(cash+open[i].pnl);open.splice(i,1)}
      peak=Math.max(peak,cash);dd=Math.max(dd,1-cash/peak)
      if(dd>=.05){halt='Drawdown on '+t.date;break}
      if(open.length>=5)continue
      open.push(t);taken.push(t)
    }
    if(!halt)for(const o of open)cash=money(cash+o.pnl)
    return {taken,net:money(cash-10000),dd,halt}
  }
  const res=Object.fromEntries(Object.entries(books).map(([b,ts])=>[b,portfolio(ts)]))
  const m=res.main,s=summary(m.taken.map(t=>({...t,stress:0})))
  const quarters={};for(const t of m.taken){const q=t.date.slice(0,4)+'Q'+Math.ceil(+t.date.slice(5,7)/3);quarters[q]=money((quarters[q]||0)+t.pnl)}
  const criteria={trades:m.taken.length>=100,net:m.net>0,withoutTop5:s.withoutTop5>0,stress:res.stress.net>0,beatsRandom:m.net>res.random.net,
    bootstrap:!!s.ci95&&s.ci95[0]>0,noHalt:!m.halt,quarters:Object.values(quarters).filter(v=>v>0).length>=2,locateAndStress:res.both.net>0}
  const out={rule:sel.chosen,frozenSha256:sel.frozenSha256,period:HOLD,verdict:Object.values(criteria).every(Boolean)?'PASS':'FAIL',criteria,
    main:{trades:m.taken.length,net:m.net,maxDrawdown:+m.dd.toFixed(4),halt:m.halt,...s},quarters,
    stress:{net:res.stress.net,halt:res.stress.halt},locate:{net:res.locate.net,halt:res.locate.halt},both:{net:res.both.net,halt:res.both.halt},random:{net:res.random.net,halt:res.random.halt}}
  fs.writeFileSync(new URL('round2-holdout.json',here),JSON.stringify(out,null,1)+'\n')
  return out
}

// ---- scan sessions -------------------------------------------------------------------------------
// onSignal(rule, ctx) is called for the first signal of each rule per stock per session.
export function scan(months,{from,to,universe,onSignal,onDay=()=>{},rs=rules()}){
  const hist=new Map() // k -> Map(j -> last ten 30-minute volumes)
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
  }else if(cmd==='round2'){
    const out=round2()
    console.table(Object.fromEntries(out.table.map(t=>[t.id,{n:t.year.trades,net:t.year.net,per:t.year.perTrade,h1:t.h1,h2:t.h2,noTop5:t.year.withoutTop5,locate:t.locate,stressLocate:t.both,ok:t.qualified}])))
    console.log('chosen:',out.chosen??'NONE — no rule qualifies; the search stops here')
  }else if(cmd==='holdout'){
    const out=holdout()
    console.log(JSON.stringify(out,null,1))
  }else console.log('Use: search | round2 | holdout')
}
