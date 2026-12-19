// Provider-neutral orchestration for recorded and forward paper sessions.
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { AutomationEngine, BAR_MS, MAX_FEED_AGE, DEFAULT_CONFIG, STRATEGIES, normalizeBars, validateConfig } from './engine.mjs'
import { sessionFor } from '../quant/src/calendar.mjs'
import { easternDate } from '../quant/feed.mjs'

const POLL_MS=60_000
const REPLAY_MS=75
const DAY_MS=86_400_000
const REFRESH_BUDGET=24
const dateAfter=(date,n)=>new Date(Date.parse(date+'T12:00:00Z')+n*DAY_MS).toISOString().slice(0,10)

// Calendar & bar retrieval are the only market-data dependencies. The existing
// DayWatch source is supplied by the server. A new API adapter can implement
// the same methods without requiring changes to the trading engine.
export class CachedMarketData {
  constructor({ directory, getCache, refreshSymbol, source='DayWatch saved and refreshed price history' }) {
    this.directory=directory
    this.getCache=getCache
    this.refreshSymbol=refreshSymbol
    this.source=source
    this.allowed=new Set(directory.map(d=>d.key))
    this.lastAttempt=new Map()
  }
  session(date) { return sessionFor(date) }
  availability() {
    const cache=this.getCache()
    const dates=new Map()
    for(const [symbol,record] of Object.entries(cache)){
      if(!this.allowed.has(symbol))continue
      const seen=new Set(normalizeBars(symbol,record?.bars).map(b=>easternDate(b.ts)))
      for(const date of seen) dates.set(date,(dates.get(date)||0)+1)
    }
    return [...dates.entries()].sort((a,b)=>b[0].localeCompare(a[0])).map(([date,symbols])=>({date,symbols}))
  }
  savedSymbols() {
    const cache=this.getCache()
    return this.directory.filter(d=>cache[d.key]?.bars?.length).map(d=>d.key)
  }
  async bars(symbols,{refresh=false,priority=[],minPrice=0,maxPrice=Infinity}={}){
    let attempted=0
    if(refresh){
      // Always check held positions and pending orders. Rotate through the
      // in-range universe and reserve capacity to discover unfamiliar stocks.
      const cache=this.getCache(),allowed=new Set(symbols)
      const first=[...new Set(priority)].filter(s=>allowed.has(s))
      const chosen=new Set(first)
      const byAttempt=(a,b)=>(this.lastAttempt.get(a)||0)-(this.lastAttempt.get(b)||0)
      const eligible=[],discovery=[]
      for(const symbol of symbols){
        if(chosen.has(symbol))continue
        const price=cache[symbol]?.bars?.at(-1)?.[4]
        if(Number.isFinite(price)&&price>=minPrice&&price<maxPrice)eligible.push(symbol)
        else discovery.push(symbol)
      }
      eligible.sort(byAttempt);discovery.sort(byAttempt)
      const budget=Math.max(REFRESH_BUDGET,first.length+6)-first.length
      const batch=[...first,...eligible.splice(0,Math.max(0,budget-6)),...discovery.splice(0,Math.min(6,budget))]
      const rest=[...eligible,...discovery].sort(byAttempt)
      while(batch.length<first.length+budget&&rest.length)batch.push(rest.shift())
      for(let i=0;i<batch.length;i+=3){
        const group=batch.slice(i,i+3)
        for(const symbol of group)this.lastAttempt.set(symbol,Date.now())
        await Promise.allSettled(group.map(s=>this.refreshSymbol(s)))
      }
      attempted=batch.length
    }
    const cache=this.getCache()
    return {receivedAt:Date.now(),bars:symbols.flatMap(symbol=>normalizeBars(symbol,cache[symbol]?.bars)),
      source:this.source,attempted,availableSymbols:this.savedSymbols().length}
  }
}

function sessionBars(bars,session){
  return bars.filter(b=>b.ts>=session.open&&b.ts+BAR_MS<=session.close)
    .sort((a,b)=>a.ts-b.ts||a.symbol.localeCompare(b.symbol))
}

