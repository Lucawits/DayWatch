import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, readdirSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AutomationEngine, PaperBroker, DEFAULT_CONFIG, BAR_MS, MAX_FEED_AGE, normalizeBars, validateConfig } from './engine.mjs'
import { AutomationService } from './service.mjs'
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
  const names=DEFAULT_CONFIG.symbols.filter(s=>cache[s]?.bars?.length)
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
