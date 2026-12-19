import { open } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { PaperEngine, validateSession, validateUniverse } from './engine.mjs'

// NDJSON: one session header then normalized events in receipt-time order.
export async function replayFile(path, config) {
  const handle=await open(path,'r')
  const input=handle.createReadStream({encoding:'utf8'})
  const lines=createInterface({input,crlfDelay:Infinity})
  input.on('error',error=>lines.emit('error',error))
  let engine,previous=-Infinity,lineNumber=0
  try {
    for await (const line of lines) {
      lineNumber++
      if (!line.trim()) continue
      let row
      try { row=JSON.parse(line) } catch { throw new Error(`Malformed JSON at line ${lineNumber}`) }
      if (!engine) {
        if (row?.kind!=='session'||row.version!==1) throw new Error('Expected a DayWatch v1 session header')
        engine=new PaperEngine({symbols:validateUniverse(row.symbols),session:validateSession(row.session),config:config??row.config??{}})
        engine.source=['SYNTHETIC','iex','sip'].includes(row.feed)?row.feed:'unknown-recording'
        continue
      }
      if (!Number.isSafeInteger(row?.receivedAt)||row.receivedAt<previous) throw new Error(`Invalid/out-of-order receipt time on line ${lineNumber}`)
      previous=row.receivedAt
      if (row.kind==='event') engine.ingest(row.event,row.receivedAt)
      else if (row.kind==='clock') engine.clock(row.receivedAt)
      else if (row.kind==='halt') { engine.clock(row.receivedAt); engine.halt(row.reason||'recorded-halt') }
      else throw new Error(`Unknown record type at line ${lineNumber}`)
    }
  } finally { lines.close(); input.destroy() }
  if (!engine) throw new Error('Replay is empty')
  // An unfinished recording is not evidence of a flat session. Never invent closing fills.
  if (engine.now<engine.session.close) engine.halt('recording-ended')
  return engine
}

// A deliberately synthetic example: it verifies the plumbing, not a trading edge.
export function syntheticDemo() {
  const open=Date.parse('2026-12-18T14:30:00Z'), close=open+6.5*60*60_000
  const session={open,close}, symbol='DEMO', symbols=[symbol]
  const engine=new PaperEngine({symbols,session})
  engine.source='SYNTHETIC'
  const records=[{kind:'session',version:1,session,symbols,feed:'SYNTHETIC',config:engine.cfg}]
  const event=(e,receivedAt)=>{records.push({kind:'event',event:e,receivedAt});engine.ingest(e,receivedAt)}
  for(let i=0;i<30;i++) {
    const t=open+i*60_000
    event({type:'bar',symbol,ts:t,open:100,high:100.1,low:99.9,close:100,volume:1000},t+60_000)
  }
  const barStart=open+30*60_000,signalAt=barStart+60_000
  event({type:'quote',symbol,ts:signalAt-1,bid:100.19,ask:100.21,bidSize:50,askSize:50},signalAt-1)
  event({type:'bar',symbol,ts:barStart,open:100,high:100.22,low:99.98,close:100.2,volume:3000},signalAt)
  event({type:'quote',symbol,ts:signalAt+1,bid:100.19,ask:100.21,bidSize:50,askSize:50},signalAt+1)
  event({type:'quote',symbol,ts:signalAt+1000,bid:102,ask:102.02,bidSize:50,askSize:50},signalAt+1000)
  records.push({kind:'clock',receivedAt:close});engine.clock(close)
  return {engine,records}
}
