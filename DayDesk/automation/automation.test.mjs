import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, readdirSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { STRATEGIES, AutomationEngine, PaperBroker, DEFAULT_CONFIG, BAR_MS, MAX_FEED_AGE, normalizeBars, validateConfig } from './engine.mjs'
import { AutomationService, CachedMarketData } from './service.mjs'
import { sessionFor } from '../quant/src/calendar.mjs'

// Controlled test fixtures exercise time/risk edge cases; the browser uses recorded market data.
const session=sessionFor('2026-12-18')
const start=session.open
const symbols=['AAPL']
const config=validateConfig({...DEFAULT_CONFIG,symbols},new Set(symbols),'replay')
const bar=(ts,open=100,high=100.1,low=99.9,close=100,volume=10000)=>({symbol:'AAPL',ts,open,high,low,close,volume})
const intent=(now,extra={})=>({symbol:'AAPL',side:'buy',qty:1,limitPrice:101,stop:99,minPrice:1,
  rewardRisk:2,holdMinutes:60,strategy:'orb',reason:'test',expiresAt:now+2*BAR_MS,...extra})

test('broker cannot fill an order from a bar that opened before its decision or after its expiry',()=>{
  const broker=new PaperBroker(10000)
  const created=start+BAR_MS+1
  broker.submitOrder(intent(created),created)
  broker.processBar(bar(start+BAR_MS),start+2*BAR_MS)
  assert.equal(broker.positions.size,0)
  broker.processBar(bar(start+2*BAR_MS),start+3*BAR_MS)
  assert.equal(broker.positions.size,1)
  const expired=new PaperBroker(10000)
  expired.submitOrder(intent(start,{expiresAt:start+BAR_MS}),start)
  expired.processBar(bar(start+BAR_MS),start+2*BAR_MS)
  assert.equal(expired.fills.length,0)
  assert.equal(expired.orders[0].status,'Cancelled')
})

test('protective stop wins when stop and target both appear in the same recorded bar; sale proceeds are not recycled',()=>{
  const broker=new PaperBroker(10000)
  broker.submitOrder(intent(start),start)
  broker.processBar(bar(start,100,104,98,101),start+BAR_MS)
  assert.equal(broker.positions.size,0)
  assert.equal(broker.closedTrades.length,1)
  assert.equal(broker.closedTrades[0].reason,'Stop loss')
  assert.ok(broker.closedTrades[0].pnl<0)
  assert.ok(broker.availableCash<broker.cash)
})

test('reinvestment mode releases settled simulated sales for another order without borrowing',()=>{
  const broker=new PaperBroker(10000,undefined,{reinvestProceeds:true})
  broker.submitOrder(intent(start),start)
  broker.processBar(bar(start,100,104,98,101),start+BAR_MS)
  assert.equal(broker.positions.size,0)
  assert.equal(broker.availableCash,broker.cash)
  const time=start+BAR_MS
  broker.submitOrder(intent(time),time)
  assert.ok(broker.availableCash<broker.cash)
  assert.ok(broker.availableCash>=0)
})

test('a scheduled time exit uses the opening price even if the later bar reaches a target',()=>{
  const broker=new PaperBroker(10000)
  broker.submitOrder(intent(start,{holdMinutes:5}),start)
  broker.processBar(bar(start),start+BAR_MS)
  broker.processBar(bar(start+BAR_MS,100,105,99.5,104),start+2*BAR_MS)
  assert.equal(broker.closedTrades[0].reason,'Time exit')
  assert.ok(broker.closedTrades[0].exit<100)
})

test('forward automation does not fill on stale or duplicate observations',()=>{
  const broker=new PaperBroker(10000)
  const engine=new AutomationEngine({config,session,mode:'forward',broker})
  broker.submitOrder(intent(start,{expiresAt:start+10*BAR_MS}),start)
  const b=bar(start)
  assert.equal(engine.receive(b,start+BAR_MS+MAX_FEED_AGE+1),true)
  assert.equal(broker.fills.length,0)
  assert.equal(engine.receive(b,start+BAR_MS+MAX_FEED_AGE+2),false)
  assert.equal(broker.fills.length,0)
  assert.equal(engine.receive(bar(start+BAR_MS),start+BAR_MS),false)
})

