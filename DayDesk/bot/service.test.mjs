import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {EventEmitter} from 'node:events'
import {BotService,BROKERS,nextRebalance} from './service.mjs'
import {speech} from '../bot.js'

const keysFile=new URL('../.automation/broker.json',import.meta.url)
function withoutKeys(fn){
  const saved=fs.existsSync(keysFile)?fs.readFileSync(keysFile):null
  return async()=>{try{if(saved)fs.rmSync(keysFile);await fn()}finally{if(saved)fs.writeFileSync(keysFile,saved,{mode:0o600});else fs.rmSync(keysFile,{force:true})}}
}
const ok=data=>({ok:true,status:200,json:async()=>data})

test('keys are checked against Alpaca paper only, stored privately and never returned',withoutKeys(async()=>{
  const calls=[]
  const bot=new BotService({fetchImpl:async(url,o)=>{calls.push([String(url),o]);return ok({equity:'100000',last_equity:'100000',shorting_enabled:true})},now:()=>Date.parse('2026-12-21T15:00:00Z')})
  await assert.rejects(bot.saveKeys({key:'AKLIVE123456789012',secret:'x'.repeat(40)}),/paper key/)
  const r=await bot.saveKeys({key:'PKTEST1234567890ABCD',secret:'s'.repeat(40)})
  assert.equal(r.equity,100000)
  assert.ok(calls.every(([u])=>new URL(u).hostname==='paper-api.alpaca.markets'))
  assert.equal(fs.statSync(keysFile).mode&0o777,0o600)
  const s=await bot.state()
  assert.deepEqual(s.keys,{saved:true,ends:'ABCD'})
  assert.ok(!JSON.stringify(s).includes('s'.repeat(40))&&!JSON.stringify(s).includes('PKTEST1234567890ABCD'))
}))

test('start runs the paper runner until the close; stop kills it and closes paper positions',withoutKeys(async()=>{
  const calls=[]
  const spawned=[]
  const bot=new BotService({now:()=>Date.parse('2026-12-21T14:20:00Z'),cloud:()=>[],
    fetchImpl:async(url,o)=>{const u=String(url);calls.push([u,o?.method??'GET'])
      if(u.includes('/v2/orders?status=open'))return ok([{id:'a',client_order_id:'g40c-2026-12-21-ABC'},{id:'b',client_order_id:'tr-2026-12-21-VNQ'},{id:'c',client_order_id:'mr-2026-12-21-XLK'}])
      if(u.endsWith('/v2/positions')&&o?.method!=='DELETE')return ok([{symbol:'ABC',qty:'-10'},{symbol:'VNQ',qty:'207'},{symbol:'XLE',qty:'180'}])
      return ok(o?.method==='DELETE'?{}:{equity:'1'})},sleep:async()=>{},
    spawnImpl:(cmd,args,opts)=>{spawned.push({cmd,args,opts});const c=new EventEmitter();c.exitCode=null;c.stdout=new EventEmitter();c.stderr=new EventEmitter();c.kill=()=>{c.exitCode=0};return c}})
  assert.throws(()=>bot.start(),/keys first/)
  await bot.saveKeys({key:'PKTEST1234567890ABCD',secret:'s'.repeat(40)})
  bot.start()
  assert.equal(spawned.length,5)
  assert.match(spawned[4].args[0],/research\/meanrev\/meanrev-paper\.mjs$/,'09:20 ET, before the 09:27 cutoff, so the swing rule runs too')
  assert.match(spawned[0].args[0],/research\/paper\/short-paper\.mjs$/)
  assert.deepEqual(spawned[0].args.slice(1),['run','405'])
  assert.match(spawned[1].args[0],/research\/paper\/gap-paper\.mjs$/,'started before 09:50, so gapfade-40 runs too')
  assert.match(spawned[2].args[0],/research\/momentum\/momentum-paper\.mjs$/,'before 11:00, so momentum runs too')
  assert.deepEqual(spawned[2].args.slice(1),['run'])
  assert.match(spawned[3].args[0],/research\/trend\/trend-paper\.mjs$/,'before 15:45, so the monthly trend rule runs too')
  assert.equal(spawned[1].opts.env.DAYWATCH_DATA_KEY,'PKTEST1234567890ABCD')
  assert.ok(bot.running())
  const r=await bot.stop()
  assert.ok(!bot.running());assert.equal(r.closed,1)
  const deletes=calls.filter(c=>c[1]==='DELETE').map(c=>c[0].replace('https://paper-api.alpaca.markets',''))
  assert.deepEqual(deletes,['/v2/orders/a','/v2/positions/ABC'],'the trend (VNQ) and swing (XLE) holdings and their auction orders stay')
  const late=new BotService({now:()=>Date.parse('2026-12-21T16:10:00Z'),cloud:()=>[],fetchImpl:async()=>ok({equity:'1'}),spawnImpl:(cmd,args)=>{spawned.push({args});const c=new EventEmitter();c.exitCode=null;return c}})
  spawned.length=0;await late.saveKeys({key:'PKTEST1234567890ABCD',secret:'s'.repeat(40)});late.start()
  assert.deepEqual(spawned.map(x=>x.args[0].split('/').at(-1)),['short-paper.mjs','trend-paper.mjs'],'11:10 ET: fade-15-60 and the trend rule start')
  const viaCloud=new BotService({now:()=>Date.parse('2026-12-21T14:20:00Z'),cloud:()=>['trend','meanrev'],fetchImpl:async()=>ok({equity:'1'}),spawnImpl:(cmd,args)=>{spawned.push({args});const c=new EventEmitter();c.exitCode=null;return c}})
  spawned.length=0;await viaCloud.saveKeys({key:'PKTEST1234567890ABCD',secret:'s'.repeat(40)});viaCloud.start()
  assert.deepEqual(spawned.map(x=>x.args[0].split('/').at(-1)),['short-paper.mjs','gap-paper.mjs','momentum-paper.mjs'],'bots run from the cloud are left alone')
  const closed=new BotService({now:()=>Date.parse('2026-12-19T15:00:00Z')})
  assert.throws(()=>closed.start(),/closed/)
}))

test('Penny says what is happening',()=>{
  const base={keys:{saved:true},running:false,market:{phase:'before',opensAt:Date.now()+90*60e3},today:{open:[],closed:[],signals:0,realistic:0}}
  assert.match(speech(base)[1],/opens in 1h 30m/)
  assert.equal(speech({...base,keys:{saved:false}})[0],'sleeping')
  assert.equal(speech({...base,running:true,today:{...base.today,open:[{k:'ABC'}]}})[0],'holding')
  assert.equal(speech({...base,market:{phase:'after'},today:{...base.today,closed:[{}],realistic:-3}})[0],'sad')
  assert.ok(BROKERS.find(b=>b.id==='ibkr').status==='locked')
})

test('next rebalance is the last session of the month, or of the next month once it has passed',()=>{
  assert.equal(nextRebalance('2026-12-21'),'2026-12-31')
  assert.equal(nextRebalance('2026-12-31'),'2026-12-31')
  assert.equal(nextRebalance('2027-01-01'),'2027-01-29')
  assert.equal(nextRebalance('2027-12-31'),'2027-12-31')
})
