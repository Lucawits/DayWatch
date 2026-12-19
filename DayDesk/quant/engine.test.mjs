import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,writeFile,unlink,rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PaperEngine, validateConfig, validateSession, validateUniverse } from './engine.mjs'
import { syntheticDemo, replayFile } from './replay.mjs'

const open=Date.parse('2026-12-18T14:30:00Z'), close=open+6.5*60*60_000, session={open,close}
const signalAt=open+31*60_000
const quote=(ts,bid=100.19,ask=100.21,symbol='AAA',size=50)=>({type:'quote',symbol,ts,bid,ask,bidSize:size,askSize:size})
const bar=(ts,symbol='AAA',breakout=false)=>({type:'bar',symbol,ts,open:100,high:breakout?100.22:100.1,low:breakout?99.98:99.9,close:breakout?100.2:100,volume:breakout?3000:1000})
function setup(config={},symbols=['AAA'],missing=-1) {
  const e=new PaperEngine({symbols,session,config})
  for(let i=0;i<30;i++) for(const s of symbols) if(i!==missing) e.ingest(bar(open+i*60_000,s),open+(i+1)*60_000)
  for(const s of symbols) e.ingest(quote(signalAt-1,100.19,100.21,s),signalAt-1)
  for(const s of symbols) e.ingest(bar(signalAt-60_000,s,true),signalAt)
  return e
}
function enter(e) { e.ingest(quote(signalAt+1),signalAt+1);return e.positions.get('AAA') }