test('pause cancels pending entries and stop keeps exposure unresolved until an eligible later bar',()=>{
  const broker=new PaperBroker(10000),engine=new AutomationEngine({config,session,mode:'replay',broker})
  broker.submitOrder(intent(start),start)
  engine.pause(start)
  assert.equal(broker.pending.size,0)
  engine.resume(start)
  broker.submitOrder(intent(start),start)
  engine.receive(bar(start),start+BAR_MS)
  assert.equal(broker.positions.size,1)
  engine.stop('Operator stop',start+BAR_MS+1)
  engine.receive(bar(start+BAR_MS),start+2*BAR_MS)
  assert.equal(broker.positions.size,1)
  engine.receive(bar(start+2*BAR_MS),start+3*BAR_MS)
  assert.equal(broker.positions.size,0)
  assert.equal(broker.closedTrades[0].reason,'Operator stop')
})

test('invalid configuration and malformed bars are rejected; verified 2027 early closure is supported',()=>{
  assert.throws(()=>validateConfig({...config,maxPosition:config.capital+1},new Set(symbols),'forward'))
  assert.throws(()=>validateConfig({...config,symbols:['UNLISTED']},new Set(symbols),'forward'))
  assert.deepEqual(normalizeBars('AAPL',[[start/1000,100,90,100,100,1000]]),[])
  assert.equal(sessionFor('2027-12-24'),null)
  assert.equal(sessionFor('2027-11-26').close-sessionFor('2027-11-26').open,3.5*3600000)
})

test('real cached replay uses observed bars only, chronological decisions, and consistent cash',t=>{
  const cache=JSON.parse(readFileSync(new URL('../bars.json',import.meta.url)))
  const names=Object.keys(cache).filter(s=>cache[s]?.bars?.length)
  const cfg=validateConfig({...DEFAULT_CONFIG,symbols:names},new Set(names),'replay')
  const bars=names.flatMap(s=>normalizeBars(s,cache[s].bars))
    .filter(b=>b.ts>=session.open&&b.ts+BAR_MS<=session.close)
    .sort((a,b)=>a.ts-b.ts||a.symbol.localeCompare(b.symbol))
  if(bars.length<=100)return t.skip('The December 18 cache has been replaced by newer market data.')
  const engine=new AutomationEngine({config:cfg,session,mode:'replay'})
  for(const b of bars)engine.receive(b,b.ts+BAR_MS)
  engine.finish(session.close)
  const state=engine.snapshot()
  assert.ok(state.trades.length>0,'expected the saved session to exercise both sides of the simulation')
  assert.equal(state.positions.length,0)
  assert.equal(state.equity,Math.round((cfg.capital+state.realized)*100)/100)
  for(const order of state.orders.filter(o=>o.status==='Filled'&&o.side==='buy')){
    assert.ok(order.marketBarAt>=order.createdAt)
    assert.ok(bars.some(b=>b.symbol===order.symbol&&b.ts===order.marketBarAt))
  }
  assert.ok(state.entries<=cfg.maxTrades)
})

test('forward service waits for the next regular session and persists a stopped paper run',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'daywatch-automation-'))
  const now=Date.parse('2026-12-19T20:00:00Z')
  const provider={allowed:new Set(symbols),source:'test provider',session:sessionFor,
    availability:()=>[],savedSymbols:()=>[],bars:async()=>{throw Error('Market is closed')}}
  try{
    const service=new AutomationService({provider,storageDir:dir,now:()=>now})
    const state=await service.start({mode:'forward',config})
    assert.equal(state.session.date,'2026-12-21')
    assert.equal(state.status,'Waiting')
    assert.equal(service.control('stop').status,'Stopped')
    const restored=new AutomationService({provider,storageDir:dir,now:()=>now})
    assert.equal(restored.state().status,'Stopped')
    assert.equal(restored.state().trades.length,0)
  }finally{
    for(const f of readdirSync(dir))unlinkSync(join(dir,f))
    rmdirSync(dir)
  }
})

