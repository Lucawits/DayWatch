// Live paper test of the frozen gapfade-40 rule (GAP-PLAN.md). Alpaca paper only.
//   node research/paper/gap-paper.mjs run              build the pool, wait for 09:31, short, place MOC covers
//   node research/paper/gap-paper.mjs reconcile [DATE] exact backtest on SIP after 16:20 ET vs the journal
//   node research/paper/gap-paper.mjs report
// Keys: DAYWATCH_DATA_KEY / DAYWATCH_DATA_SECRET in the environment; never written anywhere.
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {CostModel} from '../../quant/src/costs.mjs'
import {paper} from './short-paper.mjs'
import {rowsOf,triggers,trade,RULES} from '../daily/daily.mjs'
import {get,keep,openUtc,etDate,minuteDay} from '../daily/fetch.mjs'

export const RULE=RULES.find(r=>r.id==='gapfade-40')
const DATA='https://data.alpaca.markets',SIZE=1000,BOOK=10000,LOCATE=.02
const store=new URL('../../.automation/gap-paper/',import.meta.url)
const RESULTS=new URL('gap-results/',import.meta.url)
const money=x=>Math.round(x*100)/100
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const cost=new CostModel({borrowFeeAnnual:1})

// ---- pure pieces (tested) ---------------------------------------------------------------------------
// series: {SYM:{d,o,c,v,ao,ac}} of prior sessions only. Pool = stocks that could qualify today.
export function poolFrom(series){
  const out=[]
  for(const [k,s] of Object.entries(series)){
    const n=s.d.length;if(n<20)continue
    let dv=0;for(let i=n-20;i<n;i++)dv+=s.c[i]*s.v[i]
    if(dv/20<1e6||s.ac[n-1]>7.15)continue
    out.push({k,prev:s.ac[n-1],adv:Math.round(dv/20)})
  }
  return out.sort((a,b)=>a.k<b.k?-1:1)
}
// IEX snapshots: flag anything trading >=30% above its prior close (cheap pre-filter).
export function flagged(pool,snaps){
  return pool.map(p=>{const s=snaps[p.k];const px=Math.max(s?.dailyBar?.o??0,s?.latestTrade?.p??0);return {...p,px,ratio:px/p.prev}})
    .filter(p=>p.ratio>=1.3).sort((a,b)=>b.ratio-a.ratio)
}
// Yahoo one-minute bars [[sec,o,h,l,c,v]]: official open = open of the 09:30 bar; base = its close.
export function confirm(p,bars,openTs){
  const b=bars.find(x=>x[0]*1000===openTs&&x[1]>0&&x[4]>0);if(!b)return null
  const g=b[1]/p.prev-1
  return g>=RULE.x&&b[1]>=.5&&b[1]<=10?{k:p.k,prev:p.prev,open:b[1],base:b[4],g:+g.toFixed(4)}:null
}
export function liveNet(qty,entry,cover,te,tx){
  const fee=cost.fees('sell',qty,entry,te)+cost.fees('buy',qty,cover,tx)+cost.borrow(qty*entry,tx-te)+LOCATE*qty
  return money(qty*(entry-cover)-fee)
}
export function drawdown(today){
  const days=fs.existsSync(RESULTS)?fs.readdirSync(RESULTS).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)&&f.slice(0,10)<today).sort():[]
  let cum=0,peak=0,dd=0
  for(const f of days){cum+=JSON.parse(fs.readFileSync(new URL(f,RESULTS),'utf8')).realistic;peak=Math.max(peak,cum);dd=Math.max(dd,peak-cum)}
  return {cum:money(cum),dd:money(dd),halted:dd>=.2*BOOK}
}

