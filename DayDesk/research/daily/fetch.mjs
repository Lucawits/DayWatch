// Round 3 downloader (PLAN.md). Read-only Alpaca data calls; keys come from DAYWATCH_DATA_KEY /
// DAYWATCH_DATA_SECRET in the environment and are never written anywhere.
// node research/daily/fetch.mjs symbols | daily | minute
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'

export const STORE=new URL('../../.automation/daily/',import.meta.url)
export const FIRST='2015-11-01',LAST='2026-12-18'
const EXCH=new Set(['NYSE','NASDAQ','AMEX','BATS'])
const BAD=/warrant|\bunits?\b|\brights?\b|\betf\b|\bfund\b|\betn\b|preferred|depositary shares|\bnotes?\b|\bindex\b/i

export const save=(name,v)=>{fs.mkdirSync(new URL('.',new URL(name,STORE)),{recursive:true});fs.writeFileSync(new URL(name,STORE),zlib.gzipSync(JSON.stringify(v)))}
export const load=name=>JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(name,STORE))))
export const has=name=>fs.existsSync(new URL(name,STORE))

const sleep=ms=>new Promise(r=>setTimeout(r,ms))
let last=0
export async function get(url,{fetchImpl=fetch,gap=320}={}){
  for(let i=0;;i++){
    const wait=last+gap-Date.now();if(wait>0)await sleep(wait);last=Date.now()
    let r
    try{r=await fetchImpl(url,{headers:{'APCA-API-KEY-ID':process.env.DAYWATCH_DATA_KEY,'APCA-API-SECRET-KEY':process.env.DAYWATCH_DATA_SECRET},signal:AbortSignal.timeout(60000)})}
    catch(e){if(i<6){await sleep(2000*2**i);continue}throw e}
    if(r.ok)return r.json()
    if((r.status===429||r.status>=500)&&i<6){await sleep(3000*2**i);continue}
    throw Error(`${r.status} ${url.replace(/\?.*/,'')}: ${(await r.text()).slice(0,200)}`)
  }
}

export function keep(a){return (EXCH.has(a.exchange)||a.status==='inactive')&&/^[A-Z]{1,5}$/.test(a.symbol)&&!BAD.test(a.name??'')}

async function symbols(){
  const all=[]
  for(const status of ['active','inactive'])all.push(...await get(`https://paper-api.alpaca.markets/v2/assets?status=${status}&asset_class=us_equity`))
  const list=[...new Set(all.filter(keep).map(a=>a.symbol))].sort()
  save('symbols.json.gz',list);console.log(list.length,'symbols')
}

// Formatters are built once: a new Intl.DateTimeFormat per call holds memory outside the JS heap.
const ET_DATE=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'})
const ET_CLOCK=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
export const etDate=t=>ET_DATE.format(new Date(t))
export const etClock=t=>ET_CLOCK.format(new Date(t))
export function openUtc(date){for(const h of [13,14]){const t=Date.parse(`${date}T${h}:30:00Z`);if(etClock(t)==='09:30')return t}throw Error('no open '+date)}

async function pages(base,fetchImpl){
  const out={};let token=''
  do{
    const j=await get(base+(token?'&page_token='+token:''),{fetchImpl})
    for(const [k,v] of Object.entries(j.bars??{}))(out[k]??=[]).push(...v)
    token=j.next_page_token
  }while(token)
  return out
}

// One chunk of symbols: raw and split-adjusted daily bars merged per symbol by date.
export async function dailyChunk(syms,{fetchImpl=fetch}={}){
  const q=adj=>`https://data.alpaca.markets/v2/stocks/bars?symbols=${syms.join(',')}&timeframe=1Day&start=${FIRST}&end=${LAST}&adjustment=${adj}&feed=sip&limit=10000`
  const raw=await pages(q('raw'),fetchImpl),split=await pages(q('split'),fetchImpl),out={}
  for(const [k,bars] of Object.entries(raw)){
    const adj=new Map((split[k]??[]).map(b=>[b.t,b]))
    const s={d:[],o:[],c:[],v:[],ao:[],ac:[]}
    for(const b of bars){const a=adj.get(b.t);if(!a||!(b.o>0&&b.c>0&&a.o>0&&a.c>0))continue
      s.d.push(etDate(Date.parse(b.t)));s.o.push(b.o);s.c.push(b.c);s.v.push(b.v);s.ao.push(a.o);s.ac.push(a.c)}
    if(s.d.length)out[k]=s
  }
  return out
}

async function daily(){
  const list=load('symbols.json.gz'),N=200
  for(let i=0;i<list.length;i+=N){
    const name=`daily/${String(i/N).padStart(3,'0')}.json.gz`
    if(has(name))continue
    const t=Date.now();save(name,await dailyChunk(list.slice(i,i+N)))
    console.log(name,`${i+N}/${list.length}`,((Date.now()-t)/1000).toFixed(0)+'s')
  }
}

// Candidate symbol-days from daily.mjs; one request (paged) per session, 09:30-16:00 ET.
export async function minuteDay(date,syms,{fetchImpl=fetch}={}){
  const o=openUtc(date),out={}
  for(let i=0;i<syms.length;i+=100){
    const got=await pages(`https://data.alpaca.markets/v2/stocks/bars?symbols=${syms.slice(i,i+100).join(',')}&timeframe=1Min&start=${new Date(o).toISOString()}&end=${new Date(o+390*60e3).toISOString()}&adjustment=raw&feed=sip&limit=10000`,fetchImpl)
    for(const [k,bars] of Object.entries(got))out[k]=bars.map(b=>[(Date.parse(b.t)-o)/60e3,b.o,b.h,b.l,b.c,b.v])
  }
  return out
}

async function minute(){
  const {candidates}=await import('./daily.mjs')
  const byMonth={}
  for(const [date,syms] of Object.entries(candidates()))(byMonth[date.slice(0,7)]??={})[date]=syms
  for(const [m,days] of Object.entries(byMonth).sort()){
    const name=`minute/${m}.json.gz`
    if(has(name))continue
    const t=Date.now(),out={}
    for(const [date,syms] of Object.entries(days))out[date]=await minuteDay(date,syms)
    save(name,out);console.log(name,Object.keys(days).length,'days',((Date.now()-t)/1000).toFixed(0)+'s')
  }
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  // not awaited at top level: minute() imports daily.mjs, which imports this module
  Promise.resolve().then(()=>({symbols,daily,minute}[cmd]??(()=>{throw Error('usage: symbols | daily | minute')}))()).catch(e=>{console.error(e);process.exit(1)})
}
