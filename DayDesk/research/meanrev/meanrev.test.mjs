import test from 'node:test'
import assert from 'node:assert/strict'
import {rsi2,sma,simulate,pick,verdict,GRID,SLOT,WITHHOLD} from './meanrev.mjs'
import {fees} from '../overnight/overnight.mjs'

test('Wilder RSI(2) and the simple average',()=>{
  const r=rsi2([10,11,12,11,10])
  assert.deepEqual(r.slice(0,3),[null,null,100]);assert.equal(r[3],50,'g=.5, l=.5');assert.ok(Math.abs(r[4]-25)<1e-9,'g=.25, l=.75')
  assert.equal(sma([1,2,3,4],3,4),2.5);assert.equal(sma([1,2,3],1,3),null)
})
// 220 rising sessions, a two-day dip, then a rebound
function series(){const d=[],o=[],c=[];let p=100
  for(let i=0;i<240;i++){const day=new Date(Date.UTC(2000,0,3)+i*86400e3).toISOString().slice(0,10)
    if(i===220||i===221)p-=3;else p+=.1
    d.push(day);o.push(+(p-.05).toFixed(2));c.push(+p.toFixed(2))}
  return {d,o,c,div:new Map(),splits:new Set(),sym:'XLK'}}
test('signal at the close, fills at the next open, exit at the next open after close > 5-day average',()=>{
  const s=series(),cand=GRID.find(g=>g.id==='r10-sma5'),r=simulate(s,cand,{from:s.d[0],to:s.d.at(-1),slip:0})
  assert.equal(r.trades.length,1);const t=r.trades[0]
  assert.equal(t.in,s.d[221],'RSI(2) is 3.2 at the close of the first down day: bought at the next open')
  const exitI=s.d.indexOf(t.out),q=Math.floor(SLOT/s.o[221])
  assert.ok(s.c[exitI-1]>sma(s.c,exitI-1,5),'the exit signal came at the previous close')
  const want=q*(s.o[exitI]-s.o[221])-fees('buy',q,s.o[221],Date.parse(t.in+'T14:00:00Z'))-fees('sell',q,s.o[exitI],Date.parse(t.out+'T14:00:00Z'))
  assert.ok(Math.abs(t.net-want)<.011)
  const daily=[...r.days.values()].reduce((a,b)=>a+b,0);assert.ok(Math.abs(daily-want)<.02,'daily marks add up to the trade')
})
test('a dividend going ex while held is credited at 85%; slippage worsens both fills',()=>{
  const s=series(),cand=GRID.find(g=>g.id==='r10-sma5'),base=simulate(s,cand,{from:s.d[0],to:s.d.at(-1),slip:0}).trades[0]
  s.div.set(s.d[223],.5);const q=Math.floor(SLOT/s.o[221])
  const withDiv=simulate(s,cand,{from:s.d[0],to:s.d.at(-1),slip:0}).trades[0]
  assert.ok(Math.abs(withDiv.net-base.net-q*.5*WITHHOLD)<.011)
  s.div.clear();const worse=simulate(s,cand,{from:s.d[0],to:s.d.at(-1),slip:1e-3}).trades[0];assert.ok(worse.net<base.net)
})
test('selection needs 150 trades and a positive stress net; verdict needs the 99% interval and 13 of 18 years',()=>{
  const r=Object.fromEntries(GRID.map((g,i)=>[g.id,{base:{net:[50,90,70,10][i],trades:[200,100,200,200][i]},stress:{net:[5,5,-1,5][i]}}]))
  assert.equal(pick(r),'r5-sma5','r5-rsi70 has too few trades, r10-sma5 loses at stress')
  const years=Object.fromEntries(Array.from({length:18},(_,i)=>[String(2009+i),i<13?1:-1]))
  assert.equal(verdict({net:1,ci99:[1,2],years,dd:.1},{net:1}).all,true)
  assert.equal(verdict({net:1,ci99:[-1,2],years,dd:.1},{net:1}).all,false)
})