export class AutomationService {
  constructor({provider,storageDir,now=Date.now,replayMs=REPLAY_MS,pollMs=POLL_MS}){
    this.provider=provider
    this.storageDir=storageDir
    this.now=now
    this.replayMs=replayMs
    this.pollMs=pollMs
    this.run=null
    this.previous=null
    this.timer=null
    mkdirSync(storageDir,{recursive:true})
    try{
      this.previous=JSON.parse(readFileSync(join(storageDir,'latest.json'),'utf8'))
      if(this.previous.active){
        this.previous.active=false
        this.previous.status='Interrupted'
        this.previous.message='The server restarted. Existing paper exposure is shown; start a new run explicitly.'
        this.#persist(this.previous)
      }
    }catch(error){if(error.code!=='ENOENT') console.error('Automation state could not be restored:',error.message)}
  }

  get metadata(){
    return {source:this.provider.source,broker:'Local paper broker',currency:'USD',barMinutes:5,
      pollSeconds:this.pollMs/1000,maximumDelayMinutes:MAX_FEED_AGE/60_000,
      strategies:Object.entries(STRATEGIES).map(([id,s])=>({id,name:s.name,status:s.status})),
      defaults:{...DEFAULT_CONFIG},directorySize:this.provider.allowed.size,
      availableSessions:this.provider.availability(),savedSymbols:this.provider.savedSymbols()}
  }

