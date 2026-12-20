// Round 4: short high-attention stocks in the opening auction, cover in the closing auction, hedge with SPY (PLAN.md).
// node research/auction/auction.mjs spy | dev | prints | test
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {CostModel} from '../../quant/src/costs.mjs'
import {stats} from '../orb/orb.mjs'
import {get,openUtc,etDate} from '../daily/fetch.mjs'
import {loadRows} from './data.mjs'

const STORE=new URL('../../.automation/auction/',import.meta.url),HERE=new URL('./',import.meta.url)
const save=(n,v)=>{fs.mkdirSync(new URL('.',new URL(n,STORE)),{recursive:true});fs.writeFileSync(new URL(n,STORE),zlib.gzipSync(JSON.stringify(v)))}
const load=n=>JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(n,STORE))))
const has=n=>fs.existsSync(new URL(n,STORE))
const iso=t=>new Date(t).toISOString(),money=x=>Math.round(x*100)/100
export const SIZE=10000,ADJ=5e-4,PERIODS={dev:['2016-01-01','2020-12-31'],val:['2021-01-01','2022-12-31'],hold:['2023-01-01','2026-12-18']}
export const GRID=[];for(const V of [2,3])for(const X of [0,.05])for(const rank of ['r1','vr'])for(const N of [5,10])for(const minPx of [5,20])
  GRID.push({id:`v${V}-x${X}-${rank}-n${N}-p${minPx}`,V,X,rank,N,minPx})
const cost=new CostModel({borrowFeeAnnual:.01})

export function dayIndex(R){const start=new Int32Array(R.days.length+1).fill(-1);for(let i=R.n-1;i>=0;i--)start[R.day[i]]=i;start[R.days.length]=R.n
  for(let d=R.days.length-1;d>=0;d--)if(start[d]<0)start[d]=start[d+1];return start}
// rows of one day that a rule shorts (known before the open), highest attention first
export function picks(R,s,e,rule){const out=[]
  for(let i=s;i<e;i++)if(R.vr[i]>=rule.V&&R.r1[i]>=rule.X&&R.px[i]>=rule.minPx)out.push(i)
  return out.sort((a,b)=>R[rule.rank][b]-R[rule.rank][a]||R.sym[a]-R.sym[b]).slice(0,rule.N)}

// one short, open auction to close auction. o: entry price actually used; c: official close
export function short(date,o,c,{stress=0}={}){
  const te=openUtc(date),tx=te+390*60e3,eo=o*(1-stress*5e-4),ec=c*(1+stress*5e-4),qty=Math.floor(SIZE/eo);if(qty<1)return null
  const fees=cost.fees('sell',qty,eo,te)+cost.fees('buy',qty,ec,tx)+cost.borrow(qty*eo,tx-te)
  return {qty,o:eo,c:ec,notional:qty*eo,net:money(qty*(eo-ec)-fees)}
}
export function hedge(date,notional,so,sc,{stress=0}={}){
  const te=openUtc(date),tx=te+390*60e3,eo=so*(1+stress*1e-4),ec=sc*(1-stress*1e-4),qty=Math.floor(notional/eo);if(qty<1)return null
  return {qty,net:money(qty*(ec-eo)-cost.fees('buy',qty,eo,te)-cost.fees('sell',qty,ec,tx))}
}
// opens(i) -> entry price for row i (dev: daily open less ADJ; val/hold: measured auction print)
export function simulate(R,start,rule,[from,to],spy,opens,{stress=0,pick=d=>picks(R,start[d],start[d+1],rule)}={}){
  const out=[]
  for(let d=0;d<R.days.length;d++){const date=R.days[d];if(date<from||date>to)continue
    const ids=pick(d);if(!ids.length)continue
    let H=0
    for(const i of ids){const o=opens(i);if(!(o>0))continue
      const t=short(date,o,R.c[i],{stress});if(!t)continue;H+=t.notional;out.push({d:date,k:R.syms[R.sym[i]],...t})}
    const sp=spy[date];if(H>0&&sp){const h=hedge(date,H,sp[0],sp[1],{stress});if(h)out.push({d:date,k:'SPY',...h})}}
  return out
}
export function sharpe(trades,[from,to],R){const by=new Map();for(const t of trades)by.set(t.d,(by.get(t.d)??0)+t.net)
  const v=R.days.filter(d=>d>=from&&d<=to).map(d=>by.get(d)??0),m=v.reduce((a,b)=>a+b,0)/v.length
  const sd=Math.sqrt(v.reduce((a,b)=>a+(b-m)**2,0)/(v.length-1));return sd?m/sd*Math.sqrt(252):0}
