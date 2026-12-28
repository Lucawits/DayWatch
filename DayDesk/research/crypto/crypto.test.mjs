import test from 'node:test'
import assert from 'node:assert/strict'
import {COINS,FROM,TO,SLOTS,CASES,seriesOf,swing,trend,hold,combine,verdict} from './crypto.mjs'
import {rsi2,sma} from '../meanrev/meanrev.mjs'

const near=(a,b,tol=1e-6,msg)=>assert.ok(Math.abs(a-b)<=tol,`${msg??''} ${a} vs ${b}`)
const day=(i,from='2020-01-01')=>new Date(Date.parse(from)+i*864e5).toISOString().slice(0,10)
const series=(c,o=c,from)=>({d:c.map((_,i)=>day(i,from)),o,c})

test('frozen settings, as pre-registered',()=>{
  assert.deepEqual(COINS,['BTC-USD','ETH-USD']);assert.equal(FROM,'2015-07-01');assert.equal(TO,'2026-12-26')
  assert.deepEqual(SLOTS,{trend:20000,swing:100000/9});assert.deepEqual(CASES,{base:{fee:.0025,slip:.0005},stress:{fee:.008,slip:.001}})
})
test('series: UTC calendar dates, bad rows dropped, a repeated date keeps the last row',()=>{
  const t=Date.parse('2024-03-01T00:00:00Z')/1000
  const s=seriesOf({timestamp:[t,t+86400,t+2*86400,t+2*86400],indicators:{quote:[{open:[1,null,3,4],close:[1.5,2,3.5,4.5]}]}})
  assert.deepEqual(s,{d:['2024-03-01','2024-03-03'],o:[1,4],c:[1.5,4.5]})
})
test('swing: one trade, entry and exit at the next opens, fractional size, fees per fill; days sum to the trade',()=>{
  // 220 rising days (above the 200-bar mean), two down closes (RSI(2) < 10), then up closes (RSI(2) > 70)
  const c=[];for(let i=0;i<220;i++)c.push(100+i*.1);c.push(c.at(-1)-3,c.at(-1)-6);for(let i=0;i<6;i++)c.push(c.at(-1)+2)
  const o=c.map((x,i)=>i?c[i-1]+.05:x),s=series(c,o),r=rsi2(c)
  const sig=c.findIndex((x,i)=>i>=199&&r[i]<10&&x>sma(c,i,200)),ex=c.findIndex((x,i)=>i>=sig+1&&r[i]>70)
  assert.ok(sig>=220&&ex>sig+1&&ex+1<c.length,'one entry signal on the dip, one exit on the recovery')
  const cse={fee:.0025,slip:.0005},res=swing(s,cse,{from:day(0),to:day(c.length-1)}),slot=SLOTS.swing
  assert.equal(res.trades.length,1);const t=res.trades[0];assert.equal(t.in,day(sig+1));assert.equal(t.out,day(ex+1))
  const q=slot/o[sig+1],pin=o[sig+1]*1.0005,pout=o[ex+1]*.9995,want=q*(pout-pin)-q*pin*.0025-q*pout*.0025
  near(t.net,want,.01);near([...res.days.values()].reduce((a,b)=>a+b,0),want,1e-6,'daily marks add up to the trade')
})
test('trend: holds slot/close after a month-end close above its 10-month mean, resizes monthly, pays fee+slip on the change',()=>{
  // 14 months of daily closes: flat at 100 for 10 months, then 110, then 90 from the 13th
  const d=[],c=[];for(let m=0;m<14;m++){const mm=new Date(Date.UTC(2019,m,1));const n=new Date(Date.UTC(2019,m+1,0)).getUTCDate()
    for(let x=1;x<=n;x++){d.push(new Date(Date.UTC(mm.getUTCFullYear(),mm.getUTCMonth(),x)).toISOString().slice(0,10));c.push(m<10?100:m<12?110:90)}}
  const s={d,o:c,c},cse={fee:.01,slip:0},res=trend(s,cse,{from:'2019-01-01',to:'2020-02-28',slot:1000})
  // month-end k=9 (Oct 2019) close 100 = mean 100: not above, flat. Nov 2019 (k=10): 110 > mean 101: buy 1000/110.
  // Dec 2019: 110 > 102, resize 0. Jan 2020 close 90 < mean: sell all at 90. Feb 2020 is not before `to`.
  const q=1000/110,want=-10+q*(90-110)-q*90*.01
  near([...res.days.values()].reduce((a,b)=>a+b,0),want,1e-9);assert.equal(res.held,2)
  const nov=res.days.get('2019-11-30'),dec1=res.days.get('2019-12-01');near(nov,-10,1e-9);near(dec1,0,1e-9)
})
test('trend: the trade at the month-end before `from` is carried into the first day',()=>{
  const d=[],c=[];for(let i=0;i<400;i++){d.push(day(i,'2019-01-01'));c.push(100+i)}
  const all=trend({d,o:c,c},{fee:.01,slip:0},{from:'2019-01-01',to:day(399,'2019-01-01'),slot:1000}),late=trend({d,o:c,c},{fee:.01,slip:0},{from:'2019-11-01',to:day(399,'2019-01-01'),slot:1000})
  near(late.days.get('2019-11-01'),-10+1000/c[d.indexOf('2019-10-31')]*1,1e-9,'the Oct 31 buy cost plus Nov 1 gain');assert.ok(all.days.size>late.days.size)
})
test('hold, combine and verdict',()=>{
  const s=series([10,11,12],[10,10.5,11.5]),h=hold(s,{fee:.01,slip:0},{from:day(0),to:day(2),slot:100})
  near([...h.values()].reduce((a,b)=>a+b,0),10*(12-10)-1,1e-9)
  assert.deepEqual(combine([new Map([['a',1],['b',2]]),new Map([['b',.005]])]),[{d:'a',net:1},{d:'b',net:2.01}])
  const yrs=n=>Object.fromEntries(Array.from({length:12},(_,i)=>[String(2015+i),i<n?1:-1]))
  assert.equal(verdict({net:1,ci99:[1,2],years:yrs(9),dd:.1},{net:1}).all,true)
  assert.equal(verdict({net:1,ci99:[1,2],years:yrs(8),dd:.1},{net:1}).years,false)
  assert.equal(verdict({net:1,ci99:[-1,2],years:yrs(12),dd:.1},{net:1}).all,false)
  assert.equal(verdict({net:1,ci99:[1,2],years:yrs(12),dd:.1},{net:-1}).all,false)
  assert.equal(verdict({net:1,ci99:[1,2],years:yrs(12),dd:.25},{net:1}).drawdown,false)
})
