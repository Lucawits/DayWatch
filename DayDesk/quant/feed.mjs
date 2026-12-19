import { validateUniverse, validateSession } from './engine.mjs'

const eastern = new Intl.DateTimeFormat('en-US', {timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
function parts(ms) { return Object.fromEntries(eastern.formatToParts(ms).filter(p=>p.type!=='literal').map(p=>[p.type,p.value])) }
export function easternDate(ms=Date.now()) { const p=parts(ms); return `${p.year}-${p.month}-${p.day}` }

export function easternTime(date, hhmm) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(hhmm)) throw new Error('Invalid exchange calendar row')
  const target=Date.parse(`${date}T${hhmm}:00Z`)
  if (!Number.isFinite(target)) throw new Error('Invalid exchange timestamp')
  let guess=target
  // Convert unambiguous regular-session ET times to UTC, accounting for DST.
  for (let i=0;i<3;i++) {
    const p=parts(guess)
    const interpreted=Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`)
    guess+=target-interpreted
  }
  const p=parts(guess)
  if (`${p.year}-${p.month}-${p.day}`!==date || `${p.hour}:${p.minute}`!==hhmm) throw new Error('Unresolvable exchange time')
  return guess
}

export function parseCalendar(rows,date) {
  if (!Array.isArray(rows)) throw new Error('Invalid calendar response')
  if (rows.length===0) return null
  if (rows.length!==1 || rows[0]?.date!==date) throw new Error('Unexpected market calendar date')
  return validateSession({open:easternTime(date,rows[0].open),close:easternTime(date,rows[0].close)})
}

export async function fetchCalendar({key,secret,date=easternDate(),fetchImpl=fetch}) {
  if (!key || !secret) throw new Error('Market-data credentials are required')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid calendar date')
  const url=new URL('https://paper-api.alpaca.markets/v2/calendar')
  url.searchParams.set('start',date); url.searchParams.set('end',date)
  const response=await fetchImpl(url,{headers:{'APCA-API-KEY-ID':key,'APCA-API-SECRET-KEY':secret},signal:AbortSignal.timeout(10000),redirect:'error'})
  if (!response.ok) throw new Error(`Calendar request failed (${response.status})`)
  return parseCalendar(await response.json(),date)
}

export function normalizeMessage(m) {
  if (m?.T!=='b' && m?.T!=='q') return null
  const ts=typeof m.t==='string' ? Date.parse(m.t) : NaN
  if (!Number.isSafeInteger(ts)) throw new Error('Invalid feed timestamp')
  if (m.T==='b') return {type:'bar',symbol:m.S,ts,open:m.o,high:m.h,low:m.l,close:m.c,volume:m.v}
  // Feed sizes are round lots. A raw lot count is a conservative LOWER BOUND on shares;
  // never multiply by an assumed round-lot size (which can vary by security).
  return {type:'quote',symbol:m.S,ts,bid:m.bp,ask:m.ap,bidSize:m.bs,askSize:m.as}
}

// Read-only market-data stream. Not a trading API. Injectable WebSocket for offline tests.
export async function streamMarket({key,secret,feed='iex',symbols,signal,onEvent,onReady=()=>{},WebSocketImpl=WebSocket,now=Date.now}) {
  if (!key || !secret) throw new Error('Market-data credentials are required')
  if (!['iex','sip'].includes(feed)) throw new Error('Only real-time IEX or SIP feeds are allowed')
  const universe=validateUniverse(symbols)
  if (feed==='iex' && universe.length>30) throw new Error('IEX mode is limited to at most 30 symbols')
  if (signal?.aborted) return
  const allowed=new Set(universe)
  const ws=new WebSocketImpl(`wss://stream.data.alpaca.markets/v2/${feed}`)
  return new Promise((resolve,reject)=>{
    let phase='connecting',finished=false,timer
    function dispose(error) {
      if (finished) return
      finished=true; clearTimeout(timer); signal?.removeEventListener('abort',abort)
      try { ws.close() } catch {}
      error?reject(error):resolve()
    }
    function abort() { dispose() }
    timer=setTimeout(()=>dispose(new Error('Market stream handshake timed out')),10_000)
    signal?.addEventListener('abort',abort,{once:true})
    ws.addEventListener('error',()=>dispose(new Error('Market-data socket error')))
    ws.addEventListener('close',()=>dispose(new Error('Market-data socket disconnected')))
    ws.addEventListener('message',event=>{
      if (finished) return
      try {
        if (typeof event.data!=='string') throw new Error('Unexpected binary market-data frame')
        const messages=JSON.parse(event.data)
        if (!Array.isArray(messages)) throw new Error('Invalid market-data frame')
        const receivedAt=now()
        for (const m of messages) {
          if (m.T==='error') throw new Error(`Market-data server rejected request (${Number.isInteger(m.code)?m.code:'unknown'})`)
          if (m.T==='success' && m.msg==='connected' && phase==='connecting') {
            phase='authenticating'; ws.send(JSON.stringify({action:'auth',key,secret})); continue
          }
          if (m.T==='success' && m.msg==='authenticated' && phase==='authenticating') {
            phase='subscribing'; ws.send(JSON.stringify({action:'subscribe',quotes:universe,bars:universe})); continue
          }
          if (m.T==='subscription' && phase==='subscribing') {
            if (!Array.isArray(m.quotes)||!Array.isArray(m.bars)||universe.some(s=>!m.quotes.includes(s)||!m.bars.includes(s))) throw new Error('Incomplete subscription')
            phase='streaming'; clearTimeout(timer); onReady(); continue
          }
          if (phase==='streaming') {
            const e=normalizeMessage(m)
            if (e && allowed.has(e.symbol)) onEvent(e,receivedAt)
          }
        }
      } catch(e) { dispose(new Error('Market-data protocol/processing failure',{cause:e})) }
    })
  })
}
