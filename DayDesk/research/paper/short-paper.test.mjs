import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {dayScan,slots,paper,sweep,bookFrom,realisticNet,RULE,PAPER_HOST} from './short-paper.mjs'
import {scan,cache} from '../search/search.mjs'
import {tradingDays,sessionFor} from '../../quant/src/calendar.mjs'

// Synthetic 5-minute tapes for June 2027 with planted 15%+ spikes on some days.
function rng(seed){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function tape(seed,days,plant=true){
  const r=rng(seed),out=[]
  for(const [di,d] of days.entries()){
    let p=2+r()
    const spikeAt=plant&&di>=11&&di%3===seed%3?20+Math.floor(r()*30):-1
    for(let t=d.open,i=0;t<d.close;t+=300000,i++){
      const jump=i>spikeAt-6&&i<=spikeAt&&spikeAt>0?1.035:1
      const o=p;p*=jump*(1+(r()-.5)*.004)
      const v=Math.floor((spikeAt>0&&i>spikeAt-6&&i<=spikeAt?8:1)*(40000+r()*20000))
      out.push([t/1000,+o.toFixed(4),+(Math.max(o,p)*1.002).toFixed(4),+(Math.min(o,p)*.998).toFixed(4),+p.toFixed(4),v])
    }
  }
  return out
}

test('the live rule check finds exactly the signals the backtest scan finds', () => {
  const days=tradingDays('2027-06-01','2027-06-30'),month='2027-06',file=new URL(month+'.json',cache)
  assert.ok(!fs.existsSync(file),'no real data for this month')
  const raw=Object.fromEntries(['AAA','BBB','CCC'].map((k,i)=>[k,tape(i+1,days)]))
  fs.writeFileSync(file,JSON.stringify(raw))
  try{
    const expected=[]
    scan([month],{from:days[11].date,to:days.at(-1).date,universe:Object.keys(raw),rs:[RULE],onSignal:(r,{k,day,j})=>expected.push([k,day.date,j])})
    const got=[]
    for(const k of Object.keys(raw)){
      const h=new Map()
      for(const d of days){
        const s=dayScan(k,slots(raw[k],d),h,{date:d.date,n:(d.close-d.open)/300000,trading:d.date>=days[11].date})
        if(s)got.push([k,d.date,s.j])
      }
    }
    const key=x=>x.join('|')
    assert.ok(expected.length>=5,'planted spikes produce signals: '+expected.length)
    assert.deepEqual(got.map(key).sort(),expected.map(key).sort())
  }finally{fs.rmSync(file)}
})

test('the trading client refuses any host but the Alpaca paper API', () => {
  assert.throws(()=>paper(fetch,'https://api.alpaca.markets'),/non-paper/)
  assert.doesNotThrow(()=>paper(fetch,'https://'+PAPER_HOST))
})

test('a sweep confirms the signal on consolidated bars, checks borrow, shorts and journals the fill', async () => {
  const days=tradingDays('2027-05-03','2027-06-30'),day=days.at(-1),n=78,J=40
  const list=tape(1,days,false).filter(b=>b[0]*1000>=day.open)
  // force a spike ending at bar J on the last day
  for(let i=J-5;i<=J;i++)list[i][5]*=10 // heavy volume through the window
  list[J][4]=+(list[J][1]*1.2).toFixed(4);list[J][2]=list[J][4] // the 15%+ rise completes at bar J
  const hist=new Map([['AAA',new Map(Array.from({length:n},(_,j)=>[j,Array(10).fill(300000)]))]])
  const fetchImpl=async u=>{
    u=new URL(u)
    if(u.hostname==='data.alpaca.markets')return new Response(JSON.stringify({bars:{AAA:list.slice(J-6,J+1).map(b=>({t:new Date(b[0]*1000).toISOString(),o:b[1],h:b[2],l:b[3],c:b[4],v:b[5]}))},next_page_token:null}))
    const q={open:list.map(b=>b[1]),high:list.map(b=>b[2]),low:list.map(b=>b[3]),close:list.map(b=>b[4]),volume:list.map(b=>b[5])}
    return new Response(JSON.stringify({chart:{result:[{meta:{symbol:'AAA'},timestamp:list.map(b=>b[0]),indicators:{quote:[q]}}]}}))
  }
  const orders=[]
  const api={asset:async()=>({ok:true,data:{shortable:true,easy_to_borrow:true}}),
    submit:async o=>{orders.push(o);return {ok:true,data:{id:'o1'}}},
    order:async()=>({ok:true,data:{status:'filled',filled_qty:'100',filled_avg_price:'3.10',filled_at:new Date(day.open+(J+1)*300000+30e3).toISOString()}})}
  const rows=[],journal={rows,add:r=>rows.push(r)}
  await sweep({J,day,n,date:day.date,symbols:['AAA'],hist,api,fetchImpl,journal})
  const sig=rows.find(r=>r.type==='signal')
  assert.ok(sig,'signal journaled: '+JSON.stringify(rows.map(r=>r.type)))
  assert.equal(sig.shortable,true)
  assert.equal(orders[0].side,'sell')
  assert.equal(orders[0].client_order_id,`f15-${day.date}-AAA`,'one order per stock per day')
  const book=bookFrom(rows)
  assert.equal(book.open.get('AAA').coverAt,day.open+(J+1)*300000+3600e3,'cover 60 minutes after the entry bar opens')
})

test('realistic net charges commissions, sell fees, borrow and the locate cost', () => {
  const t=sessionFor('2026-03-02').open
  const pnl=realisticNet(300,3,3,t,t+3600e3)
  assert.ok(pnl<=-(1+1+300*.02),'flat trade loses at least two minimum commissions and the locate: '+pnl)
})
