import test from 'node:test'
import assert from 'node:assert/strict'
import {frozen,sessionWindows,newBook,replaySession,bookStats,evaluate,advance,START} from './forward.mjs'
import {ranked,replay} from '../logistic-timing.mjs'
import {probability} from '../logistic-refit.mjs'
import {sessionFor,tradingDays} from '../../quant/src/calendar.mjs'

// Deterministic synthetic 5-minute tapes: ~$2 stocks with enough dollar volume to pass the liquidity guard.
function rng(seed){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function tape(symbol,days,seed,bump=()=>1){
  const r=rng(seed),bars=[]
  let p=2
  for(const d of days)for(let t=d.open;t<d.close;t+=300000){
    p*=1+(r()-.5)*.01
    const q=p*bump(t)
    bars.push([t/1000,q,q*(1+r()*.004),q*(1-r()*.004),q*(1+(r()-.5)*.004),150000+Math.floor(r()*1e5)])
  }
  for(const b of bars){b[2]=Math.max(b[1],b[2],b[4]);b[3]=Math.min(b[1],b[3],b[4])}
  return {symbol,splits:[],bars}
}
const days=tradingDays('2026-11-02','2026-12-18')
const universe=['AAA','BBB','CCC','DDD','EEE'].map(k=>({k,fold:0}))
const tapes=Object.fromEntries(universe.map(({k},i)=>[k,tape(k,days,i+1)]))
const read=k=>tapes[k]

test('the frozen rule is configuration 88 for all four groups', () => {
  const f=frozen()
  assert.equal(f.books.length,4)
  assert.equal(f.universe.length,1505)
  for(const b of f.books)assert.deepEqual([b.spec.model,b.spec.index,b.spec.entry,b.spec.guard,b.spec.selective],['profit',2,'wide',true,true])
})

test('session-by-session replay equals the published replay over the whole period', () => {
  const {spec,model}=frozen().books[0]
  const loose={...spec,cut:-1} // trade every window so the comparison has many trades
  const priors={},perDay=[]
  for(const d of days)perDay.push(sessionWindows(universe,d,priors,read).map(w=>({...w,rows:w.rows.map(r=>({...r,scores:{profit:probability(model,r)}}))})))
  const late=perDay.slice(15)
  const whole=replay(ranked(late.flat(),loose),loose,{compare:true})
  const b=newBook()
  for(const ws of late)replaySession(ranked(ws,loose),loose,b,{compare:true})
  const s=bookStats(b)
  assert.ok(whole.stats.n>=20,'enough trades to compare: '+whole.stats.n)
  for(const k of ['n','attempts','net','fees','gross','winners','withoutBest','refMissing','hits','scored'])assert.equal(s[k],whole.stats[k],k)
  assert.equal(s.randomNet,whole.stats.randomNet)
  assert.deepEqual(b.trades.map(t=>[t.k,t.at,t.pnl]),whole.trades.map(t=>[t.k,t.at,t.pnl]))
})

test('decisions use only bars before the entry bar', () => {
  const last=days.at(-1),ts=last.open+18*300000
  const future={...tapes,AAA:tape('AAA',days,1,t=>(t>=last.open+17*300000?1.5:1))}
  const w=src=>{const pri={};let out;for(const d of days)out=sessionWindows([{k:'AAA',fold:0}],d,pri,k=>src[k]);return out.find(x=>x.ts===ts)?.rows[0]}
  const a=w(tapes),b=w(future)
  assert.ok(a&&b,'window at bar 18 exists')
  assert.deepEqual(a.x,b.x,'features ignore the bar just before entry and everything after')
  assert.notDeepEqual(a.quotes,b.quotes,'outcomes do use later bars')
})

test('each completed session is processed once; open sessions wait', () => {
  const book=()=>({main:newBook(),stress:newBook()})
  const state={frozenSha256:frozen().hash,lastSession:'2026-12-16',sessions:[],priors:{},books:{A:book(),B:book(),C:book(),D:book()}}
  const during=sessionFor('2026-12-18').open+3600e3
  advance(state,{read:()=>null,now:sessionFor('2026-12-17').open}) // nothing completed yet
  assert.deepEqual(state.sessions,[])
  assert.throws(()=>advance(state,{read:()=>null,now:during}),/No data for 2026-12-17/,'a missing session stops the run instead of being skipped')
  assert.throws(()=>advance({...state,frozenSha256:'x'},{read:()=>null,now:during}),/Frozen files changed/)
})

test('evaluation stays IN PROGRESS before 40 sessions and requires every criterion', () => {
  const book=(net,best)=>({stats:{net,withoutBest:net-best,fees:1,randomNet:-10,halt:null},stress:{net:net-5,halt:null},trades:[]})
  assert.equal(evaluate([book(10,1),book(10,1),book(10,1),book(10,1)],39).verdict,'IN PROGRESS')
  assert.equal(evaluate([book(10,1),book(10,1),book(10,1),book(10,1)],40).verdict,'FAIL','too few trades')
  assert.equal(sessionFor(START).date,START)
})
