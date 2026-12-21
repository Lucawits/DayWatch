import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {auctionPrices,night,nights,series,summary,verdict,guardOnce,fees,BOOK} from './overnight.mjs'

test('auction prices: largest opening (O) and closing (6) prints',()=>{
  const a={o:[{c:'O',p:200.53,s:5},{c:'O',p:200.6,s:9},{c:'Q',p:1,s:99}],c:[{c:'6',p:201,s:3},{c:'6',p:201.01,s:30},{c:'M',p:2,s:99}]}
  assert.deepEqual(auctionPrices(a),{o:200.6,c:201.01});assert.deepEqual(auctionPrices({}),{o:null,c:null})
})
test('one night: buy at the close, sell at the next open, 85% of a dividend, IBKR fees',()=>{
  const t=night('2024-03-14',{o:0,c:500},'2024-03-15',{o:501,c:0},1.5)
  const qty=Math.floor(BOOK/500),f=fees('buy',qty,500,Date.parse('2024-03-14T21:00:00Z'))+fees('sell',qty,501,Date.parse('2024-03-15T14:30:00Z'))
  assert.equal(t.qty,200);assert.equal(t.div,255);assert.equal(t.net,Math.round((200*1+255-f)*100)/100)
  assert.ok(f>4.8&&f<4.9,'two $1 commissions plus the SEC fee ($27.80 per $1M in 2024) and TAF')
  const s=night('2024-03-14',{o:0,c:500},'2024-03-15',{o:501,c:0},0,2e-4);assert.equal(s.buy,500.1);assert.equal(s.sell,500.8998)
})
test('series uses Yahoo before 2016 and auctions after, with fallback to the SIP bar; nights skip splits',()=>{
  const ts=d=>Date.parse(d+'T14:30:00Z')/1000
  const raw={yahoo:{timestamp:[ts('2015-12-30'),ts('2015-12-31')],indicators:{quote:[{open:[100,101],close:[100.5,102]}]},events:{dividends:{a:{date:ts('2016-01-04'),amount:1}},splits:{}}},
    auctions:[{d:'2016-01-04',o:[{c:'O',p:103,s:1}],c:[]}],bars:[{t:'2016-01-04T05:00:00Z',o:99,c:104}]}
  const s=series(raw);assert.deepEqual(s.px.get('2016-01-04'),{o:103,c:104,src:'sip'});assert.equal(s.fallback.c,1);assert.equal(s.div.get('2016-01-04'),1)
  const n=nights(s);assert.equal(n.trades.length,2);assert.equal(n.trades[1].d,'2016-01-04');assert.ok(n.trades[1].div>0)
  s.splits.add('2016-01-04');assert.equal(nights(s).skipped,1)
})
test('verdict needs net, CI, stress, 14 positive years and drawdown < 25%; runs once',()=>{
  const years=Object.fromEntries(Array.from({length:20},(_,i)=>[String(2007+i),i<14?1:-1]))
  assert.equal(verdict({net:5,ci95:[1,9],years,dd:.2},{net:1}).all,true)
  assert.equal(verdict({net:5,ci95:[1,9],years:{...years,2007:-1},dd:.2},{net:1}).all,false)
  assert.equal(verdict({net:5,ci95:[1,9],years,dd:.26},{net:1}).all,false)
  const s=summary([{d:'2024-01-02',net:10},{d:'2024-01-03',net:-4},{d:'2025-01-02',net:6}],{boot:100})
  assert.equal(s.net,12);assert.deepEqual(s.years,{2024:6,2025:6});assert.ok(s.ci95[0]<=s.ci95[1])
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'r7-')),f=pathToFileURL(path.join(dir,'r.json'));guardOnce(f);fs.writeFileSync(f,'{}');assert.throws(()=>guardOnce(f),/runs once/)
})
