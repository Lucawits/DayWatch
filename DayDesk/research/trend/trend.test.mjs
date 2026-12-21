import test from 'node:test'
import assert from 'node:assert/strict'
import {monthEnds,signal,simulate,verdict,ASSETS} from './trend.mjs'

test('month-ends and the 10-month signal (inclusive mean, null before 10 month-ends)',()=>{
  assert.deepEqual(monthEnds(['2024-01-30','2024-01-31','2024-02-28','2024-02-29','2024-03-01']),['2024-01-31','2024-02-29','2024-03-01'])
  const me=Array.from({length:10},(_,i)=>`2024-${String(i+1).padStart(2,'0')}-28`),c=new Map(me.map((d,i)=>[d,i<9?100:111]))
  assert.equal(signal(c,me,8),null);assert.equal(signal(c,me,9),true,'111 > 101.1');c.set(me[9],100);assert.equal(signal(c,me,9),false,'equal to the mean is not above it')
})
test('positions are set at month-end closes and earn the next month; fees on trades; cash otherwise',()=>{
  // 12 month-ends of a rising VTI, other assets flat at 50 (never above their mean)
  const days=[];for(let m=1;m<=12;m++){days.push(`2006-${String(m).padStart(2,'0')}-10`,`2006-${String(m).padStart(2,'0')}-27`)}
  days.push('2007-01-03','2007-01-04')
  const mk=f=>({close:new Map(days.map((d,i)=>[d,f(i)])),div:new Map(),splits:new Set()})
  const S={VTI:mk(i=>100+i),EFA:mk(()=>50),IEF:mk(()=>50),VNQ:mk(()=>50),GSG:mk(()=>50)}
  const r=simulate(S,{from:'2007-01-03',to:'2007-01-04'})
  assert.equal(r.days.length,2);const q=Math.floor(20000/(100+23))
  assert.ok(Math.abs(r.days[0].net-(q*1-1-.03*0-q*3e-5))<0.05,'one day of VTI gain minus the $1 buy commission and CAT')
  assert.equal(r.days[1].net,q*1);assert.equal(r.byAsset.EFA,0)
  const h=simulate(S,{from:'2007-01-03',to:'2007-01-04',rule:'hold'});assert.ok(h.days[0].net<r.days[0].net,'holding pays four more $1 minimums')
})
test('verdict: 99% interval, stress, 14 of 20 years, drawdown',()=>{
  const years=Object.fromEntries(Array.from({length:20},(_,i)=>[String(2007+i),i<14?1:-1]))
  assert.equal(verdict({net:5,ci99:[1,9],years,dd:.2},{net:1}).all,true)
  assert.equal(verdict({net:5,ci99:[1,9],years,dd:.2},{net:-1}).all,false)
  assert.equal(ASSETS.length,5)
})
test('delay diagnostic: +1 trades a session after month end; -1 reads the signal a session early',()=>{
  const days=[];for(let m=1;m<=12;m++){days.push(`2006-${String(m).padStart(2,'0')}-10`,`2006-${String(m).padStart(2,'0')}-27`)}
  days.push('2007-01-03','2007-01-04','2007-01-05')
  const mk=f=>({close:new Map(days.map((d,i)=>[d,f(i)])),div:new Map(),splits:new Set()})
  const S={VTI:mk(i=>100+i),EFA:mk(()=>50),IEF:mk(()=>50),VNQ:mk(()=>50),GSG:mk(()=>50)}
  const late=simulate(S,{from:'2007-01-03',to:'2007-01-05',delay:1}),q=Math.floor(20000/124)
  assert.ok(late.days[0].net<0&&late.days[0].net>-1.1,'bought at the 2007-01-03 close: only the fee that day')
  assert.equal(late.days[1].net,q*1)
  // VTI's last close before month end (2006-12-10, 122) against the 10-month mean: still above, so it is held
  const early=simulate(S,{from:'2007-01-03',to:'2007-01-04',delay:-1})
  assert.equal(early.days[1].net,Math.floor(20000/122)*1,"bought at the 2006-12-10 close")
})
