import test from 'node:test'
import assert from 'node:assert/strict'
import {GRID,CASES,entries,vwap,putDelta,decide,trade,realizedVol,pick,verdict,describe,betaToSpy,simulate,MIN_TRADES} from './options.mjs'
import {bsPrice} from '../quant/numerics.mjs'

const near=(a,b,tol,msg)=>assert.ok(Math.abs(a-b)<=tol,`${msg??''} ${a} vs ${b}`)
const S=(date,close='16:00')=>({date,close})
// Mon 2024-02-05 .. Fri 2024-02-16, with an early close on Fri 2024-02-09 (made up for the test)
const cal=[S('2024-02-01'),S('2024-02-02'),S('2024-02-05'),S('2024-02-06'),S('2024-02-07'),S('2024-02-08'),S('2024-02-09','13:00'),
  S('2024-02-12'),S('2024-02-13'),S('2024-02-14'),S('2024-02-15'),S('2024-02-16'),S('2024-02-20'),S('2024-02-21'),S('2024-02-22'),S('2024-02-23'),S('2024-02-26')]

test('eight candidates, as pre-registered',()=>{
  assert.deepEqual(GRID.map(g=>g.id),['1d-d10-always','1d-d10-premium','1d-d25-always','1d-d25-premium','5d-d10-always','5d-d10-premium','5d-d25-always','5d-d25-premium'])
  assert.deepEqual(CASES,{base:{slip:.01,fee:.70,itm:0},stress:{slip:.03,fee:1,itm:1}})
})
test('schedule: 1d every full session; 5d from each week\'s last session to the next; no early-close entries; expiry in window',()=>{
  const d1=entries(cal,'1d',['2024-02-05','2024-02-13'])
  assert.deepEqual(d1.map(e=>e.entry+'>'+e.expiry),['2024-02-05>2024-02-06','2024-02-06>2024-02-07','2024-02-07>2024-02-08','2024-02-08>2024-02-09','2024-02-12>2024-02-13'])
  assert.equal(d1[3].expiryClose,'13:00','an early-close expiry settles at 13:00');assert.equal(d1[0].prev,'2024-02-02')
  const d5=entries(cal,'5d',['2024-02-01','2024-02-26'])
  assert.deepEqual(d5.map(e=>e.entry+'>'+e.expiry),['2024-02-02>2024-02-09','2024-02-16>2024-02-23'],'02-09 is an early close: no entry that week')
})
test('VWAP of the window; put delta matches a finite difference of Black-Scholes',()=>{
  const t0=1e12,b=[[t0,10,1],[t0+6e4,30,2],[t0+12e4,5,9]];near(vwap(b,t0,t0+6e4),1.75,1e-12);assert.equal(vwap(b,t0+3e5,t0+4e5),null);assert.equal(vwap(undefined,0,1),null)
  const o={S:500,K:490,T:5/365,r:.05,q:0,type:'put'},h=.01,fd=(bsPrice({...o,S:500+h,sigma:.18})-bsPrice({...o,S:500-h,sigma:.18}))/(2*h)
  near(putDelta(500,490,5/365,.05,.18),fd,1e-6)
})
// a synthetic chain priced by Black-Scholes at a skewed volatility, traded in both windows
function chain({S=500,T=5/365,r=.05,strikes,gap=[]}){const dec=[1e12,1e12+9*6e4],fill=[1e12+10*6e4,1e12+19*6e4],bars={},contracts=[]
  for(const K of strikes){const sym='P'+K;contracts.push({symbol:sym,K});if(gap.includes(K))continue
    const px=bsPrice({S,K,T,r,sigma:.15+.8*(1-K/S),type:'put'});bars[sym]=[[dec[0]+6e4,10,px],[fill[0]+6e4,10,px]]}
  return {S,T,r,contracts,bars,dec,fill}}