  #persist(state){
    // Replace the latest snapshot atomically. A separate snapshot per run preserves the
    // previous paper ledger when a user explicitly starts a new experiment.
    for(const file of ['latest.json',state.runId+'.json']){
      const path=join(this.storageDir,file),tmp=path+'.tmp'
      writeFileSync(tmp,JSON.stringify(state,null,2))
      renameSync(tmp,path)
    }
  }
  #update(){
    const state=this.state()
    this.previous=state
    this.#persist(state)
  }

  state(){
    if(!this.run)return this.previous||{active:false,status:'Ready',message:'Configure a forward paper session or replay recorded market bars.',
      mode:null,runId:null,lastObserved:0,lastBar:0,positions:[],orders:[],fills:[],trades:[],signals:[],events:[]}
    const r=this.run
    return {...r.engine.snapshot(),runId:r.id,active:r.active,status:r.status,message:r.message,
      startedAt:r.startedAt,source:this.provider.source,broker:'Local paper broker',
      progress:r.mode==='replay'?{processed:r.cursor,total:r.replayTotal,sessions:r.replayPlan.length,sessionIndex:r.sessionIndex+1}:null,
      replayFrom:r.replayFrom||'all',stopRequested:r.stopRequested,
      universe:{directory:this.provider.allowed.size,available:r.availableSymbols,active:r.engine.config.symbols.length,refreshAttempted:r.refreshAttempted||0},
      nextPollAt:r.nextPollAt??null}
  }

  #nextSession(){
    const now=this.now(),date=easternDate(now)
    for(let i=0;i<14;i++){
      const session=this.provider.session(dateAfter(date,i))
      if(session&&now<session.close-30*60_000)return session
    }
    throw Error('No verified upcoming regular market session.')
  }

  async start({mode,config,date='all'}){
    if(this.run?.active)throw Error('Stop the current paper session before starting another.')
    if(!['forward','replay'].includes(mode))throw Error('Choose forward paper or historical replay.')
    const universe=mode==='replay'?this.provider.savedSymbols():[...this.provider.allowed]
    const c=validateConfig({...config,symbols:universe},this.provider.allowed,mode)
    const startedAt=this.now()
    const dates=mode==='replay'?this.provider.availability().map(x=>x.date).filter(d=>date==='all'||d>=date).sort():[]
    if(mode==='replay'&&!dates.length)throw Error('No recorded market sessions are available for the selected dates.')
    const sessions=dates.map(d=>this.provider.session(d)).filter(Boolean)
    const session=mode==='forward'?this.#nextSession():sessions[0]
    if(!session)throw Error('Choose a recorded regular market session.')
    const run={id:randomUUID(),mode,startedAt,active:true,status:'Preparing',message:'Preparing real market data.',
      engine:new AutomationEngine({config:c,session,mode}),replayPlan:[],replayTotal:0,cursor:0,
      sessionIndex:0,sessionCursor:0,replayFrom:date,stopRequested:false,availableSymbols:this.provider.savedSymbols().length}
    this.run=run
    try{
      if(mode==='replay'){
        const result=await this.provider.bars(c.symbols)
        if(this.run!==run||!run.active)return this.state()
        run.replayPlan=sessions.map(s=>({session:s,bars:sessionBars(result.bars,s)})).filter(day=>day.bars.length)
        run.replayTotal=run.replayPlan.reduce((n,day)=>n+day.bars.length,0)
        if(!run.replayPlan.length)throw Error('No saved bars for these recorded sessions.')
        if(run.replayPlan[0].session.date!==session.date)run.engine=new AutomationEngine({config:c,session:run.replayPlan[0].session,mode})
        run.status='Running';run.message='Continuously replaying recorded sessions across all available stocks.'
      }else{
        run.status='Waiting';run.message=startedAt<session.open?'Waiting for the next regular market open.':'Waiting for a new completed market bar.'
      }
      this.#update()
      this.#schedule(run,0)
      return this.state()
    }catch(error){
      run.active=false;run.status='Unavailable';run.message=error.message
      this.#update()
      throw error
    }
  }

  #schedule(run,ms){
    if(this.run!==run||!run.active)return
    clearTimeout(this.timer)
    run.nextPollAt=this.now()+ms
    this.timer=setTimeout(()=>this.#tick(run),ms)
    this.timer.unref?.()
  }

  async #tick(run){
    if(!run.active||this.run!==run)return
    try{
      if(run.mode==='replay')this.#replayTick(run)
      else await this.#forwardTick(run)
      if(this.run===run)this.#update()
    }catch(error){
      if(this.run!==run)return
      run.engine.stop('Automation or data failure',run.engine.lastObserved||this.now())
      run.engine.finish(run.engine.lastObserved||this.now())
      run.active=false;run.status='Error';run.message=error.message
      try{this.#update()}catch(persistenceError){console.error(persistenceError.message)}
    }
  }

  #replayTick(run){
    const day=run.replayPlan[run.sessionIndex]
    if(!day||run.sessionCursor>=day.bars.length){this.#endSession(run);return}
    const at=day.bars[run.sessionCursor].ts
    while(run.sessionCursor<day.bars.length&&day.bars[run.sessionCursor].ts===at){
      const bar=day.bars[run.sessionCursor++]
      run.cursor++
      run.engine.receive(bar,bar.ts+BAR_MS)
    }
    if(this.#mustStop(run)&&!run.engine.broker.positions.size){
      this.#complete(run,'Stopped');return
    }
    if(run.engine.halted){
      run.status='Closing'
      run.message=run.engine.halted+'. Monitoring exits through the remaining recorded bars.'
    }
    if(run.sessionCursor>=day.bars.length){this.#endSession(run);return}
    this.#schedule(run,this.replayMs)
  }

  async #forwardTick(run){
    const engine=run.engine,session=engine.session
    let now=this.now()
    if(now<session.open){
      this.#schedule(run,Math.min(this.pollMs,session.open-now));return
    }
    if(now>=session.close+MAX_FEED_AGE){this.#endSession(run);return}
    // Cancel entries and request exits at the closing window even when the
    // data source has stopped returning bars. No exit is filled without data.
    if(now>=session.close-30*60_000)engine.stop('Session exit window',now)
    const priority=[...engine.broker.positions.keys(),...engine.broker.pending.keys()]
    const result=await this.provider.bars(engine.config.symbols,{refresh:true,priority,
      minPrice:engine.config.minPrice,maxPrice:engine.config.maxPrice})
    if(!run.active||this.run!==run)return
    now=this.now()
    run.refreshAttempted=result.attempted||0
    run.availableSymbols=result.availableSymbols??this.provider.savedSymbols().length
    if(now>=session.close-30*60_000)engine.stop('Session exit window',now)
    const receivedAt=Math.min(now,result.receivedAt)
    const rows=sessionBars(result.bars,session)
    const newestBySymbol=new Map()
    for(const bar of rows)if(bar.ts+BAR_MS<=receivedAt)newestBySymbol.set(bar.symbol,bar.ts)
    let observed=0,fresh=0
    for(const bar of rows){
      if(bar.ts+BAR_MS>receivedAt)continue
      const eligible=bar.ts+BAR_MS>run.startedAt&&bar.ts===newestBySymbol.get(bar.symbol)
      if(engine.receive(bar,receivedAt,{allowSignal:eligible})){
        observed++
        if(receivedAt-bar.ts-BAR_MS<=MAX_FEED_AGE)fresh++
      }
    }
    if(this.#mustStop(run)&&!engine.broker.positions.size){
      this.#complete(run,'Stopped');return
    }
    if(now>=session.close+MAX_FEED_AGE){this.#endSession(run);return}
    if(engine.halted){
      run.status='Closing';run.message='New entries stopped for this session. Existing paper exposure remains monitored.'
    }else if(engine.paused){
      run.status='Paused';run.message='Entry orders paused; exits remain active.'
    }else if(fresh){
      run.status='Running';run.message='Received '+fresh+' new completed market bars. Scanning all available stocks automatically.'
    }else{
      run.status='Waiting';run.message=observed?'Only older market history was available; waiting for fresh bars.':'No new completed market bars yet.'
    }
    this.#schedule(run,this.pollMs)
  }

  #mustStop(run){return run.stopRequested||run.engine.halted==='Maximum drawdown reached'}

  #endSession(run){
    const engine=run.engine
    const time=run.mode==='replay'?engine.session.close:this.now()
    const reason=engine.halted&&engine.halted!=='Session exit window'?engine.halted:'Regular session finished'
    engine.finish(time,reason)
    if(engine.broker.positions.size||this.#mustStop(run)){this.#complete(run,'Stopped');return}
    if(run.mode==='replay'){
      run.sessionIndex++
      if(run.sessionIndex>=run.replayPlan.length){
        run.sessionIndex=run.replayPlan.length-1
        this.#complete(run);return
      }
      run.sessionCursor=0
      engine.beginSession(run.replayPlan[run.sessionIndex].session)
      run.status=engine.paused?'Paused':'Running'
      run.message='Continuing on '+engine.session.date+' with the carried paper balance.'
      this.#schedule(run,this.replayMs)
    }else{
      engine.beginSession(this.#nextSession())
      run.status='Waiting'
      run.message='Session closed. Automation resumes automatically at the next regular market open.'
      this.#schedule(run,Math.min(this.pollMs,Math.max(0,engine.session.open-this.now())))
    }
  }

  #complete(run,status='Complete'){
    clearTimeout(this.timer)
    const now=run.mode==='replay'?run.engine.lastObserved||run.engine.session.close:this.now()
    const reason=status==='Stopped'?(run.stopRequested?'Operator stop':run.engine.halted||'Automation stopped'):'Recorded or forward session complete'
    run.engine.finish(now,reason)
    run.active=false;run.nextPollAt=null
    run.status=run.engine.broker.positions.size?'Exposure unresolved':status
    run.message=run.engine.broker.positions.size?
      'Some positions have no observed closing fill. They remain in the paper ledger.':
      (status==='Stopped'?reason+'. All paper positions are closed.':'All selected recorded sessions finished. All paper positions are closed.')
  }

  control(action){
    const run=this.run
    if(!run?.active)throw Error('No active automation session.')
    const time=run.mode==='replay'?(run.engine.lastObserved||run.engine.session.open):this.now()
    if(action==='pause'){
      if(run.engine.halted)throw Error('A closing session cannot be paused.')
      run.engine.pause(time);run.status='Paused';run.message='Entry orders paused; exits remain active.'
    }else if(action==='resume'){
      run.engine.resume(time);run.status='Running';run.message='New paper entries enabled.'
    }else if(action==='stop'){
      run.stopRequested=true
      run.engine.stop('Operator stop and close',time);run.status='Closing';run.message='Entries cancelled. Exits wait for eligible subsequent bars.'
      if(!run.engine.broker.positions.size)this.#complete(run,'Stopped')
    }else throw Error('Unknown automation action.')
    this.#update()
    return this.state()
  }
}
