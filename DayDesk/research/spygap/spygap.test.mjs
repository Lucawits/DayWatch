import test from 'node:test'
import assert from 'node:assert/strict'
import {day,run,GRID,CASES,pick,verdict,devSeries} from './spygap.mjs'

const long={t:.005,side:'long'},both={t:.005,side:'both'}
test('fade: buy a gap down, short a gap up (two-sided only), exit at the close; no trade inside the band',()=>{
  const t=day('2024-03-15',{c:500},{o:497,c:499},0,long,CASES.base)
  assert.equal(t.side,'long');assert.equal(t.entry,+(497*1.0001).toFixed(4));assert.equal(t.exit,499);assert.equal(t.qty,201)
  assert.ok(t.net<201*(499-497*1.0001)&&t.net>201*(499-497*1.0001)-6)
  assert.equal(day('2024-03-15',{c:500},{o:503,c:501},0,long,CASES.base),null)
  const s=day('2024-03-15',{c:500},{o:503,c:501},0,both,CASES.stress);assert.equal(s.side,'short');assert.equal(s.entry,+(503*(1-3e-4)).toFixed(4));assert.equal(s.exit,+(501*1.0002).toFixed(4))
  assert.equal(day('2024-03-15',{c:500},{o:498,c:499},0,long,CASES.base),null,'a 0.4% gap is inside a 0.5% band')
})
test('an ex-dividend open drop is not a gap',()=>{
  assert.equal(day('2024-03-15',{c:500},{o:497.5,c:499},1.8,long,CASES.base),null)
  assert.ok(day('2024-03-15',{c:500},{o:497.5,c:499},0,long,CASES.base))
})
test('run uses the prior session close and the period bounds',()=>{
  const s={px:new Map([['2024-01-02',{o:100,c:100}],['2024-01-03',{o:99,c:99.5}],['2024-01-04',{o:98,c:99}]]),div:new Map()}
  const tr=run(s,['2024-01-03','2024-01-03'],long,CASES.base);assert.equal(tr.length,1);assert.equal(tr[0].d,'2024-01-03')
  assert.equal(run(s,['2024-01-01','2024-12-31'],long,CASES.base).length,2)
})
test('grid of 6; selection needs 100 trades and stress > 0; verdict uses the 99% interval',()=>{
  assert.equal(GRID.length,6);assert.equal(new Set(GRID.map(g=>g.id)).size,6)
  const r=(n,b,s)=>({base:{n,net:b},stress:{net:s}})
  assert.equal(pick({a:r(99,9,9),b:r(150,5,1),c:r(400,7,-1),d:r(120,6,2)}),'d');assert.equal(pick({a:r(99,9,9)}),null)
  const years=Object.fromEntries(Array.from({length:20},(_,i)=>[String(2007+i),i<14?1:-1]))
  assert.equal(verdict({net:5,ci99:[1,9],years,dd:.1},{net:1}).all,true)
  assert.equal(verdict({net:5,ci99:[-1,9],years,dd:.1},{net:1}).all,false)
})
test('development series stops at 2006-12-29 and keys dividends by ex-date',()=>{
  const ts=d=>Date.parse(d+'T14:30:00Z')/1000
  const s=devSeries({timestamp:[ts('2006-12-29'),ts('2007-01-03')],indicators:{quote:[{open:[1,2],close:[1,2]}]},events:{dividends:{x:{date:ts('2006-12-15'),amount:.8}}}})
  assert.deepEqual([...s.px.keys()],['2006-12-29']);assert.equal(s.div.get('2006-12-15'),.8)
})
