// "Penny" — the friendly front of the paper trading bot. Local only, paper only.
// Reads committed research results and today's journal; starts and stops the paper runner.
// Keys live in .automation/broker.json (git-ignored, mode 600) and are never sent back to the page.
import fs from 'node:fs'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {PAPER_HOST,report} from '../research/paper/short-paper.mjs'
import {report as momentumReport} from '../research/momentum/momentum-paper.mjs'
import {report as trendReport,PREFIX as TREND_PREFIX} from '../research/trend/trend-paper.mjs'
import {ASSETS as TREND_ASSETS} from '../research/trend/trend.mjs'
import {report as swingReport,status as swingStatus,PREFIX as SWING_PREFIX} from '../research/meanrev/meanrev-paper.mjs'
import {ETFS as SWING_ETFS} from '../research/meanrev/meanrev.mjs'
// positions and orders of the slower bots, which Stop leaves alone
const KEEP_SYMBOLS=[...TREND_ASSETS,...SWING_ETFS],KEEP_PREFIXES=[TREND_PREFIX,SWING_PREFIX]
import {sessionFor} from '../quant/src/calendar.mjs'

const root=new URL('../',import.meta.url)
const at=p=>new URL(p,root)
const readJson=p=>{try{return JSON.parse(fs.readFileSync(at(p),'utf8'))}catch{return null}}
export const etDate=(t=Date.now())=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(new Date(t))
// the trend rule trades on the last session of each month; null past the verified calendar
export function nextRebalance(date){
  const ds=[]
  for(let i=0;i<62;i++){const d=new Date(Date.parse(date+'T12:00:00Z')+i*86400e3).toISOString().slice(0,10)
    let s;try{s=sessionFor(d)}catch{break};if(s)ds.push(d)}
  const end=m=>ds.filter(d=>d.slice(0,7)===m).at(-1),later=ds.find(d=>d.slice(0,7)>date.slice(0,7))
  return end(date.slice(0,7))??(later?end(later.slice(0,7)):null)??null
}

// Where a Canadian resident can actually run this. Kept factual; see bot/BROKERS.md for sources.
export const BROKERS=[
  {id:'alpaca-paper',name:'Alpaca paper',role:'Practice money',canada:'paper yes, live no',status:'used now',
   note:'Paper accounts work from Canada. Alpaca is not registered in Canada, so it does not open live accounts for Canadian residents.'},
  {id:'ibkr',name:'Interactive Brokers Canada',role:'Real money',canada:'likely, for US stocks',status:'locked',
   note:'IBKR blocks API orders for Canadian-listed products only; US-listed stocks are not covered by that notice. Confirm with IBKR Canada before any live use. Unlocks only after a strategy passes its holdout and paper test, and you approve.'},
  {id:'questrade',name:'Questrade',role:'Real money',canada:'unverified',status:'not usable',note:'Order placement through its API is reported to be limited to approved partners; not confirmed here.'},
  {id:'wealthsimple',name:'Wealthsimple',role:'Real money',canada:'no API',status:'not usable',note:'No public trading API.'}
]