export function weeks(trades){const by=new Map();for(const t of trades){const w=isoWeek(t.d);by.set(w,(by.get(w)??0)+t.net)}
  const v=[...by.values()];return {weeks:v.length,positive:+(v.filter(x=>x>0).length/v.length).toFixed(3)}}
function isoWeek(d){const t=new Date(d+'T12:00:00Z');t.setUTCDate(t.getUTCDate()+3-((t.getUTCDay()+6)%7));const y=new Date(Date.UTC(t.getUTCFullYear(),0,4))
  return t.getUTCFullYear()+'-W'+String(1+Math.round(((t-y)/864e5-3+((y.getUTCDay()+6)%7))/7)).padStart(2,'0')}
export function robust(trades){const s=trades.filter(t=>t.k!=='SPY').sort((a,b)=>b.net-a.net),cut=Math.ceil(s.length*.01)
  const top=s.slice(0,cut).reduce((a,t)=>a+t.net,0);return {top1pct:money(top),netWithoutTop1pct:money(trades.reduce((a,t)=>a+t.net,0)-top),best:s.slice(0,3).map(t=>[t.d,t.k,t.net]),worst:s.slice(-3).map(t=>[t.d,t.k,t.net])}}


async function spy(){if(has('spy.json.gz'))return
  const j=await get('https://data.alpaca.markets/v2/stocks/bars?symbols=SPY&timeframe=1Day&start=2015-11-01&end=2026-12-18&adjustment=raw&feed=sip&limit=10000'),o={}
  for(const b of j.bars.SPY)o[etDate(Date.parse(b.t))]=[b.o,b.c];save('spy.json.gz',o);console.log('SPY days',Object.keys(o).length)}

// ---- development: the grid on 2016-2020 only; daily open less ADJ stands in for the auction --------------
function dev(){
  const R=loadRows(),start=dayIndex(R),spyD=load('spy.json.gz'),P=PERIODS.dev,opens=i=>R.o[i]*(1-ADJ)
  const grid=GRID.map(rule=>{const tr=simulate(R,start,rule,P,spyD,opens),s=stats(tr)
    return {id:rule.id,trades:tr.filter(t=>t.k!=='SPY').length,net:s.net,sharpe:+sharpe(tr,P,R).toFixed(2),dd:s.dd,years:s.years}})
  const chosen=grid.filter(r=>r.trades>=500).sort((a,b)=>b.sharpe-a.sharpe||a.id.localeCompare(b.id))[0]
  fs.mkdirSync(new URL('results/',HERE),{recursive:true})
  fs.writeFileSync(new URL('results/dev.json',HERE),JSON.stringify({chosen:chosen?.id??null,grid},null,1)+'\n')
  console.table(grid.map(({years,...r})=>r));console.log('chosen',chosen?.id)
}
const chosenRule=()=>{const id=JSON.parse(fs.readFileSync(new URL('results/dev.json',HERE))).chosen;return GRID.find(r=>r.id===id)}

// ---- validation + holdout inputs: prior-day lows (Rule 201) and the opening-auction print of every pick ------
const lowKey=(k,d)=>k+'|'+d
async function lows(R,start,rule){
  if(has('lows.json.gz'))return load('lows.json.gz')
  const need=new Map()   // symbol -> set of dates whose low/close the Rule 201 check reads
  for(let d=2;d<R.days.length;d++)if(R.days[d]>=PERIODS.val[0])
    for(let i=start[d];i<start[d+1];i++)if(R.vr[i]>=rule.V&&R.r1[i]>=rule.X&&R.px[i]>=rule.minPx){
      const k=R.syms[R.sym[i]];if(!need.has(k))need.set(k,new Set());need.get(k).add(R.days[d-1]).add(R.days[d-2])}
  const list=[...need.keys()].sort(),out={}
  for(let i=0;i<list.length;i+=100){let token=''
    do{const j=await get(`https://data.alpaca.markets/v2/stocks/bars?symbols=${list.slice(i,i+100).join(',')}&timeframe=1Day&start=2020-11-01&end=2026-12-18&adjustment=raw&feed=sip&limit=10000`+(token?'&page_token='+token:''))
      for(const [k,bars] of Object.entries(j.bars??{}))for(const b of bars){const d=etDate(Date.parse(b.t));if(need.get(k)?.has(d))out[lowKey(k,d)]=[b.l,b.c]}
      token=j.next_page_token}while(token)
    console.log('lows',Math.min(i+100,list.length),'/',list.length)}
  save('lows.json.gz',out);return out
}
// Rule 201 is in force on day t when day t-1 traded 10% or more below the close of day t-2
export function ssr(lowsMap,k,days,d){const a=lowsMap[lowKey(k,days[d-1])],b=lowsMap[lowKey(k,days[d-2])];return !!(a&&b&&a[0]<=.9*b[1])}
export function auctionPrint(trades){let best=null;for(const x of trades)if((x.c??[]).some(c=>c==='O'||c==='Q')&&(!best||x.s>best.s))best=x;return best}