// ---- data ----------------------------------------------------------------------------------------------
export async function dailySeries(syms,start,end,{getImpl=get,now=Date.now()}={}){
  // the free data plan refuses SIP data from the last 15 minutes, including any end in the future
  end=new Date(Math.min(Date.parse(end),now-20*60e3)).toISOString()
  const out={}
  for(let i=0;i<syms.length;i+=200){
    const got={}
    for(const adj of ['raw','split']){
      let token='';const acc={}
      do{const j=await getImpl(`${DATA}/v2/stocks/bars?symbols=${syms.slice(i,i+200).join(',')}&timeframe=1Day&start=${start}&end=${end}&adjustment=${adj}&feed=sip&limit=10000${token?'&page_token='+token:''}`)
        for(const [k,v] of Object.entries(j.bars??{}))(acc[k]??=[]).push(...v);token=j.next_page_token}while(token)
      got[adj]=acc
    }
    for(const [k,bars] of Object.entries(got.raw)){
      const adj=new Map((got.split[k]??[]).map(b=>[b.t,b])),s={d:[],o:[],c:[],v:[],ao:[],ac:[]}
      for(const b of bars){const a=adj.get(b.t);if(!a||!(b.o>0&&b.c>0))continue
        s.d.push(etDate(Date.parse(b.t)));s.o.push(b.o);s.c.push(b.c);s.v.push(b.v);s.ao.push(a.o);s.ac.push(a.c)}
      if(s.d.length)out[k]=s
    }
  }
  return out
}
async function listed(getImpl=get){
  const a=await getImpl('https://paper-api.alpaca.markets/v2/assets?status=active&asset_class=us_equity')
  return a.filter(x=>keep(x)&&x.tradable&&x.status==='active').map(x=>x.symbol).sort()
}
async function snapshots(syms,getImpl=get){
  const out={}
  for(let i=0;i<syms.length;i+=200){const j=await getImpl(`${DATA}/v2/stocks/snapshots?symbols=${syms.slice(i,i+200).join(',')}&feed=iex`);Object.assign(out,j.snapshots??j)}
  return out
}
async function yahoo1m(k,fetchImpl=fetch){
  const r=await fetchImpl(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(k)}?range=1d&interval=1m&includePrePost=false`,{signal:AbortSignal.timeout(10000)})
  if(!r.ok)throw Error(`Yahoo ${k} ${r.status}`)
  const a=(await r.json()).chart?.result?.[0];if(!a||a.meta?.symbol!==k)throw Error(`Yahoo ${k} bad payload`)
  const q=a.indicators.quote[0];return (a.timestamp??[]).map((t,i)=>[t,q.open[i],q.high[i],q.low[i],q.close[i],q.volume[i]])
}

function journal(date){
  fs.mkdirSync(store,{recursive:true})
  const file=new URL(date+'.ndjson',store)
  const rows=fs.existsSync(file)?fs.readFileSync(file,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)):[]
  return {rows,add:r=>{const row={at:new Date().toISOString(),...r};rows.push(row);fs.appendFileSync(file,JSON.stringify(row)+'\n');console.log(JSON.stringify(row))}}
}
async function waitFill(api,id){
  for(let i=0;i<30;i++){const r=await api.order(id);if(r.ok&&['filled','canceled','rejected','expired'].includes(r.data.status))return r.data;await sleep(2000)}
  return (await api.order(id)).data
}

// ---- live session ------------------------------------------------------------------------------------
export async function run({api=paper(),getImpl=get,yahoo=yahoo1m,now=()=>Date.now(),wait=sleep,date=etDate(now())}={}){
  const J=journal(date)
  if(J.rows.some(r=>r.type==='done'))return J.rows
  const openTs=openUtc(date)
  let poolRow=J.rows.find(r=>r.type==='pool')
  if(!poolRow){
    const syms=await listed(getImpl)
    const series=await dailySeries(syms,new Date(Date.parse(date)-45*86400e3).toISOString().slice(0,10),new Date(openTs-12*3600e3).toISOString(),{getImpl})
    for(const s of Object.values(series)){const i=s.d.findIndex(d=>d>=date);if(i>=0)for(const f of Object.keys(s))s[f]=s[f].slice(0,i)}
    poolRow={type:'pool',size:0,pool:poolFrom(series)};poolRow.size=poolRow.pool.length;J.add(poolRow)
  }
  // Paper MOC orders can fill partially and expire; buy back any leftover short from an earlier gapfade-40 entry.
  const mine=new Set(fs.readdirSync(store).filter(f=>f.endsWith('.ndjson')&&f.slice(0,10)<date)
    .flatMap(f=>fs.readFileSync(new URL(f,store),'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)).filter(r=>r.type==='entry-filled').map(r=>r.k)))
  for(const p of (await api.positions()).data??[])
    if(mine.has(p.symbol)&&+p.qty<0&&!J.rows.some(r=>r.type==='leftover-cover'&&r.k===p.symbol)){
      const o=await api.submit({symbol:p.symbol,qty:String(-p.qty),side:'buy',client_order_id:`g40x-${date}-${p.symbol}`})
      J.add({type:'leftover-cover',k:p.symbol,qty:-p.qty,ok:o.ok,status:o.status})
    }
  const dd=drawdown(date);J.add({type:'start',...dd})
  if(now()<openTs+65e3)await wait(openTs+65e3-now())
  if(now()>openTs+20*60e3){J.add({type:'done',reason:'started after 09:50; no entries'});return J.rows}
  const flags=flagged(poolRow.pool,await snapshots(poolRow.pool.map(p=>p.k),getImpl)).slice(0,15)
  J.add({type:'flagged',list:flags.map(f=>({k:f.k,ratio:+f.ratio.toFixed(3)}))})
  const sigs=[]
  for(const f of flags){
    let bars;try{bars=await yahoo(f.k)}catch(e){J.add({type:'yahoo-error',k:f.k,error:e.message});continue}
    const s=confirm(f,bars,openTs);if(s)sigs.push(s)
  }
  sigs.sort((a,b)=>b.g-a.g||(a.k<b.k?-1:1))
  const held=new Set(((await api.positions()).data??[]).map(p=>p.symbol))
  for(const s of sigs.slice(0,5)){
    const a=await api.asset(s.k)
    const row={type:'signal',...s,shortable:!!a.data?.shortable,easyToBorrow:!!a.data?.easy_to_borrow}
    if(dd.halted)row.skipped='drawdown-halt';else if(held.has(s.k))row.skipped='already-held';else if(!row.shortable)row.skipped='not-shortable'
    J.add(row);if(row.skipped)continue
    const qty=Math.floor(SIZE/s.base);if(qty<1)continue
    const o=await api.submit({symbol:s.k,qty:String(qty),side:'sell',client_order_id:`g40-${date}-${s.k}`})
    if(!o.ok){J.add({type:'entry-rejected',k:s.k,status:o.status,detail:o.data?.message??o.data});continue}
    const f=await waitFill(api,o.data.id)
    if(f.status!=='filled'){J.add({type:'entry-unfilled',k:s.k,status:f.status});continue}
    J.add({type:'entry-filled',k:s.k,qty:+f.filled_qty,price:+f.filled_avg_price,filledAt:f.filled_at})
    const c=await api.submit({symbol:s.k,qty:f.filled_qty,side:'buy',time_in_force:'cls',client_order_id:`g40c-${date}-${s.k}`})
    J.add(c.ok?{type:'cover-placed',k:s.k,id:c.data.id}:{type:'cover-error',k:s.k,status:c.status,detail:c.data?.message??c.data})
  }
  J.add({type:'done',signals:sigs.length})
  return J.rows
}

// ---- reconcile after the close -----------------------------------------------------------------------
export async function reconcile(date,{api=paper(),getImpl=get}={}){
  const J=journal(date),poolRow=J.rows.find(r=>r.type==='pool')
  if(!poolRow)throw Error('no journal for '+date)
  const syms=poolRow.pool.map(p=>p.k),openTs=openUtc(date)
  const series=await dailySeries(syms,new Date(Date.parse(date)-45*86400e3).toISOString().slice(0,10),new Date(openTs+12*3600e3).toISOString(),{getImpl})
  const rows=Object.entries(series).flatMap(([k,s])=>rowsOf(k,s).filter(r=>r[0]===date).map(r=>r.slice(1)))
  const model=triggers(RULE,rows,date),minute=model.length?await minuteDay(date,model.map(r=>r[0])):{}
  const modelTrades=model.map(r=>({k:r[0],open:r[1],g:+r[2].toFixed(4),close:r[5],trade:trade(RULE,minute[r[0]],r[5],date,{open:r[1]})}))
  const signals=J.rows.filter(r=>r.type==='signal'),live=[]
  for(const e of J.rows.filter(r=>r.type==='entry-filled')){
    const c=await api.orderByClientId(`g40c-${date}-${e.k}`)
    const coverQty=c.ok?+c.data.filled_qty:0,cover=coverQty>0?+c.data.filled_avg_price:null
    const m=modelTrades.find(t=>t.k===e.k),base=minute[e.k]?.find(b=>b[0]>=0&&b[0]<=5)?.[4]
    live.push({k:e.k,qty:e.qty,coverQty,partial:coverQty<e.qty,entry:e.price,cover,realistic:cover==null?null:liveNet(coverQty,e.price,cover,Date.parse(e.filledAt),openTs+390*60e3),
      baseAdversePct:base?+((base-e.price)/base*100).toFixed(3):null,
      coverVsClosePct:m&&cover!=null?+((cover-m.close)/m.close*100).toFixed(3):null})
  }
  const out={date,model:modelTrades.map(t=>({k:t.k,g:t.g,net:t.trade?.net??null})),
    detected:modelTrades.filter(t=>signals.some(s=>s.k===t.k)).length,
    shortable:modelTrades.filter(t=>signals.find(s=>s.k===t.k)?.shortable).length,
    extraLive:signals.filter(s=>!modelTrades.some(t=>t.k===s.k)).map(s=>s.k),
    live,realistic:money(live.reduce((s,t)=>s+(t.realistic??0),0)),modelNet:money(modelTrades.reduce((s,t)=>s+(t.trade?.net??0),0))}
  fs.mkdirSync(RESULTS,{recursive:true});fs.writeFileSync(new URL(date+'.json',RESULTS),JSON.stringify(out,null,1)+'\n')
  return out
}

export function report(){
  const days=fs.existsSync(RESULTS)?fs.readdirSync(RESULTS).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().map(f=>JSON.parse(fs.readFileSync(new URL(f,RESULTS),'utf8'))):[]
  const med=a=>{const v=a.filter(x=>x!=null&&Number.isFinite(x)).sort((x,y)=>x-y);return v.length?v[v.length>>1]:null}
  const model=days.reduce((s,d)=>s+d.model.length,0),live=days.flatMap(d=>d.live)
  let cum=0,peak=0,dd=0;for(const d of days){cum+=d.realistic;peak=Math.max(peak,cum);dd=Math.max(dd,peak-cum)}
  const m={sessions:days.length,modelSignals:model,detected:days.reduce((s,d)=>s+d.detected,0),shortable:days.reduce((s,d)=>s+d.shortable,0),
    liveTrades:live.length,medianBaseAdversePct:med(live.map(t=>t.baseAdversePct)),medianCoverVsClosePct:med(live.map(t=>t.coverVsClosePct)),
    realistic:money(cum),modelNet:money(days.reduce((s,d)=>s+d.modelNet,0)),maxDrawdown:money(dd)}
  const go={detected:model>=10&&m.detected>=.8*model,shortable:model>0&&m.shortable>=.5*model,
    entry:m.medianBaseAdversePct!=null&&m.medianBaseAdversePct<=.75,cover:m.medianCoverVsClosePct!=null&&Math.abs(m.medianCoverVsClosePct)<=.5,noHalt:dd<.2*BOOK}
  return {...m,decision:m.sessions<20?'IN PROGRESS':Object.values(go).every(Boolean)?'GO (paper only)':'NO-GO',criteria:go}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [cmd,arg]=process.argv.slice(2)
  const go=async()=>{
    if(cmd==='run')await run()
    else if(cmd==='reconcile')console.log(JSON.stringify(await reconcile(arg??etDate()),null,1))
    else if(cmd==='report')console.log(JSON.stringify(report(),null,1))
    else console.log('Use: run | reconcile [DATE] | report')
  }
  go().catch(e=>{console.error(e);process.exit(1)})
}
