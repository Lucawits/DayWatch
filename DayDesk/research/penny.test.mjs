import test from 'node:test'
import assert from 'node:assert/strict'
import {order,replay} from './penny.mjs'

const quote={o:4,c:4,h:4.01,l:3.99,v:100000,factor:1}
const event={i:0,k:'TEST',rule:'breakout',time:Date.parse('2026-12-01T16:00Z'),bars:[quote,quote,{...quote,h:4.1}]}
test('net target pays fees and smaller balance reduces quantity',()=>{
  const win=order(event,10000,.002)
  assert.equal(win.reason,'Target')
  assert.ok(win.pnl>=.002*win.price*win.qty)
  assert.ok(order(event,9700,.002).qty<win.qty)
  assert.ok(order(event,10300,.002).qty>win.qty)
})
test('stop has priority and never trades stocks at five dollars',()=>{
  assert.equal(order({...event,bars:[quote,{...quote,h:4.20,l:3.80}]},10000,.002).reason,'Stop')
  assert.equal(order({...event,bars:[quote,{...quote,o:5}]},10000,.002),null)
})
test('resting limit requires penetration and cannot profit on the fill bar',()=>{
  const bid={...event,bars:[quote,{...quote,h:4.1,l:3.975},quote,{...quote,h:4.1}]}
  assert.equal(order(event,10000,.002,false,true),null)
  const t=order(bid,10000,.002,false,true)
  assert.equal(t.reason,'Target')
  assert.ok(t.end>bid.time+300000)
  assert.ok(t.qty*t.price<=600)
})
test('patient account makes at most one trade per day',()=>{
  const bid={...event,bars:[quote,{...quote,l:3.97},{...quote,h:4.1}]}
  const run=replay([{date:'2026-12-01',events:[bid,{...bid,time:bid.time+7200000}]}],'breakout',.005,{patient:true})
  assert.equal(run.trades.length,1)
  assert.equal(run.summary.cash,10000+run.trades[0].pnl)
})
