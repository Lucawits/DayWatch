import test from 'node:test'
import assert from 'node:assert/strict'
import {rowsOf,F} from './data.mjs'
import {picks,short,hedge,ssr,auctionPrint,GRID,SIZE} from './auction.mjs'

test('rows use only prior days; target is that day open to close; liquidity and price filters',()=>{
  const n=25,d=Array.from({length:n},(_,i)=>new Date(Date.UTC(2024,0,2+i)).toISOString().slice(0,10))
  const x={d,o:Array(n).fill(10),c:Array(n).fill(10),v:Array(n).fill(3e6),ao:Array(n).fill(10),ac:Array(n).fill(10)}
  x.c[22]=11;x.ac[22]=11;x.v[22]=9e6;x.o[23]=11.5;x.c[23]=11
  const r=rowsOf(x),row=r.find(z=>z[0]===d[23])
  assert.equal(r.length,4);assert.equal(row.length,F.length-1)
  const [,px,dv,r1,,,oc1,vr,,y,o,c]=row
  assert.equal(px,11);assert.ok(Math.abs(r1-.1)<1e-9);assert.ok(Math.abs(oc1-.1)<1e-9);assert.ok(vr>2.5&&vr<3.1)
  assert.ok(Math.abs(y-(11/11.5-1))<1e-9);assert.equal(o,11.5);assert.equal(c,11);assert.ok(dv>=2e7)
  assert.equal(rowsOf({...x,v:Array(n).fill(1e5)}).length,0,'illiquid')
  assert.equal(rowsOf(x,{minPx:12}).length,0,'price filter uses the prior close')
})
test('picks filter on volume ratio, prior return and price, rank by attention, keep N',()=>{
  const R={vr:[1,3,2.5,4,5],r1:[.2,.06,.1,-.01,.07],px:[30,30,30,30,10],sym:[0,1,2,3,4]}
  assert.deepEqual(picks(R,0,5,{V:2,X:.05,rank:'r1',N:5,minPx:5}),[2,4,1])
  assert.deepEqual(picks(R,0,5,{V:2,X:.05,rank:'vr',N:2,minPx:20}),[1,2])
  assert.equal(GRID.length,32)
})
test('a short from the open auction to the close auction, with fees; the SPY hedge',()=>{
  const t=short('2024-03-05',100,99);assert.equal(t.qty,SIZE/100);assert.ok(t.net<100&&t.net>97,String(t.net))
  const st=short('2024-03-05',100,99,{stress:1});assert.ok(st.net<t.net);assert.equal(st.o,99.95)
  const h=hedge('2024-03-05',10000,500,501);assert.equal(h.qty,20);assert.ok(h.net<20&&h.net>17)
})
test('Rule 201 and the opening-auction print',()=>{
  const days=['2024-01-02','2024-01-03','2024-01-04'],L={'A|2024-01-02':[9,10],'A|2024-01-03':[8.9,10.5],'B|2024-01-02':[9,10],'B|2024-01-03':[9.1,10.5]}
  assert.equal(ssr(L,'A',days,2),true);assert.equal(ssr(L,'B',days,2),false);assert.equal(ssr(L,'C',days,2),false)
  const p=auctionPrint([{p:10.1,s:1,c:['@','Q'],x:'P'},{p:10,s:50000,c:['@','O','X'],x:'Q'},{p:10.2,s:90000,c:['@'],x:'Q'}])
  assert.equal(p.p,10);assert.equal(auctionPrint([{p:1,s:5,c:['@']}]),null)
})
