// Live paper run of the momentum rules (PLAN.md). Alpaca paper only: every order goes through paper(), which
// refuses any host but paper-api.alpaca.markets. No real-money endpoint exists in this file.
//   node research/momentum/momentum-paper.mjs check            read-only: paper account, clock, data feeds
//   node research/momentum/momentum-paper.mjs run              09:25–11:31 ET: scan, enter, manage, flatten
//   node research/momentum/momentum-paper.mjs reconcile [DATE] after 16:20 ET: SIP replay of the day vs the journal
//   node research/momentum/momentum-paper.mjs report
// Keys: DAYWATCH_DATA_KEY / DAYWATCH_DATA_SECRET in the environment; never written anywhere.
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {paper} from '../paper/short-paper.mjs'
import {dailySeries} from '../paper/gap-paper.mjs'
import {get,keep,openUtc,etDate} from '../daily/fetch.mjs'
import {P,arm,shares,Day} from './rules.mjs'
import {CASES,EQUITY,session,toBars as rowsToBars} from './replay.mjs'

const DATA='https://data.alpaca.markets',WATCH=20,HALT=.10*EQUITY
const store=new URL('../../.automation/momentum-paper/',import.meta.url)
const RESULTS=new URL('results/live/',import.meta.url)
const money=x=>Math.round(x*100)/100,r2=x=>Math.round(x*100)/100
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const cost=CASES.base.cost

// ---- pure pieces (tested) ---------------------------------------------------------------------------
// series: {SYM:{d,o,c,v,ao,ac}} of prior sessions only. Prior close and the 20-day average volume in today's
// shares (split factor F = c/ac), as in the replay. Kept: prior close low enough to be up 10% and still ≤ $20.
export function poolFrom(series){
  const out=[]
  for(const [k,s] of Object.entries(series)){
    const n=s.d.length;if(n<20)continue
    const F=i=>s.c[i]/s.ac[i],prev=s.c[n-1]
    let v=0;for(let i=n-20;i<n;i++)v+=s.v[i]*F(i)
    const av=v/20/F(n-1)
    if(prev>0&&prev<=P.maxPx/(1+P.minUp)&&av>0)out.push({k,prev,av:Math.round(av)})
  }
  return out.sort((a,b)=>a.k<b.k?-1:1)
}
// IEX snapshots → watch list: anything trading ≥ 8% above its prior close within a cent band of $2–$20. Loose on
// purpose (IEX prices lag); the exact scanner runs on consolidated one-minute bars.
export function watchList(pool,snaps,n=WATCH){
  return pool.map(p=>{const s=snaps[p.k];const px=s?.latestTrade?.p??s?.minuteBar?.c??0;return {...p,px,ratio:px/p.prev}})
    .filter(p=>p.ratio>=1.08&&p.px>=P.minPx*.95&&p.px<=P.maxPx*1.05).sort((a,b)=>b.ratio-a.ratio||(a.k<b.k?-1:1)).slice(0,n)
}
// Yahoo one-minute rows [[sec,o,h,l,c,v]] → bars[i] (i = minutes since 09:30), completed bars 0..m only.
export function barsFrom(rows,openTs,m){
  return rowsToBars(rows.filter(r=>[r[1],r[2],r[3],r[4]].every(x=>Number.isFinite(x)&&x>0)&&Number.isFinite(r[5]))
    .map(r=>[(r[0]*1000-openTs)/60e3,r[1],r[2],r[3],r[4],r[5]]).filter(r=>Number.isInteger(r[0])&&r[0]<=m))
}
// The best armed setup at the close of bar m (biggest gainer first), or null.
export function pick(watch,barsOf,newsOf,m,day){
  const armed=[]
  for(const w of watch){if(!day.canTrade(w.k))continue
    const bars=barsOf(w.k);if(!bars?.[m])continue   // the newest bar not published yet: wait a minute
    const ord=arm(bars,m,{prevClose:w.prev,avgVol:w.av,news:newsOf(w.k)});if(ord)armed.push({k:w.k,ord})}
  return armed.sort((a,b)=>b.ord.up-a.ord.up||(a.k<b.k?-1:1))[0]??null
}
export const entryOrder=(date,k,m,ord,qty)=>({symbol:k,qty:String(qty),side:'buy',type:'stop_limit',time_in_force:'day',
  stop_price:ord.trigger.toFixed(2),limit_price:ord.limit.toFixed(2),client_order_id:`mom-${date}-${k}-${m}`})