test('decide: short leg closest to the target delta; long leg the nearest listed strike at or below short - W',()=>{
  const c=chain({strikes:Array.from({length:91},(_,i)=>410+i)})
  for(const target of [.10,.25]){const d=decide({S:c.S,r:c.r,T:c.T,contracts:c.contracts,bars:c.bars,win:c.dec,target})
    const all=c.contracts.filter(x=>x.K>=425).map(x=>{const iv=.15+.8*(1-x.K/c.S);return {K:x.K,e:Math.abs(Math.abs(putDelta(c.S,x.K,c.T,c.r,iv))-target)}})
    assert.equal(d.short.K,all.reduce((a,b)=>b.e<a.e?b:a).K,'target '+target);assert.equal(d.W,5);assert.equal(d.long.K,d.short.K-5)}
  const missing=chain({strikes:[480,481,482,483,484,485,486,487,488,489,490,491,492,493,494,495,496,497,498,499,500].filter(k=>k!==487)})
  const m=decide({S:missing.S,r:missing.r,T:missing.T,contracts:missing.contracts,bars:missing.bars,win:missing.dec,target:.25})
  if(m.short.K-5===487)assert.equal(m.long.K,486,'strike gap: the next one down')
  assert.equal(decide({S:500,r:.05,T:.01,contracts:[{symbol:'X',K:495}],bars:{},win:[0,1],target:.1}).skip,'no short-leg candidate traded')
  const only=chain({strikes:[498,499]});assert.equal(decide({S:only.S,r:only.r,T:only.T,contracts:only.contracts,bars:only.bars,win:only.dec,target:.25}).skip,'no long strike listed')
})
test('trade: credit, size, fees and settlement in each region; skips and misses',()=>{
  const short={symbol:'s',K:495},long={symbol:'l',K:490},bars={s:[[5,10,1.50]],l:[[5,10,.40]]},win=[0,10]
  const b=cse=>settle=>trade({short,long,bars,win,settle,cse})
  // base: credit 1.50-.01-(.40+.01)=1.08; n=floor(2000/(100*(5-1.08)))=5; fees 2*5*.70=7
  const above=b(CASES.base)(500);assert.equal(above.n,5);near(above.credit,1.08,1e-9);assert.equal(above.net,money(100*5*1.08-7))
  const mid=b(CASES.base)(493);assert.equal(mid.net,money(100*5*(1.08-2)-7))
  const below=b(CASES.base)(480);assert.equal(below.net,money(100*5*(1.08-5)-7),'max loss');assert.ok(below.net>=-2000-7)
  // stress: credit 1.50-.03-.43=1.04; n=floor(2000/396)=5; fees 2*5*1 + 5*1*(both in the money)
  const sb=b(CASES.stress)(480);near(sb.credit,1.04,1e-9);assert.equal(sb.fees,20);assert.equal(b(CASES.stress)(493).fees,15);assert.equal(b(CASES.stress)(500).fees,10)
  assert.equal(trade({short,long,bars:{s:[[5,10,.45]],l:[[5,10,.40]]},win,settle:500,cse:CASES.base}).skip,'credit at or below $0.05')
  assert.equal(trade({short,long,bars:{s:[[5,10,1.5]]},win,settle:500,cse:CASES.base}).missed,'a leg did not trade in the fill window')
  assert.equal(trade({short,long:{symbol:'l',K:494},bars:{s:[[5,10,1.5]],l:[[5,10,.1]]},win,settle:500,cse:CASES.base}).skip,'credit at or above the width')
})
const money=x=>Math.round(x*100)/100
test('realized volatility in points; selection and verdict as pre-registered',()=>{
  const closes=[['a',100]];for(let i=1;i<=30;i++)closes.push([String(i),closes.at(-1)[1]*(i%2?1.01:1/1.01)])
  near(realizedVol(closes,30),Math.sqrt(21/20*252)*Math.log(1.01)*100,.5);assert.equal(realizedVol(closes,10),null)
  const res=Object.fromEntries(GRID.map(g=>[g.id,{base:{trades:100,net:1},stress:{net:-1}}]))
  assert.equal(pick(res),null,'none positive at stress: fail in development')
  res['5d-d10-always']={base:{trades:MIN_TRADES,net:50},stress:{net:1}};res['1d-d25-always']={base:{trades:300,net:80},stress:{net:2}};res['1d-d10-always']={base:{trades:59,net:999},stress:{net:9}}
  assert.equal(pick(res),'1d-d25-always','highest base net among qualifiers; 59 trades does not qualify')
  const q={'2025Q3':1,'2025Q4':1,'2026Q1':-1,'2026Q2':1,'2026Q3':1,'2026Q4':-1}
  assert.equal(verdict({net:10,ci99:[1,20],dd:.1,quarters:q},{net:1}).all,true)
  assert.equal(verdict({net:10,ci99:[-1,20],dd:.1,quarters:q},{net:1}).all,false)
  assert.equal(verdict({net:10,ci99:[1,20],dd:.1,quarters:{...q,'2026Q2':-1}},{net:1}).positiveQuarters,3)
  assert.equal(verdict({net:10,ci99:[1,20],dd:.16,quarters:q},{net:1}).drawdown,false)
})
test('describe and beta to SPY on a synthetic book',()=>{
  const trades=[{entry:'2025-07-01',expiry:'2025-07-02',net:100,credit:1,n:2,fees:3,K:[1,0],settle:2},{entry:'2025-10-01',expiry:'2025-10-02',net:-50,credit:1,n:2,fees:3,K:[1,0],settle:0}]
  const d=describe({trades,skips:{x:1}});assert.equal(d.trades,2);assert.equal(d.net,50);assert.deepEqual(d.quarters,{'2025Q3':100,'2025Q4':-50});assert.equal(d.worst.net,-50)
  const closes=[];let p=100;for(let i=0;i<300;i++){const dt=new Date(Date.UTC(2025,6,1)+i*864e5).toISOString().slice(0,10);p*=1+(i%3-1)*.01;closes.push([dt,p])}
  const book=closes.slice(1).map(([dt],i)=>({expiry:dt,net:1000*(closes[i+1][1]/closes[i][1]-1)*100+5}))
  const f=betaToSpy(book,closes,['2025-07-01','2026-12-31']);near(f.beta,1,1e-9);near(f.alphaPerYear,5*252,1e-6)
})
test('simulate: an entry whose day has no option bars at all is reported as an Alpaca gap, not as no trades',()=>{
  const I={sessions:cal,D:{spot:{'2024-02-05':500},jobs:{'2024-02-05|2024-02-06':{contracts:[{symbol:'P495',K:495}],bars:{}}}},settle:new Map([['2024-02-06',500]]),premium:()=>true,rate:()=>.05}
  const r=simulate(I,GRID[0],CASES.base,['2024-02-05','2024-02-06']);assert.equal(r.trades.length,0);assert.deepEqual(Object.keys(r.skips),['no option bars at all that day (an Alpaca gap; its trades exist)'])
  assert.throws(()=>simulate(I,GRID[0],CASES.base,['2024-02-05','2024-02-07']),/missing data/,'a pair never downloaded is an error, not a skip')
})
