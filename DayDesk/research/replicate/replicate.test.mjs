import test from 'node:test'
import assert from 'node:assert/strict'
import {staleShare,verdict,FUNDS,SLOT,COSTS,YEARS} from './replicate.mjs'

test('17 funds, $5,882 slots, thin-fund costs, 18 of 26 years',()=>{
  assert.equal(FUNDS.length,17);assert.equal(new Set(FUNDS).size,17);assert.ok(Math.abs(SLOT-5882.35)<.01)
  assert.deepEqual(COSTS,{swing:{base:2e-4,stress:1e-3},trend:{base:0,stress:1e-3}});assert.equal(YEARS,18)
})
test('a stale open equals the prior close; only sessions from 2001 count',()=>{
  const s={d:['2000-12-29','2001-01-02','2001-01-03','2001-01-04'],o:[9,10,11,12.5],c:[10,11,12,12]}
  assert.equal(staleShare(s),+(2/3).toFixed(4))
})
test('verdict: each rule on its own, 99% interval, stress, 18 years, drawdown',()=>{
  const years=Object.fromEntries(Array.from({length:26},(_,i)=>[String(2001+i),i<18?1:-1]))
  assert.equal(verdict({net:1,ci99:[1,2],years,dd:.2},{net:1}).all,true)
  assert.equal(verdict({net:1,ci99:[1,2],years:{...years,2001:-1},dd:.2},{net:1}).all,false,'17 of 26')
  assert.equal(verdict({net:1,ci99:[1,2],years,dd:.3},{net:1}).all,false)
})
