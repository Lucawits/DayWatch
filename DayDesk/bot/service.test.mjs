import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {EventEmitter} from 'node:events'
import {BotService,BROKERS} from './service.mjs'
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
  const bot=new BotService({now:()=>Date.parse('2026-12-21T14:20:00Z'),
    fetchImpl:async(url,o)=>{calls.push([String(url),o?.method]);return ok(o?.method==='DELETE'?[{symbol:'X'}]:{equity:'1'})},
    spawnImpl:(cmd,args,opts)=>{spawned.push({cmd,args,opts});const c=new EventEmitter();c.exitCode=null;c.stdout=new EventEmitter();c.stderr=new EventEmitter();c.kill=()=>{c.exitCode=0};return c}})
  assert.throws(()=>bot.start(),/keys first/)
  await bot.saveKeys({key:'PKTEST1234567890ABCD',secret:'s'.repeat(40)})
  bot.start()
  assert.equal(spawned.length,3)
  assert.match(spawned[0].args[0],/research\/paper\/short-paper\.mjs$/)
  assert.deepEqual(spawned[0].args.slice(1),['run','405'])
  assert.match(spawned[1].args[0],/research\/paper\/gap-paper\.mjs$/,'started before 09:50, so gapfade-40 runs too')
  assert.match(spawned[2].args[0],/research\/momentum\/momentum-paper\.mjs$/,'before 11:00, so momentum runs too')
  assert.deepEqual(spawned[2].args.slice(1),['run'])
  assert.equal(spawned[1].opts.env.DAYWATCH_DATA_KEY,'PKTEST1234567890ABCD')
  assert.ok(bot.running())
  const r=await bot.stop()
  assert.ok(!bot.running());assert.equal(r.closed,1)
  assert.deepEqual(calls.at(-1),['https://paper-api.alpaca.markets/v2/positions?cancel_orders=true','DELETE'])
  const late=new BotService({now:()=>Date.parse('2026-12-21T16:10:00Z'),fetchImpl:async()=>ok({equity:'1'}),spawnImpl:(cmd,args)=>{spawned.push({args});const c=new EventEmitter();c.exitCode=null;return c}})
  spawned.length=0;await late.saveKeys({key:'PKTEST1234567890ABCD',secret:'s'.repeat(40)});late.start()
  assert.deepEqual(spawned.map(x=>x.args[0].split('/').at(-1)),['short-paper.mjs'],'11:10 ET: only fade-15-60 starts')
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
