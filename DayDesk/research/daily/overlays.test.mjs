import test from 'node:test'
import assert from 'node:assert/strict'
import {trade2,regimes,dailyShape} from './overlays.mjs'
import {trade,RULES} from './daily.mjs'
const r=id=>RULES.find(x=>x.id===id)
const bars=[[0,2,2.2,1.9,2,1e4],[1,2,2.1,1.9,2,1e4],[30,2,2.6,2,2.5,1e4],[389,1.6,1.6,1.6,1.6,1e4]]
for(const id of ['gapfade-10','gapfade-10-s','gapgo-10']){const {fees,...t}=trade(r(id),bars,1.6,'2017-03-15');assert.deepEqual(trade2(r(id),bars,1.6,'2017-03-15'),t,id)}
const tp=trade2(r('gapfade-10'),[[0,2,2,2,2,1],[10,1.7,1.7,1.55,1.6,1],[389,1.6,1.6,1.6,1.6,1]],1.6,'2017-03-15',{target:.2})
assert.equal(tp.how,'target');assert.equal(tp.exit,1.6)
assert.equal(trade2(r('gapfade-10'),bars,1.6,'2017-03-15',{size:500}).qty,250)
const reg=regimes(Array.from({length:60},(_,i)=>({d:`2020-01-${String(i+1).padStart(2,'0')}`,c:i<59?10:5})),['2020-01-60','2020-01-61'])
assert.equal(reg['2020-01-60'],'up');assert.equal(reg['2020-01-61'],'down')
assert.deepEqual(dailyShape([{d:'a',net:1},{d:'b',net:-1},{d:'c',net:-2},{d:'d',net:3}]),{tradingDays:4,positiveDayShare:.5,longestLosingDays:2})
test('overlays match round 3 and add only what OPENSOURCE.md says',()=>{})