// Stop already passed when the order arrived: a marketable limit at the same cap, as the replay fills at the open.
export const entryLimit=(date,k,m,ord,qty)=>({symbol:k,qty:String(qty),side:'buy',type:'limit',time_in_force:'day',
  limit_price:ord.limit.toFixed(2),client_order_id:`moml-${date}-${k}-${m}`})
export const exitOco=(date,k,qty,ord)=>({symbol:k,qty:String(qty),side:'sell',type:'limit',time_in_force:'day',order_class:'oco',
  take_profit:{limit_price:ord.target.toFixed(2)},stop_loss:{stop_price:ord.stop.toFixed(2)},client_order_id:`momx-${date}-${k}`})
export function tradeNet(qty,fill,exits,te,tx){
  const sold=exits.reduce((s,e)=>s+e.qty,0),proceeds=exits.reduce((s,e)=>s+e.qty*e.price,0)
  const fee=cost.fees('buy',qty,fill,te)+exits.reduce((s,e)=>s+cost.fees('sell',e.qty,e.price,tx),0)
  return money(proceeds-sold*fill-fee)
}
export function liveResult(today){
  const days=fs.existsSync(RESULTS)?fs.readdirSync(RESULTS).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)&&f.slice(0,10)<today).sort():[]
  let cum=0,peak=0,dd=0
  for(const f of days){cum+=JSON.parse(fs.readFileSync(new URL(f,RESULTS),'utf8')).liveNet;peak=Math.max(peak,cum);dd=Math.max(dd,peak-cum)}
  return {cum:money(cum),dd:money(dd),halted:dd>=HALT}
}

