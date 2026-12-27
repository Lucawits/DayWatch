import test from 'node:test'
import assert from 'node:assert/strict'
import {parseOcc,tbillToContinuous,analyzeExpiry,regress,risk} from './study.mjs'
import {bsPrice,rng,normals,normCdf} from './numerics.mjs'

const near=(a,b,tol,msg)=>assert.ok(Math.abs(a-b)<=tol,`${msg??''} ${a} vs ${b} (tol ${tol})`)
test('OCC symbols and the T-bill rate',()=>{
  assert.deepEqual(parseOcc('SPY270129C00742000'),{root:'SPY',exp:'2027-01-29',type:'call',K:742});assert.deepEqual(parseOcc('SPY261231P00684500'),{root:'SPY',exp:'2026-12-31',type:'put',K:684.5})
  assert.equal(parseOcc('junk'),null);near(tbillToContinuous(4.33),.04413,1e-4)
})
test('an expiry of Black-Scholes quotes: parity forward, every implied vol, the smile at the money',()=>{
  const S=100,r=.04,q=.012,T=.25,smile=k=>.2-.15*k+.4*k*k,F=S*Math.exp((r-q)*T),rows=[]
  for(let K=80;K<=120;K+=2.5)for(const type of ['call','put'])rows.push({K,type,mid:bsPrice({S,K,T,r,q,sigma:smile(Math.log(K/F)),type})})
  const a=analyzeExpiry(rows,{S,r,T});near(a.F,F,1e-9,'forward');near(a.q,q,1e-9,'implied yield')
  for(const p of a.points)near(p.iv,smile(p.k),1e-7,'K'+p.K);near(a.atmIv,.2,2e-4,'ATM from the spline')
  assert.equal(a.iterations.fallbacks.newton,0);assert.ok(a.maxDisagreement<1e-6)
  assert.equal(analyzeExpiry(rows.filter(x=>x.type==='call'),{S,r,T}),null,'no puts: no parity forward')
})
test('regression and bootstrap summaries on synthetic books',()=>{
  const z=normals(rng(3)),f=new Map(),b=new Map()
  for(let i=0;i<3000;i++){const d=new Date(Date.UTC(2010,0,1)+i*864e5).toISOString().slice(0,10),x=z()*.01;f.set(d,x);b.set(d,100000*(.0002+.5*x+z()*.002))}
  const g=regress(b,f);near(g.beta,.5,.01);near(g.alphaPerYear,.0002*252*100000,1500);assert.ok(g.alphaT>3)
  const v=[...b.values()],m=v.reduce((a,c)=>a+c)/v.length,sd=Math.sqrt(v.reduce((a,c)=>a+(c-m)**2,0)/(v.length-1))
  const k=risk(v,{horizons:{year:252},paths:4000});near(k.horizons.year.probLoss,normCdf(-m*Math.sqrt(252)/sd),.03,'P(loss) vs the normal approximation')
  near(k.yearsToProveAtHalfPower,(2.326/(m/sd*Math.sqrt(252)))**2,.05)
})
test('daily total returns skip split days and add dividends; equal weight averages the assets that traded',async()=>{
  const {returnsOf,equalWeight}=await import('./study.mjs')
  const r=returnsOf(['a','b','c','d'],[100,110,55,60.5],new Map([['b',1]]),new Set(['c']))
  near(r.get('b'),.11,1e-12,'dividend');assert.equal(r.has('c'),false);near(r.get('d'),.1,1e-12)
  const e=equalWeight([new Map([['x',.1],['y',.2]]),new Map([['x',.3]])]);near(e.get('x'),.2,1e-12);near(e.get('y'),.2,1e-12)
})
