import { readFile, mkdir, open } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { PaperEngine, validateConfig, validateUniverse } from './engine.mjs'
import { easternDate, fetchCalendar, streamMarket } from './feed.mjs'
import { replayFile, syntheticDemo } from './replay.mjs'

const EXAMPLE_UNIVERSE=['AAPL','MSFT','AMZN','GOOGL','META','NVDA','AMD','INTC','JPM','XOM','WMT','KO']
const HELP=`DayWatch Quant — PAPER ONLY (USD)
  node cli.mjs --demo [--record FILE]
  node cli.mjs --replay FILE [--config FILE]
  node cli.mjs --stream [--record FILE] [--config FILE] [--symbols AAPL,MSFT,...]

--stream uses read-only Alpaca market data; no order endpoints exist.
Set DAYWATCH_DATA_KEY and DAYWATCH_DATA_SECRET using paper-account credentials.
Optional DAYWATCH_FEED=iex (default) or sip. Run before the US session opens.
Ctrl+C halts and reports unresolved simulated exposure. Not a live trading system.`

function args(argv) {
  const result={}
  if (!argv.length || argv.includes('--help')) return {help:true}
  const mode=argv.shift()
  if (!['--demo','--replay','--stream'].includes(mode)) throw new Error('Choose --demo, --replay or --stream')
  result.mode=mode
  if (mode==='--replay') {
    result.path=argv.shift(); if (!result.path||result.path.startsWith('--')) throw new Error('--replay requires a file')
  }
  const permitted=mode==='--demo'?['--record']:mode==='--replay'?['--config']:['--record','--config','--symbols']
  while(argv.length) {
    const option=argv.shift(), value=argv.shift()
    if (!permitted.includes(option)||!value||value.startsWith('--')||result[option]) throw new Error(`Invalid option: ${option}`)
    result[option]=value
  }
  return result
}

function report(engine,source=engine.source??'unknown') {
  return {source,warning:'SIMULATED RESULTS ONLY. No real orders. No proof of profitability.',...engine.snapshot(),completedTrades:engine.trades}
}

async function createRecorder(path) {
  const filePath=resolve(path)
  await mkdir(dirname(filePath),{recursive:true})
  const handle=await open(filePath,'wx') // never overwrite an existing trading journal
  let error, chain=Promise.resolve(), queued=0, closed=false
  function append(row) {
    if (closed||error) throw new Error('Recording is unavailable')
    if (++queued>2000) { error=new Error('Recording backpressure exceeded'); throw error }
    const line=JSON.stringify(row)+'\n'
    chain=chain.then(()=>handle.appendFile(line,'utf8')).catch(e=>{error=e}).finally(()=>{queued--})
  }
  async function finish() {
    closed=true
    try { await chain; await handle.sync(); if(error) throw new Error('Recording failed') } finally { await handle.close() }
  }
  return {append,finish,get error(){return error},path:filePath}
}

async function runStream(options,config) {
  const key=process.env.DAYWATCH_DATA_KEY,secret=process.env.DAYWATCH_DATA_SECRET
  if (!key||!secret) throw new Error('Set DAYWATCH_DATA_KEY and DAYWATCH_DATA_SECRET (paper-account data credentials)')
  const feed=process.env.DAYWATCH_FEED||'iex'
  if (!['iex','sip'].includes(feed)) throw new Error('DAYWATCH_FEED must be iex or sip')
  const symbols=validateUniverse(options['--symbols']?options['--symbols'].split(',').map(s=>s.trim().toUpperCase()):EXAMPLE_UNIVERSE)
  if (feed==='iex'&&symbols.length>30) throw new Error('IEX mode supports at most 30 configured symbols')
  const date=easternDate()
  const session=await fetchCalendar({key,secret,date})
  if (!session) { console.log(JSON.stringify({mode:'PAPER ONLY',status:'NO REGULAR SESSION',date})); return }
  if(Date.now()>=session.close) { console.log(JSON.stringify({mode:'PAPER ONLY',status:'REGULAR SESSION ENDED',date})); return }
  const engine=new PaperEngine({symbols,session,config})
  engine.source=feed
  // Without all opening bars a symbol will not be eligible; starting mid-session intentionally cannot trade.
  if (Date.now()>=session.open) console.error('Started after the open. Missing opening bars disable signals for affected symbols.')
  const file=options['--record']||`recordings/daywatch-${date}-${Date.now()}.ndjson`
  const journal=await createRecorder(file)
  const stopper=new AbortController()
  let lastStatus=0, endedNormally=false, failure=false
  const recordClock=(now)=>{if(!engine.clock(now)) throw new Error('Clock moved backwards');journal.append({kind:'clock',receivedAt:now})}
  const halt=(reason)=>{
    engine.halt(reason)
    try { journal.append({kind:'halt',receivedAt:engine.now,reason}) } catch {}
    stopper.abort()
  }
  const sigint=()=>halt('operator-stop')
  process.once('SIGINT',sigint); process.once('SIGTERM',sigint)
  journal.append({kind:'session',version:1,session,symbols,feed,config:engine.cfg})
  console.error(`PAPER ONLY • ${feed.toUpperCase()} • Recording ${journal.path}`)
  const heartbeat=setInterval(()=>{
    try {
      if(journal.error) throw new Error('Recording failed')
      const now=Date.now()
      if(now>=session.open) recordClock(now)
      if(now>=session.close) { endedNormally=true;stopper.abort();return }
      if(now-lastStatus>=30_000) { lastStatus=now;console.log(JSON.stringify(report(engine))) }
    } catch { failure=true;halt('journal-or-clock-failure') }
  },1000)
  try {
    await streamMarket({key,secret,feed,symbols,signal:stopper.signal,onReady:()=>console.error('Subscribed to market data; simulated orders only.'),
      onEvent:(event,receivedAt)=>{
        if(receivedAt<session.open || event.ts<session.open || receivedAt>=session.close) return
        if(receivedAt<engine.now) throw new Error('Clock moved backwards')
        journal.append({kind:'event',event,receivedAt});engine.ingest(event,receivedAt)
      }})
  } catch {
    // Do not log provider responses or credentials, do not pretend open positions closed.
    failure=true;halt('market-stream-failure')
    console.error('Streaming stopped. No new positions will be opened; unresolved simulated positions are reported.')
  } finally {
    clearInterval(heartbeat);process.removeListener('SIGINT',sigint);process.removeListener('SIGTERM',sigint)
    if(!endedNormally&&!engine.haltReason) engine.halt('stream-ended')
    try { await journal.finish() } catch { failure=true;engine.halt('recording-failure');console.error('Recording incomplete or failed.') }
    console.log(JSON.stringify(report(engine),null,2))
    if(failure||!engine.snapshot().confirmedFlat) process.exitCode=1
  }
}

async function main() {
  const options=args(process.argv.slice(2))
  if(options.help) { console.log(HELP);return }
  const config=options['--config']?validateConfig(JSON.parse(await readFile(options['--config'],'utf8'))):undefined
  if(options.mode==='--demo') {
    const {engine,records}=syntheticDemo()
    if(options['--record']) {
      const rec=await createRecorder(options['--record'])
      try { for(const row of records) rec.append(row) } finally { await rec.finish() }
    }
    console.log(JSON.stringify(report(engine),null,2))
  } else if(options.mode==='--replay') {
    const engine=await replayFile(options.path,config)
    console.log(JSON.stringify(report(engine),null,2))
    if(!engine.snapshot().confirmedFlat) process.exitCode=1
  } else await runStream(options,config??validateConfig())
}

main().catch(error=>{ console.error(`DayWatch: ${error.message}`);process.exitCode=1 })
