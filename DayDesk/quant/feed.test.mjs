import test from 'node:test'
import assert from 'node:assert/strict'
import { easternDate,easternTime,parseCalendar,fetchCalendar,normalizeMessage,streamMarket } from './feed.mjs'

test('US Eastern timezone: winter, summer and date boundary',()=>{
  assert.equal(easternTime('2026-12-18','09:30'),Date.parse('2026-12-18T14:30:00Z'))
  assert.equal(easternTime('2026-07-01','09:30'),Date.parse('2026-07-01T13:30:00Z'))
  assert.equal(easternDate(Date.parse('2026-07-01T03:59:00Z')),'2026-06-30')
  assert.throws(()=>easternTime('2026-02-31','09:30'))
})
test('calendar honors early close and returns null on non-trading day',()=>{
  const s=parseCalendar([{date:'2026-11-27',open:'09:30',close:'13:00'}],'2026-11-27')
  assert.equal(s.close-s.open,3.5*60*60_000);assert.equal(parseCalendar([],'2026-12-25'),null)
  assert.throws(()=>parseCalendar([{date:'2026-11-28',open:'09:30',close:'13:00'}],'2026-11-27'))
})
test('calendar call is read-only, fixed paper endpoint, no redirect',async()=>{
  const fakeFetch=async(url,options)=>{
    assert.equal(url.origin,'https://paper-api.alpaca.markets');assert.equal(url.pathname,'/v2/calendar')
    assert.equal(url.searchParams.get('start'),'2026-11-27');assert.equal(options.redirect,'error')
    assert.ok(!options.method||options.method==='GET');assert.equal(options.headers['APCA-API-KEY-ID'],'test-key')
    return {ok:true,json:async()=>[{date:'2026-11-27',open:'09:30',close:'13:00'}]}
  }
  assert.ok(await fetchCalendar({key:'test-key',secret:'test-secret',date:'2026-11-27',fetchImpl:fakeFetch}))
})
test('normalization preserves quote sizes conservatively and timestamps',()=>{
  const t='2026-12-18T15:01:00.123456789Z'
  assert.deepEqual(normalizeMessage({T:'q',S:'AAA',bp:10,ap:10.01,bs:1,as:2,t}),{type:'quote',symbol:'AAA',ts:Date.parse(t),bid:10,ask:10.01,bidSize:1,askSize:2})
  assert.equal(normalizeMessage({T:'b',S:'AAA',o:10,h:11,l:9,c:10,v:100,t}).volume,100)
  assert.equal(normalizeMessage({T:'u'}),null);assert.throws(()=>normalizeMessage({T:'q',t:'bad'}))
})

class FakeSocket extends EventTarget {
  static last
  constructor(url){super();this.url=url;this.sent=[];this.closed=false;FakeSocket.last=this}
  send(data){this.sent.push(JSON.parse(data))}
  close(){this.closed=true;this.dispatchEvent(new Event('close'))}
  message(...messages){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(messages)}))}
}
const opts={key:'test-key',secret:'test-secret',symbols:['AAA'],WebSocketImpl:FakeSocket}
test('stream authenticates, confirms subscription, forwards only requested symbols, aborts cleanly',async()=>{
  const stop=new AbortController(),events=[], now=Date.parse('2026-12-18T15:01:00Z')
  let ready=false
  const p=streamMarket({...opts,signal:stop.signal,now:()=>now,onEvent:(e,t)=>events.push([e,t]),onReady:()=>ready=true})
  const ws=FakeSocket.last;assert.equal(ws.url,'wss://stream.data.alpaca.markets/v2/iex')
  ws.message({T:'success',msg:'connected'});assert.deepEqual(ws.sent[0],{action:'auth',key:'test-key',secret:'test-secret'})
  ws.message({T:'success',msg:'authenticated'});assert.deepEqual(ws.sent[1],{action:'subscribe',bars:['AAA'],quotes:['AAA']})
  ws.message({T:'subscription',bars:['AAA'],quotes:['AAA']});assert.equal(ready,true)
  ws.message({T:'q',S:'AAA',bp:10,ap:10.01,bs:2,as:3,t:new Date(now).toISOString()}, {T:'q',S:'BBB',bp:10,ap:10.01,bs:2,as:3,t:new Date(now).toISOString()})
  assert.equal(events.length,1);assert.equal(events[0][1],now)
  stop.abort();await p;assert.equal(ws.closed,true)
})
test('partial subscription and unexpected disconnect fail closed',async()=>{
  const p=streamMarket({...opts,onEvent:()=>assert.fail('no event expected')});let ws=FakeSocket.last
  ws.message({T:'success',msg:'connected'});ws.message({T:'success',msg:'authenticated'});ws.message({T:'subscription',bars:['AAA'],quotes:[]})
  await assert.rejects(p,/protocol/);assert.equal(ws.closed,true)
  const p2=streamMarket({...opts,onEvent:()=>{}});ws=FakeSocket.last;ws.close();await assert.rejects(p2,/disconnected/)
})
test('rejects delayed feed and never silently falls back to it',async()=>{
  await assert.rejects(streamMarket({...opts,feed:'delayed_sip',onEvent:()=>{}}),/real-time/)
})