test('automatic market-data refresh prioritizes held symbols and rotates discovery through the directory',async()=>{
  const directory=Array.from({length:72},(_,i)=>({key:'S'+i}))
  const cache=Object.fromEntries(directory.slice(0,36).map(d=>[d.key,{bars:[[start/1000,5,6,4,5,10000]]}]))
  const calls=[]
  const provider=new CachedMarketData({directory,getCache:()=>cache,refreshSymbol:async s=>calls.push(s)})
  const all=directory.map(d=>d.key)
  await provider.bars(all,{refresh:true,priority:['S0'],minPrice:1,maxPrice:10})
  assert.equal(calls[0],'S0')
  assert.equal(calls.length,24)
  assert.ok(calls.filter(s=>Number(s.slice(1))>=36).length>=6)
  for(let i=0;i<7;i++)await provider.bars(all,{refresh:true,priority:['S0'],minPrice:1,maxPrice:10})
  assert.equal(new Set(calls).size,directory.length)
})

test('continuous replay automatically uses all recorded stocks, carries capital and resets daily trade limits',async t=>{
  const cache=JSON.parse(readFileSync(new URL('../bars.json',import.meta.url)))
  const names=Object.keys(cache).filter(s=>cache[s]?.bars?.length)
  const expectedDates=['2026-12-14','2026-12-15','2026-12-16','2026-12-17','2026-12-18']
  const allDates=new Set(names.flatMap(s=>cache[s].bars.map(b=>new Date(b[0]*1000).toISOString().slice(0,10))))
  if(expectedDates.some(d=>!allDates.has(d)))return t.skip('Original five-session cache has been replaced.')
  const dir=mkdtempSync(join(tmpdir(),'daywatch-automation-'))
  const provider=new CachedMarketData({directory:names.map(key=>({key})),getCache:()=>cache,refreshSymbol:async()=>{throw Error('Replay should not request online data')}})
  try{
    const service=new AutomationService({provider,storageDir:dir,replayMs:0})
    const initial=await service.start({mode:'replay',date:'all',config:{...DEFAULT_CONFIG,symbols:['AAPL']}})
    assert.equal(initial.config.symbols.length,names.length)
    const deadline=Date.now()+20_000
    while(service.state().active&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,30))
    const result=service.state()
    assert.equal(result.status,'Complete')
    assert.equal(result.sessions.length,5)
    assert.ok(result.totalEntries>DEFAULT_CONFIG.maxTrades)
    assert.equal(result.positions.length,0)
    assert.equal(result.progress.processed,result.progress.total)
    for(let i=0;i<result.sessions.length;i++){
      const day=result.sessions[i]
      assert.ok(day.trades<=DEFAULT_CONFIG.maxTrades)
      if(i)assert.equal(day.startingEquity,result.sessions[i-1].endingEquity)
    }
    assert.equal(result.equity,result.sessions.at(-1).endingEquity)
  }finally{
    for(const f of readdirSync(dir))unlinkSync(join(dir,f))
    rmdirSync(dir)
  }
})

test('forward automation schedules the next market day after a session ends',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'daywatch-automation-'))
  let now=session.open
  const provider={allowed:new Set(symbols),source:'test provider',session:sessionFor,
    availability:()=>[],savedSymbols:()=>[],bars:async()=>({receivedAt:now,bars:[]})}
  try{
    const service=new AutomationService({provider,storageDir:dir,now:()=>now,pollMs:100})
    await service.start({mode:'forward',config:{...DEFAULT_CONFIG}})
    now=session.close+MAX_FEED_AGE
    const deadline=Date.now()+1500
    while(service.state().session.date===session.date&&Date.now()<deadline)
      await new Promise(resolve=>setTimeout(resolve,20))
    const state=service.state()
    assert.equal(state.active,true)
    assert.equal(state.session.date,'2026-12-21')
    assert.equal(state.sessions.length,1)
    assert.equal(service.control('stop').status,'Stopped')
  }finally{
    for(const f of readdirSync(dir))unlinkSync(join(dir,f))
    rmdirSync(dir)
  }
})

test('deep recovery requires a liquid rebound below the session average and contiguous history',()=>{
  const bars=Array.from({length:7},(_,i)=>({ts:start+i*BAR_MS,open:6,high:6.1,low:5.9,close:6,volume:20000}))
  Object.assign(bars[5],{open:5,high:5.02,low:4.99,close:5})
  Object.assign(bars[6],{open:5,high:5.06,low:5,close:5.05})
  const signal=()=>STRATEGIES.recovery.evaluate(bars,session)
  assert.equal(signal().stop,4.99)
  bars[6].volume=100
  assert.equal(signal(),null)
  bars[6].volume=20000
  bars[1].ts+=BAR_MS
  assert.equal(signal(),null)
})