test('synthetic wiring example: fees, positive target, flat session (not market evidence)',()=>{
  const {engine}=syntheticDemo(), snap=engine.snapshot()
  assert.equal(engine.trades.length,1);assert.ok(snap.realizedNetPnlUSD>0);assert.equal(snap.confirmedFlat,true)
  assert.equal(snap.cashUSD,Math.round((10000+engine.trades[0].pnl)*100)/100)
  assert.ok(engine.trades[0].entryFee>0&&engine.trades[0].exitFee>0)
  assert.ok(snap.spendableUSD<snap.cashUSD)
  assert.equal(snap.mode,'PAPER ONLY')
})
test('closed opening bar signals but cannot itself create a fill; next fresh quote does',()=>{
  const e=setup();assert.equal(e.pending.size,1);assert.equal(e.positions.size,0)
  e.ingest(quote(signalAt),signalAt);assert.equal(e.positions.size,0)
  const p=enter(e);assert.ok(p);assert.ok(p.entry>100.21)
  assert.ok(p.qty*p.entry<=e.cfg.maxPositionValue)
  assert.ok(p.qty*(p.entry-e.sellPrice(p.stop))+2*e.fee(p.qty)<=e.cfg.riskPerTrade+1e-8)
})
test('missing opening bar invalidates setup for that symbol',()=>{
  const e=setup({},['AAA'],4);assert.equal(e.pending.size,0);assert.equal(e.positions.size,0)
  assert.ok(e.states.get('AAA').invalid)
})
test('rejects quote from future, crossed/negative prices, and stale data',()=>{
  const e=setup();e.ingest(quote(signalAt+10),signalAt+1)
  e.ingest(quote(signalAt+2,102,101),signalAt+2)
  e.ingest(quote(signalAt+3,-1,1),signalAt+3)
  assert.equal(e.positions.size,0);assert.ok(e.malformed>=3)
  e.clock(signalAt+6000);assert.equal(e.pending.size,0)
  e.ingest(quote(signalAt+4),signalAt+6001);assert.equal(e.positions.size,0)
})
test('expired or late setup never buys',()=>{
  const e=setup();e.clock(signalAt+5000);e.ingest(quote(signalAt+5001),signalAt+5001);assert.equal(e.positions.size,0)
})
test('rejects chased price, failed breakout, and wide spread',()=>{
  for(const [bid,ask] of [[101,101.01],[100.02,100.03],[100.15,100.3]]) {
    const e=setup();e.ingest(quote(signalAt+1,bid,ask),signalAt+1);assert.equal(e.positions.size,0);assert.equal(e.pending.size,0)
  }
})
test('a stop loss uses adverse executable bid and can exceed modeled risk on a gap',()=>{
  const e=setup(),p=enter(e);assert.ok(p)
  e.ingest(quote(signalAt+1000,98,98.02),signalAt+1000)
  assert.equal(e.trades.length,1);assert.equal(e.trades[0].reason,'stop');assert.ok(e.trades[0].pnl<0)
  assert.ok(e.trades[0].exit<98);assert.ok(e.trades[0].pnl<-e.cfg.riskPerTrade)
})
test('daily loss threshold halts, cancels pending and liquidates on observed quote',()=>{
  const e=setup({dailyLossLimit:10},['AAA','BBB']);enter(e);assert.equal(e.pending.size,1)
  e.ingest(quote(signalAt+1000,97,97.01),signalAt+1000)
  assert.equal(e.haltReason,'daily-loss-limit');assert.equal(e.pending.size,0);assert.equal(e.positions.size,0)
  e.ingest(quote(signalAt+1001,100.19,100.21,'BBB'),signalAt+1001);assert.equal(e.positions.size,0)
})
test('cap on pending plus open positions; duplicate bars cannot create signals',()=>{
  const e=setup({maxPositions:1},['AAA','BBB']);assert.equal(e.pending.size,1)
  e.ingest(bar(signalAt-60_000,'AAA',true),signalAt);assert.equal(e.pending.size,1)
  enter(e);assert.equal(e.positions.size,1)
})
test('no negative funds; insufficient size prevents entry',()=>{
  const e=setup({startingCash:100,maxPositionValue:100});e.ingest(quote(signalAt+1),signalAt+1)
  assert.equal(e.positions.size,0);assert.equal(e.cash,100)
  const x=setup();x.ingest(quote(signalAt+1,100.19,100.21,'AAA',.5),signalAt+1);assert.equal(x.positions.size,0)
})
test('insufficient exit liquidity halts with unresolved position, never pretends to fill',()=>{
  const e=setup(),p=enter(e);assert.ok(p.qty>1)
  e.ingest(quote(signalAt+100,98,98.01,'AAA',1),signalAt+100)
  assert.equal(e.haltReason,'insufficient-exit-liquidity');assert.equal(e.positions.size,1);assert.equal(e.trades.length,0)
  e.ingest(quote(signalAt+101,98,98.01,'AAA',100),signalAt+101);assert.equal(e.positions.size,0)
})
test('stale quote halts, and a fresh quote can exit; no exit on stale quotes',()=>{
  const e=setup();enter(e);e.clock(signalAt+6000);assert.equal(e.haltReason,'stale-position-quote')
  e.ingest(quote(signalAt+200),signalAt+6001);assert.equal(e.positions.size,1);assert.equal(e.trades.length,0)
  e.ingest(quote(signalAt+6002),signalAt+6002);assert.equal(e.positions.size,0)
})
test('flatten cutoff exits using a real quote, not fabricated bar close',()=>{
  const e=setup({quoteAgeMs:36000000,maxHoldMinutes:1000});enter(e)
  e.clock(e.flattenAt);assert.equal(e.positions.size,1)
  e.ingest(quote(e.flattenAt+1),e.flattenAt+1);assert.equal(e.positions.size,0);assert.equal(e.trades[0].reason,'end-of-session')
})
test('after close, unresolved risk remains visible and no fills are fabricated',()=>{
  const e=setup();enter(e);e.clock(close);e.ingest(quote(close+1),close+1)
  assert.equal(e.snapshot().confirmedFlat,false);assert.equal(e.trades.length,0);assert.equal(e.haltReason,'session-closed')
})
test('paper cash ledger never recycles sale proceeds into same session spendable balance',()=>{
  const e=setup();enter(e);const before=e.spendable
  e.ingest(quote(signalAt+100,102,102.01),signalAt+100);assert.equal(e.spendable,before);assert.ok(e.cash>e.spendable)
})
test('rejects invalid configuration and session / symbol inputs',()=>{
  for(const cfg of [{riskPerTrade:0},{dailyLossLimit:1},{maxPositions:1.5},{fake:1},{maxSpreadFraction:1}]) assert.throws(()=>validateConfig(cfg))
  assert.throws(()=>validateSession({open,close:open-1}));assert.throws(()=>validateUniverse(['AAA','AAA']));assert.throws(()=>validateUniverse(['aapl']))
})
test('replay reproduces deterministic trade ledger, rejects out-of-order events',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'daywatch-test-')),p=join(dir,'demo.ndjson')
  try {
    const {engine,records}=syntheticDemo()
    await writeFile(p,records.map(r=>JSON.stringify(r)).join('\n')+'\n')
    const replay=await replayFile(p)
    assert.deepEqual(replay.trades,engine.trades);assert.equal(replay.cash,engine.cash);assert.equal(replay.source,'SYNTHETIC')
    await writeFile(p,[...records,{kind:'clock',receivedAt:open}].map(r=>JSON.stringify(r)).join('\n'))
    await assert.rejects(replayFile(p),/out-of-order/)
  } finally {await unlink(p).catch(e=>{if(e.code!=='ENOENT') throw e});await rmdir(dir)}
})

test('entry respects minimum price at execution',()=>{
 const e=setup({minPrice:100.3})
 // A pending order originating from an earlier eligible price must still recheck execution.
 e.pending.set('AAA',{signalAt,createdAt:signalAt,expires:signalAt+5000,stop:99.9,maxEntry:100.4,breakout:100.1})
 e.ingest(quote(signalAt+1),signalAt+1)
 assert.equal(e.positions.size,0)
 assert.equal(e.pending.size,0)
})
test('missing replay file rejects without an unhandled stream error',async()=>{
 await assert.rejects(replayFile(join(tmpdir(),'daywatch-missing-'+Date.now()+'.ndjson')),/ENOENT/)
})