// ---- data ----------------------------------------------------------------------------------------------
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
  const r=await fetchImpl(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(k)}?range=1d&interval=1m&includePrePost=false`,{signal:AbortSignal.timeout(8000)})
  if(!r.ok)throw Error(`Yahoo ${k} ${r.status}`)
  const a=(await r.json()).chart?.result?.[0];if(!a||a.meta?.symbol!==k)throw Error(`Yahoo ${k} bad payload`)
  const q=a.indicators.quote[0];return (a.timestamp??[]).map((t,i)=>[t,q.open[i],q.high[i],q.low[i],q.close[i],q.volume[i]])
}
async function newsTimes(syms,from,to,getImpl=get){
  const out={};let token=''
  do{const j=await getImpl(`${DATA}/v1beta1/news?symbols=${syms.join(',')}&start=${new Date(from).toISOString()}&end=${new Date(to).toISOString()}&limit=50&sort=asc`+(token?'&page_token='+token:''))
    for(const it of j.news??[])for(const k of it.symbols??[])if(syms.includes(k))(out[k]??=[]).push(Date.parse(it.created_at))
    token=j.next_page_token}while(token)
  return out
}

function journal(date){
  fs.mkdirSync(store,{recursive:true})
  const file=new URL(date+'.ndjson',store)
  const rows=fs.existsSync(file)?fs.readFileSync(file,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)):[]
  return {rows,add:r=>{const row={at:new Date().toISOString(),...r};rows.push(row);fs.appendFileSync(file,JSON.stringify(row)+'\n');console.log(JSON.stringify(row))}}
}

// ---- live session ------------------------------------------------------------------------------------
export async function run({api=paper(),getImpl=get,yahoo=yahoo1m,now=()=>Date.now(),wait=sleep,date=etDate(now())}={}){
  const J=journal(date)
  if(J.rows.some(r=>r.type==='done'))return J.rows
  const openTs=openUtc(date),barEnd=m=>openTs+(m+1)*60e3,flatAt=openTs+P.exitBar*60e3
  if(now()>openTs+P.lastScan*60e3){J.add({type:'done',reason:'started after 11:00 ET; no entries'});return J.rows}
  let poolRow=J.rows.find(r=>r.type==='pool')
  if(!poolRow){
    const syms=await listed(getImpl)
    const series=await dailySeries(syms,new Date(Date.parse(date)-45*86400e3).toISOString().slice(0,10),new Date(openTs-12*3600e3).toISOString(),{getImpl})
    for(const s of Object.values(series)){const i=s.d.findIndex(d=>d>=date);if(i>=0)for(const f of Object.keys(s))s[f]=s[f].slice(0,i)}
    poolRow={type:'pool',size:0,pool:poolFrom(series)};poolRow.size=poolRow.pool.length;J.add(poolRow)
  }
  // Anything left from an earlier session of this runner is sold first.
  const mine=new Set(fs.readdirSync(store).filter(f=>f.endsWith('.ndjson')&&f.slice(0,10)<date)
    .flatMap(f=>fs.readFileSync(new URL(f,store),'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)).filter(r=>r.type==='entry-filled').map(r=>r.k)))
  for(const p of (await api.positions()).data??[])
    if(mine.has(p.symbol)&&+p.qty>0&&!J.rows.some(r=>r.type==='leftover-sell'&&r.k===p.symbol)){
      const o=await api.submit({symbol:p.symbol,qty:String(p.qty),side:'sell',client_order_id:`momlo-${date}-${p.symbol}`})
      J.add({type:'leftover-sell',k:p.symbol,qty:+p.qty,ok:o.ok,status:o.status})
    }
  const lr=liveResult(date);J.add({type:'start',...lr})
  const day=new Day(EQUITY),pool=poolRow.pool,news=new Map()
  let watch=[],pending=null,pos=null,lastBar=-1,refreshing=null
  const FINAL=['filled','canceled','expired','rejected']

  const refreshWatch=async()=>{try{watch=watchList(pool,await snapshots(pool.map(p=>p.k),getImpl))}catch(e){J.add({type:'snapshot-error',error:e.message})}}
  const settle=async id=>{let o;for(let i=0;i<20;i++){o=(await api.order(id)).data;if(FINAL.includes(o?.status))break;await wait(300)}return o}
  const newsOf=async ks=>{
    const t=now(),need=ks.filter(k=>!(news.get(k)?.ok)&&!(news.get(k)?.at>t-5*60e3))
    for(let i=0;i<need.length;i+=50){const b=need.slice(i,i+50)
      try{const got=await newsTimes(b,t-P.newsHours*3600e3,t,getImpl);for(const k of b)news.set(k,{ok:!!got[k]?.length,at:t})}
      catch(e){J.add({type:'news-error',error:e.message})}}
    return k=>!!news.get(k)?.ok
  }
  const barsOf=async(ks,m)=>{
    const out=new Map()
    await Promise.all(ks.map(async k=>{try{out.set(k,barsFrom(await yahoo(k),openTs,m))}catch(e){J.add({type:'yahoo-error',k,error:e.message})}}))
    return out
  }
  const onFill=async(k,ord,qty,price,filledAt)=>{
    J.add({type:'entry-filled',k,qty,price,filledAt,trigger:ord.trigger,stop:ord.stop,target:ord.target})
    const o=await api.submit(exitOco(date,k,qty,ord))
    if(!o.ok){J.add({type:'oco-error',k,status:o.status,detail:o.data?.message??o.data})
      const x=await api.submit({symbol:k,qty:String(qty),side:'sell',client_order_id:`momf-${date}-${k}`})   // unprotected: get out
      J.add({type:'unprotected-exit',k,ok:x.ok,status:x.status});pos={k,ord,qty,fill:price,te:Date.parse(filledAt),be:false,flatId:x.data?.id};return}
    const legs=o.data.legs??(await api.order(o.data.id+'?nested=true')).data?.legs??[]
    pos={k,ord,qty,fill:price,te:Date.parse(filledAt),be:false,tp:o.data.id,sl:legs.find(l=>l.stop_price!=null)?.id??null}
    J.add({type:'oco-placed',k,tp:pos.tp,sl:pos.sl})
  }
  const exitsOf=(...os)=>os.filter(x=>x&&+x.filled_qty>0).map(x=>({qty:+x.filled_qty,price:+x.filled_avg_price,at:x.filled_at}))
  const exitOrders=async()=>[(await api.order(pos.tp)).data,pos.sl?(await api.order(pos.sl)).data:null]
  const closePos=(exits,how)=>{
    const net=tradeNet(pos.qty,pos.fill,exits,pos.te,Date.parse(exits.at(-1)?.at??new Date(now()).toISOString()))
    day.record(pos.k,net);J.add({type:'exit',k:pos.k,how,exits,net,dayPnl:money(day.pnl)});pos=null
  }
  const poll=async()=>{
    if(pending){
      const o=(await api.order(pending.id)).data
      if(FINAL.includes(o?.status)){const p=pending;pending=null
        if(+o.filled_qty>0)await onFill(p.k,p.ord,+o.filled_qty,+o.filled_avg_price,o.filled_at)}
    }
    if(pos?.tp){
      const [tp,sl]=await exitOrders(),ex=exitsOf(tp,sl),sold=ex.reduce((s,e)=>s+e.qty,0)
      if(sold>=pos.qty)closePos(ex,+sl?.filled_qty>0?(pos.be?'breakeven':'stop'):'target')
    }else if(pos?.flatId){
      const o=(await api.order(pos.flatId)).data;if(o?.status==='filled')closePos(exitsOf(o),'unprotected')
    }
  }
  const onBar=async m=>{
    if(pending){   // an entry order lives for one bar only; a fill during the cancel is kept
      const c=await api.cancel(pending.id);J.add({type:'entry-expired',k:pending.k,m:pending.m,cancel:c.status})
      await settle(pending.id);await poll();pending=null
    }
    if(pos){
      if(!pos.be&&pos.sl){const b=(await barsOf([pos.k],m)).get(pos.k)?.[m]
        if(b&&b.h>=pos.ord.trigger+pos.ord.risk){
          const r=await api.replace(pos.sl,{stop_price:r2(Math.max(pos.ord.stop,Math.ceil(pos.fill*100)/100)).toFixed(2)})
          if(r.ok&&r.data?.id)pos.sl=r.data.id   // a replaced order gets a new id
          pos.be=true;J.add({type:'breakeven',k:pos.k,m,ok:r.ok,status:r.status})}}
      return
    }
    if(m>P.lastScan||lr.halted||!watch.length)return
    const ks=watch.map(w=>w.k),bars=await barsOf(ks,m),has=await newsOf(ks)
    const best=pick(watch,k=>bars.get(k),has,m,day);if(!best)return
    const qty=shares(EQUITY,best.ord,best.ord.limit);if(qty<1)return
    J.add({type:'armed',k:best.k,m,...best.ord,qty})
    let o=await api.submit(entryOrder(date,best.k,m,best.ord,qty))
    if(!o.ok&&/stop.?price/i.test(JSON.stringify(o.data??''))){J.add({type:'stop-passed',k:best.k,detail:o.data?.message});o=await api.submit(entryLimit(date,best.k,m,best.ord,qty))}
    if(!o.ok){J.add({type:'entry-rejected',k:best.k,status:o.status,detail:o.data?.message??o.data});return}
    pending={id:o.data.id,k:best.k,m,ord:best.ord}
  }
  const flatten=async()=>{
    if(pending){await api.cancel(pending.id);await settle(pending.id);await poll();pending=null}
    if(!pos)return
    if(pos.tp){await api.cancel(pos.tp);if(pos.sl)await api.cancel(pos.sl);await settle(pos.tp);if(pos.sl)await settle(pos.sl)
      const ex=exitsOf(...await exitOrders()),held=+((await api.positions()).data??[]).find(p=>p.symbol===pos.k)?.qty||0
      const left=Math.min(held,pos.qty-ex.reduce((s,e)=>s+e.qty,0))
      if(left<=0){closePos(ex,'exit-before-close');return}
      const x=await api.submit({symbol:pos.k,qty:String(left),side:'sell',client_order_id:`momt-${date}-${pos.k}`})
      if(!x.ok){J.add({type:'time-exit-error',k:pos.k,status:x.status,detail:x.data?.message??x.data});return}
      for(let i=0;i<30;i++){const f=(await api.order(x.data.id)).data;if(f?.status==='filled'){closePos([...ex,...exitsOf(f)],'time');return};await wait(2000)}
      J.add({type:'time-exit-unfilled',k:pos.k,id:x.data.id})
    }
  }

  await refreshWatch()
  while(now()<flatAt){
    const m=Math.floor((now()-openTs)/60e3)-1
    if(m>=0&&m!==lastBar&&now()>=barEnd(m)+2000){lastBar=m
      try{await onBar(m)}catch(e){J.add({type:'bar-error',m,error:e.message})}
      if(m<P.lastScan)refreshing??=refreshWatch().finally(()=>{refreshing=null})}   // snapshots load while fills are polled
    try{await poll()}catch(e){J.add({type:'poll-error',error:e.message})}
    if(!pos&&!pending&&(m>P.lastScan||!day.canTrade('')))break
    await wait(2000)
  }
  await refreshing
  await flatten()
  J.add({type:'done',trades:day.trades,pnl:money(day.pnl)})
  return J.rows
}

// ---- reconcile after the close: the replay's exact rules on SIP data for the same pool -------------
async function sipPages(url,getImpl){const out={};let token=''
  do{const j=await getImpl(url+(token?'&page_token='+token:''));for(const [k,v] of Object.entries(j.bars??{}))(out[k]??=[]).push(...v);token=j.next_page_token}while(token)
  return out}
export async function modelDay(date,pool,{getImpl=get}={}){
  const o=openUtc(date),iso=t=>new Date(t).toISOString(),cands=[]
  for(let i=0;i<pool.length;i+=200){const b=pool.slice(i,i+200)
    const got=await sipPages(`${DATA}/v2/stocks/bars?symbols=${b.map(p=>p.k).join(',')}&timeframe=1Day&start=${date}&end=${iso(o+12*3600e3)}&adjustment=raw&feed=sip&limit=10000`,getImpl)
    for(const p of b){const d=got[p.k]?.[0];if(d&&d.h>=1.1*p.prev&&d.l<=P.maxPx&&d.h>=P.minPx&&d.v>=1.154*p.av)cands.push(p)}}
  const out=[]
  for(let i=0;i<cands.length;i+=100){const b=cands.slice(i,i+100)
    const got=await sipPages(`${DATA}/v2/stocks/bars?symbols=${b.map(p=>p.k).join(',')}&timeframe=1Min&start=${iso(o)}&end=${iso(o+122*60e3)}&adjustment=raw&feed=sip&limit=10000`,getImpl)
    const nw=await newsTimes(b.map(p=>p.k),o-P.newsHours*3600e3,o+90*60e3,getImpl)
    for(const p of b)if(got[p.k])out.push({k:p.k,pc:p.prev,av:p.av,news:nw[p.k],bars:rowsToBars(got[p.k].map(x=>[(Date.parse(x.t)-o)/60e3,x.o,x.h,x.l,x.c,x.v]))})}
  return {candidates:out.length,trades:session(date,out,{...CASES.base})}
}
export async function reconcile(date,{getImpl=get}={}){
  const J=journal(date),poolRow=J.rows.find(r=>r.type==='pool')
  if(!poolRow)throw Error('no journal for '+date)
  const model=await modelDay(date,poolRow.pool,{getImpl})
  const fills=J.rows.filter(r=>r.type==='entry-filled'),exits=J.rows.filter(r=>r.type==='exit')
  const live=fills.map(f=>{const x=exits.find(e=>e.k===f.k),m=model.trades.find(t=>t.k===f.k)
    return {k:f.k,qty:f.qty,entry:f.price,trigger:f.trigger,how:x?.how??'open',net:x?.net??null,
      entryVsTriggerPct:+((f.price/f.trigger-1)*100).toFixed(3),inModel:!!m,modelNet:m?.net??null}})
  const out={date,candidates:model.candidates,
    model:model.trades.map(t=>({k:t.k,m:t.m,qty:t.qty,fill:t.fill,exit:t.exit,how:t.how,net:t.net})),
    live,matched:model.trades.filter(t=>fills.some(f=>f.k===t.k)).length,
    armedLive:J.rows.filter(r=>r.type==='armed').length,rejected:J.rows.filter(r=>r.type==='entry-rejected').length,
    liveNet:money(live.reduce((s,t)=>s+(t.net??0),0)),modelNet:money(model.trades.reduce((s,t)=>s+t.net,0))}
  fs.mkdirSync(RESULTS,{recursive:true});fs.writeFileSync(new URL(date+'.json',RESULTS),JSON.stringify(out,null,1)+'\n')
  return out
}

export function report(){
  const days=fs.existsSync(RESULTS)?fs.readdirSync(RESULTS).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().map(f=>JSON.parse(fs.readFileSync(new URL(f,RESULTS),'utf8'))):[]
  const live=days.flatMap(d=>d.live),model=days.reduce((s,d)=>s+d.model.length,0),matched=days.reduce((s,d)=>s+d.matched,0)
  let cum=0,peak=0,dd=0;for(const d of days){cum+=d.liveNet;peak=Math.max(peak,cum);dd=Math.max(dd,peak-cum)}
  const m={sessions:days.length,liveTrades:live.length,modelTrades:model,matched,liveNet:money(cum),modelNet:money(days.reduce((s,d)=>s+d.modelNet,0)),
    winRate:live.length?+(live.filter(t=>t.net>0).length/live.length).toFixed(3):null,maxDrawdown:money(dd),
    positiveDays:days.length?+(days.filter(d=>d.liveNet>0).length/days.length).toFixed(3):null}
  const go={liveProfit:m.liveNet>0,modelProfit:m.modelNet>0,tracksModel:model>=10&&matched>=.6*model,drawdown:dd<HALT}
  return {...m,decision:m.sessions<20?'IN PROGRESS':Object.values(go).every(Boolean)?'PASS (paper only)':'FAIL',criteria:go}
}

// ---- read-only check ---------------------------------------------------------------------------------
export async function check({api=paper(),getImpl=get,yahoo=yahoo1m}={}){
  const out={}
  const a=await api.account();out.paperAccount=a.ok?'ok':`error ${a.status}`
  const c=await api.clock();out.clock=c.ok?{isOpen:c.data.is_open,nextOpen:c.data.next_open}:`error ${c.status}`
  try{const s=await snapshots(['AAPL','SPY'],getImpl);out.iexSnapshots=Object.keys(s).length===2?'ok':'missing'}catch(e){out.iexSnapshots=e.message}
  try{out.yahoo1m=(await yahoo('SPY')).length>0?'ok':'empty'}catch(e){out.yahoo1m=e.message}
  try{const n=await newsTimes(['AAPL'],Date.now()-3*86400e3,Date.now(),getImpl);out.news=n.AAPL?.length?'ok':'no items'}catch(e){out.news=e.message}
  return out
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [cmd,arg]=process.argv.slice(2)
  const go=async()=>{
    if(cmd==='check')console.log(JSON.stringify(await check(),null,1))
    else if(cmd==='run')await run()
    else if(cmd==='reconcile')console.log(JSON.stringify(await reconcile(arg??etDate()),null,1))
    else if(cmd==='report')console.log(JSON.stringify(report(),null,1))
    else console.log('Use: check | run | reconcile [DATE] | report')
  }
  go().catch(e=>{console.error(e);process.exit(1)})
}
