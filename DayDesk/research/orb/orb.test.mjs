import test from 'node:test'
import assert from 'node:assert/strict'
import {trade,universeOf,inPlay,resolve} from './orb.mjs'

// opening range 09:30-09:35: open 10, high 10.5, low 9.9, closes 10.4 (up) -> buy stop at 10.5
const OR=[[0,10,10.2,9.9,10.1],[1,10.1,10.3,10,10.2],[2,10.2,10.5,10.1,10.4],[3,10.4,10.45,10.3,10.4],[4,10.4,10.45,10.35,10.4]]
test('long breakout enters at the range high plus slippage and exits at the close',()=>{
  const t=trade([...OR,[5,10.4,10.48,10.4,10.45],[6,10.45,10.7,10.44,10.6],[20,10.6,10.9,10.6,10.8]],2,11,390,'2024-03-05')
  assert.equal(t.side,'long');assert.equal(t.entry,10.51);assert.equal(t.how,'close');assert.equal(t.exit,11)
  assert.equal(t.qty,Math.floor(Math.min(1000/.2,20000/10.51)))
  assert.ok(t.net<t.qty*(11-10.51)&&t.net>t.qty*(11-10.51)-30)
})
test('stop at 10% of ATR from entry; a stop inside the entry bar counts',()=>{
  const s=trade([...OR,[6,10.45,10.6,10.45,10.55],[7,10.5,10.5,10.2,10.25]],2,11,390,'2024-03-05')
  assert.equal(s.how,'stop');assert.equal(s.exit,+(10.51-.2-.01).toFixed(4))
  const e=trade([...OR,[6,10.45,10.6,10.25,10.3]],2,11,390,'2024-03-05')
  assert.equal(e.how,'stop-entry-bar')
})
test('down candle shorts the range low; flat candle and no break do not trade',()=>{
  const dn=OR.map(b=>[b[0],b[1],b[2],b[3],b[0]===4?9.95:b[4]]);dn[0][1]=10.3
  const t=trade([...dn,[8,9.95,9.95,9.8,9.85]],2,9.5,390,'2024-03-05')
  assert.equal(t.side,'short');assert.equal(t.entry,9.89)
  const flat=OR.map(b=>[...b]);flat[4][4]=10
  assert.equal(trade(flat,2,11,390,'2024-03-05'),null)
  assert.equal(trade([...OR,[6,10.4,10.45,10.3,10.4]],2,11,390,'2024-03-05'),null)
  assert.equal(trade([...OR,[220,10.4,10.6,10.3,10.4]],2,11,210,'2024-11-29'),null,'no entries after an early close')
})
test('universe filters and Stocks-in-Play selection',()=>{
  const n=20,x={d:Array.from({length:n},(_,i)=>new Date(Date.UTC(2024,0,2+i)).toISOString().slice(0,10)),ro:Array(n).fill(20),rc:Array(n).fill(20),o:Array(n).fill(20),h:Array(n).fill(21),l:Array(n).fill(19),c:Array(n).fill(20),v:Array(n).fill(2e6)}
  const rows=universeOf('A',x);assert.equal(rows.length,5);assert.equal(rows[0][2],2)
  assert.equal(universeOf('B',{...x,v:Array(n).fill(5e5)}).length,0)
  const dates=Array.from({length:16},(_,i)=>`2024-02-${String(i+1).padStart(2,'0')}`),opens={}
  dates.forEach((d,i)=>opens[d]={A:100,B:100,C:i===15?300:100,D:i===15?50:100})
  const u={[dates[15]]:[['A',2,20],['B',2,20],['C',2,20],['D',2,20]]}
  assert.deepEqual(inPlay(u,opens)[dates[15]].map(r=>[r.k,r.rv]),[['C',3],['A',1],['B',1]])
})
test('amendment 1: SIP prints order the entry minute; prints that disagree with the bar leave it unresolved',()=>{
  const e=[6,10.45,10.6,10.25,10.4]
  assert.equal(resolve([10.45,10.25,10.4,10.55,10.6,10.4],e,1,10.5,10.3),'clear','low came before the breakout')
  assert.equal(resolve([10.45,10.5,10.6,10.25,10.4],e,1,10.5,10.3),'stopped','low came after the breakout')
  assert.equal(resolve([10.45,10.55,10.4],e,1,10.5,10.3),'unresolved','prints miss the bar high and low')
  assert.equal(resolve([],e,1,10.5,10.3),'unresolved')
  assert.equal(resolve([10.45,10.25,10.6,10.4],e,-1,10.3,10.45),'stopped','short: high after the break down')
  const bars=[...OR,[6,10.45,10.6,10.25,10.4],[7,10.3,10.4,10.32,10.35]]
  const clear=trade(bars,2,11,390,'2024-03-05',{ticks:[10.45,10.25,10.4,10.55,10.6,10.4]})
  assert.equal(clear.res,'clear');assert.equal(clear.how,'close');assert.equal(clear.exit,11)
  const later=trade([...bars.slice(0,6),[7,10.3,10.35,10.2,10.25]],2,11,390,'2024-03-05',{ticks:[10.45,10.25,10.4,10.55,10.6,10.4]})
  assert.equal(later.how,'stop','a clear entry minute is still stopped by a later bar')
  const hit=trade(bars,2,11,390,'2024-03-05',{ticks:[10.45,10.5,10.6,10.25,10.4]})
  assert.equal(hit.res,'stopped');assert.equal(hit.how,'stop-entry-bar')
  const none=trade(bars,2,11,390,'2024-03-05',{ticks:null})
  assert.equal(none.res,'unresolved');assert.equal(none.how,'stop-entry-bar','unresolved keeps the pre-registered worst case')
  assert.equal(trade(bars,2,11,390,'2024-03-05').res,undefined,'v1 behaviour unchanged without ticks')
})