export class BotService{
  // cloud: the bots a scheduled cloud session runs (bot/cloud-runs.json); Penny doesn't start those
  constructor({spawnImpl=spawn,fetchImpl=fetch,now=()=>Date.now(),sleep=ms=>new Promise(r=>setTimeout(r,ms)),cloud=()=>readJson('bot/cloud-runs.json')?.bots??[]}={}){
    Object.assign(this,{spawnImpl,fetchImpl,now,sleep,cloud});this.children=[];this.log=[]
  }
  keys(){const k=readJson('.automation/broker.json');return k?.key&&k?.secret?k:null}
  async saveKeys({key,secret}){
    if(!/^PK[A-Z0-9]{10,40}$/.test(key??''))throw Error('That does not look like an Alpaca paper key ID (it starts with PK).')
    if(!/^[A-Za-z0-9]{20,80}$/.test(secret??''))throw Error('That does not look like an Alpaca secret key.')
    const a=await this.alpaca('/v2/account',{key,secret})
    if(!a.ok)throw Error('Alpaca paper did not accept those keys ('+a.status+').')
    fs.mkdirSync(at('.automation'),{recursive:true})
    fs.writeFileSync(at('.automation/broker.json'),JSON.stringify({key,secret}),{mode:0o600})
    return {ok:true,equity:+a.data.equity}
  }
  async alpaca(path,{method='GET',key,secret}=this.keys()??{}){
    if(!key)return {ok:false,status:'no keys'}
    const url=new URL(path,'https://'+PAPER_HOST)
    if(url.hostname!==PAPER_HOST)throw Error('Refusing a non-paper host')
    try{const r=await this.fetchImpl(url,{method,headers:{'APCA-API-KEY-ID':key,'APCA-API-SECRET-KEY':secret},signal:AbortSignal.timeout(8000)})
      return {ok:r.ok,status:r.status,data:r.status===204?null:await r.json().catch(()=>null)}}
    catch(e){return {ok:false,status:e.message}}
  }
  market(){
    const now=this.now(),date=etDate(now),s=sessionFor(date)
    if(!s)return {open:false,date,phase:'closed'}
    const phase=now<s.open?'before':now<s.close?'open':'after'
    return {open:phase==='open',date,phase,opensAt:s.open,closesAt:s.close}
  }
  running(){return this.children.some(c=>c.exitCode===null)}
  start(){
    const k=this.keys();if(!k)throw Error('Add your Alpaca paper keys first.')
    const m=this.market();if(m.phase==='closed'||m.phase==='after')throw Error('The market is closed. Penny trades during regular US hours (09:30–16:00 ET).')
    if(this.running())return {ok:true,already:true}
    const minutes=Math.ceil((m.closesAt-this.now())/60e3)+5
    const env={...process.env,DAYWATCH_DATA_KEY:k.key,DAYWATCH_DATA_SECRET:k.secret}
    const keep=d=>{this.log.push(...String(d).split('\n').filter(Boolean));this.log=this.log.slice(-50)}
    // fade-15-60 watches all day; gapfade-40 acts once just after 09:31 and covers market-on-close;
    // momentum buys pullback breakouts until 11:00 and is flat by 11:30;
    // the monthly trend rule waits for its send window (8 to 2 minutes before the close) and sends market orders if any are due;
    // the swing rule sends its orders for the open before 09:27 ET
    const cloud=this.cloud()
    const early=this.now()<m.opensAt+20*60e3,morning=this.now()<m.opensAt+89*60e3,beforeCutoff=this.now()<m.closesAt-2*60e3,preOpen=this.now()<m.opensAt-3*60e3
    this.children=[['paper/short-paper.mjs','run',String(minutes)],...(early?[['paper/gap-paper.mjs','run']]:[]),...(morning?[['momentum/momentum-paper.mjs','run']]:[]),
      ...(beforeCutoff&&!cloud.includes('trend')?[['trend/trend-paper.mjs','run','--wait']]:[]),...(preOpen&&!cloud.includes('meanrev')?[['meanrev/meanrev-paper.mjs','run']]:[])].map(([f,...args])=>{
      const c=this.spawnImpl(process.execPath,[fileURLToPath(at('research/'+f)),...args],{cwd:fileURLToPath(root),env,stdio:['ignore','pipe','pipe']})
      c.stdout?.on('data',keep);c.stderr?.on('data',keep);return c
    })
    return {ok:true}
  }
  async stop({cover=true}={}){
    for(const c of this.children)if(c.exitCode===null)c.kill('SIGTERM')
    if(!cover)return {ok:true}
    // close the day trades only: the trend and swing holdings and their auction orders stay
    const k=this.keys(),ords=await this.alpaca('/v2/orders?status=open&limit=500')
    const cancel=(Array.isArray(ords.data)?ords.data:[]).filter(o=>!KEEP_PREFIXES.some(x=>String(o.client_order_id??'').startsWith(x)))
    for(const o of cancel)await this.alpaca('/v2/orders/'+o.id,{...k,method:'DELETE'})
    if(cancel.length)await this.sleep(1000)
    const pos=await this.alpaca('/v2/positions');let closed=0
    for(const p of (Array.isArray(pos.data)?pos.data:[]).filter(p=>!KEEP_SYMBOLS.includes(p.symbol))){
      let r=await this.alpaca('/v2/positions/'+encodeURIComponent(p.symbol),{...k,method:'DELETE'})
      if(!r.ok){await this.sleep(1500);r=await this.alpaca('/v2/positions/'+encodeURIComponent(p.symbol),{...k,method:'DELETE'})}
      if(r.ok)closed++}
    return {ok:pos.ok,closed}
  }
  today(){
    const read=dir=>{const f=at(`.automation/${dir}/${etDate(this.now())}.ndjson`);return fs.existsSync(f)?fs.readFileSync(f,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)):[]}
    const fade=read('paper-short'),gap=read('gap-paper'),mom=read('momentum-paper'),open=new Map()
    for(const r of fade){if(r.type==='entry-filled')open.set(r.k,{k:r.k,qty:r.qty,price:r.price,rule:'fade-15-60'});if(r.type==='cover-filled')open.delete(r.k)}
    if(this.market().phase!=='after')for(const r of gap)if(r.type==='entry-filled')open.set(r.k,{k:r.k,qty:-r.qty,price:r.price,rule:'gapfade-40'})
    for(const r of mom){if(r.type==='entry-filled')open.set('m:'+r.k,{k:r.k,qty:r.qty,price:r.price,rule:'momentum'});if(r.type==='exit')open.delete('m:'+r.k)}
    const closed=[...fade.filter(r=>r.type==='cover-filled'),...mom.filter(r=>r.type==='exit').map(r=>({k:r.k,qty:r.exits.reduce((s,e)=>s+e.qty,0),price:r.exits.at(-1)?.price,realistic:r.net}))]
    return {signals:fade.filter(r=>r.type==='signal').length+gap.filter(r=>r.type==='signal').length+mom.filter(r=>r.type==='armed').length,
      lastSweep:fade.filter(r=>r.type==='sweep').at(-1)?.j??null,open:[...open.values()],
      closed:closed.map(r=>({k:r.k,qty:r.qty,price:r.price,realistic:r.realistic})),
      gapEntries:gap.filter(r=>r.type==='entry-filled').length,
      realistic:Math.round(closed.reduce((s,r)=>s+r.realistic,0)*100)/100}
  }
  history(){
    const dir=at('research/paper/results/')
    return fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)).sort()
      .map(f=>{const d=JSON.parse(fs.readFileSync(new URL(f,dir),'utf8'));return {date:f.slice(0,10),realistic:d.realistic,trades:d.signals?.length??0}}):[]
  }
  lab(){
    const sel=readJson('research/daily/results/selection.json'),hold=readJson('research/daily/results/holdout.json')
    const rounds=[
      {name:'Config 88 (60-minute logistic)',years:'2025–2026',verdict:'failed',detail:'Lost $1,697 over 433 sessions; worse than random.'},
      {name:'Round 1: 23 long rules',years:'2025–2026',verdict:'failed',detail:'No rule beat random after fees.'},
      {name:'Round 2: fade-15-60 short',years:'2025–2026',verdict:'failed',detail:'Hit its 5% loss stop in January 2026.'}
    ]
    if(sel)rounds.push({name:'Round 3: open-to-close day trades',years:'2016–2026',
      verdict:hold?(hold.checks.all?'passed':'failed'):sel.chosen?'testing':'failed',
      detail:hold?`${hold.rule}: ${hold.base.net>=0?'+':'−'}$${Math.abs(hold.base.net).toLocaleString('en-US')} over ${hold.base.n} trades in 2023–2026 at base costs, ${hold.stress.net>=0?'+':'−'}$${Math.abs(hold.stress.net).toLocaleString('en-US')} with doubled slippage; worst drawdown ${Math.round(hold.base.dd*100)}%.`:sel.chosen?`${sel.chosen} chosen; holdout pending.`:'No rule qualified on 2016–2022.'})
    const mr=readJson('research/momentum/results/replay.json')
    const usd=x=>`${x>=0?'+':'−'}$${Math.round(Math.abs(x)).toLocaleString('en-US')}`
    if(mr?.full)rounds.push({name:'Momentum (gap and go) replay',years:'2024–2026',verdict:'replay',
      detail:`Without the news filter: ${usd(mr.full.base.net)} over ${mr.full.base.trades.toLocaleString('en-US')} trades at base costs, ${usd(mr.full.stress.net)} at stress costs. With news (May–Dec 2026 only): ${usd(mr.newsPeriod.withNews.base.net)} over ${mr.newsPeriod.withNews.base.trades} trades. A replay on data used before, not proof; the paper test decides.`})
    const dv=readJson('research/momentum/results/decide-dev.json')
    if(dv){const best=dv.grid.filter(g=>g.keep!=null).sort((a,b)=>b.base.net-a.base.net)[0]
      rounds.push({name:'Momentum v2: better decisions',years:'2024–2026',verdict:dv.chosen?'testing':'failed',
        detail:dv.chosen?`${dv.chosen} chosen; the 2017–2023 test decides.`:`A learned filter and new entries and exits: all 12 versions lose at stress costs, so the 2017–2023 test was not run. Best: ${usd(best.base.net)} at base costs, ${usd(best.stress.net)} stressed. The filter is barely better than a coin flip.`})}
    const r6=readJson('research/orb/results-round6-dev.json')
    if(r6){const pub=r6.results['hany-s0.1-both'].ibkr.base,t=r6.results['h3-s0.1-both'].ibkr.base
      rounds.push({name:'Round 6: ORB at IBKR Canada costs',years:'2023–2026',verdict:r6.selected?'testing':'failed',
        detail:r6.selected?`${r6.selected} chosen; the 2016–2022 test decides.`:`Spreads at 09:35 (median ${r6.spreads.medianHalfSpreadBp} bp a side) eat the edge: the published rule makes ${usd(pub.net)} after real costs. Only tight-spread stocks profit (${usd(t.net)} over ${t.n} trades), too few and only in 2026, so the 2016–2022 test was not run.`})}
    const on=readJson('research/overnight/results.json')
    if(on)rounds.push({name:'Round 7: SPY overnight (auction to auction)',years:'2007–2026',verdict:on.pass.all?'passed':'failed',
      detail:`${usd(on.SPY.base.net)} on $100k at IBKR costs, ${usd(on.SPY.stress.net)} with 2 bp slippage a fill. Sharpe ${on.SPY.base.sharpe}, below simply holding SPY (${on.SPY.gross.holdAllDay.sharpe}): market exposure taken at night, not an edge.`})
    const sg=readJson('research/spygap/results-test.json')
    if(sg)rounds.push({name:'Round 8: fade SPY gaps (to the close)',years:'2007–2026',verdict:sg.pass.all?'passed':'failed',
      detail:`Chosen on 1998–2006 (${sg.selected}); the 2007–2026 test lost ${usd(sg.base.net)} over ${sg.base.n} trades, ${sg.pass.positiveYears} of 20 years positive.`})
    const tr=readJson('research/trend/results.json')
    if(tr)rounds.push({name:'Round 9: monthly trend rule on 5 ETFs',years:'2007–2026',verdict:tr.pass.all?'passed':'failed',
      detail:`${usd(tr.base.net)} on $100k after IBKR costs (${usd(tr.stress.net)} stressed), ${tr.pass.positiveYears} of 20 years up, worst drawdown ${(tr.base.dd*100).toFixed(1)}%. Trades once a month, not a day trade. Its paper test runs through the 2027-01-29 rebalance (research/trend/PAPER.md).`})
    const mv=readJson('research/meanrev/results-test.json')
    if(mv)rounds.push({name:'Round 10: RSI(2) pullbacks in 9 sector ETFs',years:'2009–2026',verdict:mv.pass.all?'passed':'failed',
      detail:`${usd(mv.base.net)} on $100k after IBKR costs (${usd(mv.stress.net)} stressed), ${mv.pass.positiveYears} of 18 years up, worst drawdown ${(mv.base.dd*100).toFixed(1)}%. ${mv.base.trades.toLocaleString('en-US')} trades held ${mv.base.avgDays} days on average, ${Math.round(mv.base.winRate*100)}% winners. A swing trade, not a day trade. Its paper test runs 20 sessions (research/meanrev/PAPER.md).`})
    const rp=readJson('research/replicate/results.json')
    if(rp)rounds.push({name:'Round 11: both rules on 17 country ETFs',years:'2001–2026',verdict:rp.pass.swing.all&&rp.pass.trend.all?'passed':'failed',
      detail:`Unchanged, on markets they never saw: swing ${usd(rp.swing.base.net)}, trend ${usd(rp.trend.base.net)} on $100k, both with 99% intervals above zero. But each made money in only ${rp.pass.swing.positiveYears} and ${rp.pass.trend.positiveYears} of 26 years (18 needed): real edges, not consistent every year.`})
    return {rounds,edge:rounds.some(r=>r.verdict==='passed')}
  }
  // the monthly trend bot: holdings against the targets of the latest decision, next rebalance, paper-test checks
  trend(positions){
    const dec=readJson('research/trend/results/live/journal/decisions.json')??{},last=Object.keys(dec).sort().at(-1),tg=last?dec[last].targets:null
    let rep=null;try{rep=trendReport()}catch{}
    const held=Object.fromEntries((Array.isArray(positions)?positions:[]).filter(p=>TREND_ASSETS.includes(p.symbol)).map(p=>[p.symbol,+p.qty]))
    return {next:nextRebalance(etDate(this.now())),decision:last??null,known:Array.isArray(positions),
      holdings:TREND_ASSETS.map(a=>{const t=tg?.find(x=>x.a===a);return {a,qty:held[a]??0,hold:t?.hold??null,target:t?.qty??null}}),report:rep}
  }
  // the swing bot: what it holds, since when, and what this morning's run sent
  swing(positions){
    let st=null,rep=null;try{st=swingStatus(etDate(this.now()))}catch{};try{rep=swingReport()}catch{}
    const held=(Array.isArray(positions)?positions:[]).filter(p=>SWING_ETFS.includes(p.symbol))
      .map(p=>({k:p.symbol,qty:+p.qty,entry:+p.avg_entry_price,since:st?.since?.[p.symbol]??null,pl:+p.unrealized_pl}))
    return {known:Array.isArray(positions),held,today:st,report:rep}
  }
  async state(){
    const k=this.keys(),acct=k?await this.alpaca('/v2/account'):null,pos=k?await this.alpaca('/v2/positions'):null
    let rep=null,mom=null;try{rep=report()}catch{};try{mom=momentumReport()}catch{}
    return {market:this.market(),running:this.running(),log:this.log.slice(-8),cloud:this.cloud(),
      keys:k?{saved:true,ends:k.key.slice(-4)}:{saved:false},
      account:acct?.ok?{equity:+acct.data.equity,lastEquity:+acct.data.last_equity,shorting:acct.data.shorting_enabled}:null,
      today:this.today(),history:this.history(),test:rep,momentum:mom,trend:this.trend(pos?.ok?pos.data:null),swing:this.swing(pos?.ok?pos.data:null),lab:this.lab(),brokers:BROKERS}
  }
}