async function prints(){
  const R=loadRows(),start=dayIndex(R),rule=chosenRule(),L=await lows(R,start,rule)
  const name='prints.json.gz',out=has(name)?load(name):{};let n=0,req=0
  for(let d=2;d<R.days.length;d++){const date=R.days[d];if(date<PERIODS.val[0]||date>PERIODS.hold[1])continue
    const ids=picksLive(R,start,d,rule,L)
    for(const i of ids){const k=R.syms[R.sym[i]],key=date+'|'+k;if(key in out)continue
      const o=openUtc(date);let best=null
      for(const [a,b] of [[o,o+5e3],[o+5e3,o+300e3]]){let token=''
        do{const j=await get(`https://data.alpaca.markets/v2/stocks/trades?symbols=${k}&start=${iso(a)}&end=${iso(b)}&feed=sip&limit=10000`+(token?'&page_token='+token:''));req++
          const p=auctionPrint(j.trades?.[k]??[]);if(p&&(!best||p.s>best.s))best=p;token=j.next_page_token}while(token)
        if(best&&best.s>=1000)break}
      out[key]=best?[best.p,best.s,best.x,best.t]:null;n++}
    if(n>=200){save(name,out);console.log(date,Object.keys(out).length,'prints',req,'requests');n=0}}
  save(name,out);console.log('done',Object.keys(out).length)
}
// picks with names under Rule 201 removed before ranking (known before the open)
function picksLive(R,start,d,rule,L){return picks(R,start[d],start[d+1],{...rule,N:1e9}).filter(i=>!ssr(L,R.syms[R.sym[i]],R.days,d)).slice(0,rule.N)}

function test(){
  const R=loadRows(),start=dayIndex(R),rule=chosenRule(),L=load('lows.json.gz'),pr=load('prints.json.gz'),spyD=load('spy.json.gz')
  const pick=d=>picksLive(R,start,d,rule,L),key=i=>R.days[R.day[i]]+'|'+R.syms[R.sym[i]]
  const opens=i=>{const p=pr[key(i)];return p?p[0]:R.o[i]*(1-ADJ)}
  const res={rule:rule.id}
  for(const [name,P] of [['validation',PERIODS.val],['holdout',PERIODS.hold]]){
    const base=simulate(R,start,rule,P,spyD,opens,{pick}),stress=simulate(R,start,rule,P,spyD,opens,{pick,stress:1}),b=stats(base,{boot:10000}),s=stats(stress)
    res[name]={base:{...b,sharpe:+sharpe(base,P,R).toFixed(2),...weeks(base),shorts:base.filter(t=>t.k!=='SPY').length},stress:{net:s.net,dd:s.dd,years:s.years},robust:robust(base)}}
  let fallback=0;const diffs=[]
  for(let d=2;d<R.days.length;d++)if(R.days[d]>=PERIODS.val[0])for(const i of pick(d)){const p=pr[key(i)];if(p)diffs.push((p[0]/R.o[i]-1)*1e4);else fallback++}
  const h=res.holdout.base
  res.pass={validation:res.validation.base.net>0,net:h.net>0,stress:res.holdout.stress.net>0,ci:h.ci95[0]>0,
    years:Object.entries(h.years).filter(([y,v])=>v>0).length>=3,drawdown:h.dd<.25}
  res.pass.all=Object.values(res.pass).every(Boolean)
  diffs.sort((a,b)=>a-b);res.auction={fallback,measured:diffs.length,meanBp:+(diffs.reduce((a,b)=>a+b,0)/diffs.length).toFixed(2),medianBp:+diffs[diffs.length>>1].toFixed(2)}
  fs.writeFileSync(new URL('results/test.json',HERE),JSON.stringify(res,null,1)+'\n');console.log(JSON.stringify(res,null,1))
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  Promise.resolve().then(()=>({spy,dev,prints,test}[cmd]??(()=>{throw Error('usage: spy | dev | prints | test')}))()).catch(e=>{console.error(e);process.exit(1)})
}
