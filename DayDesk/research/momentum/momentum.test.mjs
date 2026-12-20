import test from 'node:test'
import assert from 'node:assert/strict'
import {P,state,scanOk,arm,shares,firstHit,play,Day} from './rules.mjs'

// A gapper: prior close $4, runs to $5.00, pulls back two bars to $4.80, then breaks the high.
const B=(o,h,l,c,v=100000)=>({o,h,l,c,v})
const bars=[B(4.5,4.8,4.5,4.75),B(4.75,5.0,4.7,4.95),B(4.95,4.98,4.85,4.9),B(4.9,4.95,4.8,4.92),B(4.92,5.1,4.9,5.08),B(5.08,5.2,5.0,5.15),B(5.15,5.4,5.1,5.35)]
const ctx={prevClose:4,avgVol:1e6,news:true}

test('session state: high of day, pullback length and low, VWAP', () => {
  const s=state(bars,3)
  assert.equal(s.hod,5);assert.equal(s.pb,2);assert.equal(s.low,4.8);assert.equal(s.vol,4e5)
  assert.ok(s.vwap>4.7&&s.vwap<4.95)
})

test('scanner filters: price, % up, relative volume, news', () => {
  const ok={last:4.9,prevClose:4,vol:4e5,avgVol:1e6,m:3,news:true}
  assert.equal(scanOk(ok),true)                                  // rvol = 4e5 / (1e6 × 4/390) = 39
  assert.equal(scanOk({...ok,last:4.3}),false)                   // up 7.5%
  assert.equal(scanOk({...ok,last:25,prevClose:20}),false)       // over $20
  assert.equal(scanOk({...ok,vol:4e4}),false)                    // rvol 3.9
  assert.equal(scanOk({...ok,news:false}),false)
})

test('arm: pullback of two bars under the high, above VWAP', () => {
  assert.equal(arm(bars,2,ctx),null)                             // only one pullback bar
  const o=arm(bars,3,ctx)
  assert.deepEqual(o&&[o.trigger,o.limit,o.stop,o.target],[5.01,5.04,4.79,5.45])
  assert.equal(arm(bars,3,{...ctx,news:false}),null)
  assert.equal(arm(bars,P.lastScan+1,ctx),null)
})

test('sizing: 1% risk, capped at 20% of equity', () => {
  const o={stop:4.79}
  assert.equal(shares(25000,o,5.01),Math.floor(Math.min(250/0.22,5000/5.01)))   // 998 (cap binds)
  assert.equal(shares(25000,{stop:4.0},5.01),Math.floor(250/1.01))
})

test('play: entry, breakeven, target and time exit; worst case without prints', () => {
  const slip=()=>0,o=arm(bars,3,ctx)
  const t=play(bars,3,o,{slip})                                  // bar 4 fills at 5.01, bar 6 reaches 5.45? no (5.4)
  assert.equal(t.fill,5.01);assert.equal(t.how,'data-end')
  const win=[...bars.slice(0,6),B(5.15,5.5,5.1,5.45)]
  assert.equal(play(win,3,o,{slip}).how,'target')
  // breakeven: bar 4 reaches 5.23 (1R = 0.22) -> stop moves to the fill; bar 5 trades down to 5.0
  const be=[...bars.slice(0,4),B(4.92,5.25,4.9,5.2),B(5.2,5.21,4.98,5.0)]
  const r=play(be,3,o,{slip});assert.equal(r.how,'stop');assert.equal(r.exit,5.01)
  // stop and target in one bar: worst case is the stop; prints can say the target came first
  const both=[...bars.slice(0,5),B(5.08,5.5,4.7,5.0)]
  assert.equal(play(both,3,o,{slip}).how,'stop')
  assert.equal(play(both,3,o,{slip,prints:i=>i===5?[5.08,5.5,4.7,5.0]:null}).how,'target')
  // gap through the limit: no fill
  assert.equal(play([...bars.slice(0,4),B(5.1,5.2,5.05,5.1)],3,o,{slip}),null)
  // time exit at 11:30
  const flat=[...bars.slice(0,5),...Array.from({length:130},()=>B(5.1,5.12,5.05,5.1))]
  const te=play(flat,3,o,{slip});assert.equal(te.how,'time');assert.equal(te.exitBar,P.exitBar)
  assert.equal(firstHit([5,4.7,5.5],[{name:'stop',px:4.79,dir:-1},{name:'target',px:5.45,dir:1}]),'stop')
})

test('daily limits: 3 trades, 2 losses, 2% loss, one trade per stock', () => {
  const d=new Day(25000)
  assert.equal(d.canTrade('A'),true);d.record('A',-100)
  assert.equal(d.canTrade('A'),false);assert.equal(d.canTrade('B'),true)
  d.record('B',-100);assert.equal(d.canTrade('C'),false)          // two losses
  const e=new Day(25000);e.record('A',-600);assert.equal(e.canTrade('B'),false)   // −2.4%
  const f=new Day(25000);f.record('A',10);f.record('B',10);f.record('C',10);assert.equal(f.canTrade('D'),false)
})
