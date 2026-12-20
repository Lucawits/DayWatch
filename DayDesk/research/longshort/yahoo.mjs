// Round 5, test B data (PLAN.md): Yahoo daily bars 1999-09 to 2016-12 for every symbol that had a liquid SIP row
// (≥ $20M a day) in 2016–2026, built into the row format of research/auction/data.mjs for days up to 2015-12-31.
// Yahoo's open/high/low/close and volume are adjusted for every split up to today. Raw prices are rebuilt from
// Yahoo's split events up to the first day of the round-3 SIP store (2016-01-04 for most symbols) times the
// SIP store's own split factor after that day (raw close / split-adjusted close). Raw prices are exact for days
// before that first day, which covers every test-B row.
// node research/longshort/yahoo.mjs fetch | build
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {rowsOf,F} from '../auction/data.mjs'

export const STORE=new URL('../../.automation/longshort/',import.meta.url)
const BARS=new URL('yahoo/',STORE),P1=Date.parse('1999-09-01T00:00:00Z')/1000,P2=Date.parse('2017-01-01T00:00:00Z')/1000
export const LAST='2015-12-31'
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const ET=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}),etDay=s=>ET.format(new Date(s*1000))

// Yahoo chart result -> {d,o,c,v,ao,ac}: o, c, v raw (split-reconstructed), ao, ac split-adjusted.
// Quality filter (pre-registered): a day is dropped if open, high, low or close is missing or not positive,
// if open or close lies outside [low, high], or if volume is missing.
export function bars(r,events=r?.events?.splits,tail={d0:'9999-12-31',f:1}){
  if(!r?.timestamp?.length)return null
  const q=r.indicators?.quote?.[0];if(!q)return null
  const splits=Object.values(events??{}).map(s=>[etDay(s.date),s.numerator/s.denominator]).filter(([sd,f])=>f>0&&Number.isFinite(f)&&sd<=tail.d0)
  const x={d:[],o:[],c:[],v:[],ao:[],ac:[]},tol=1+1e-6
  for(let i=0;i<r.timestamp.length;i++){
    const o=q.open[i],h=q.high[i],l=q.low[i],c=q.close[i],v=q.volume[i]
    if(!(o>0&&h>0&&l>0&&c>0)||v==null||o>h*tol||c>h*tol||o*tol<l||c*tol<l)continue
    const d=etDay(r.timestamp[i]);if(x.d.length&&d<=x.d.at(-1))continue
    let f=d<tail.d0?tail.f:1;for(const [sd,k] of splits)if(sd>d)f*=k
    x.d.push(d);x.o.push(o*f);x.c.push(c*f);x.v.push(v/f);x.ao.push(o);x.ac.push(c)
  }
  return x.d.length?x:null
}

async function yahoo(sym,query=`period1=${P1}&period2=${P2}&interval=1d`){
  const url=`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?${query}&events=splits&includeAdjustedClose=false`
  for(let i=0;;i++){
    let r;try{r=await fetch(url,{headers:{'user-agent':'Mozilla/5.0'},signal:AbortSignal.timeout(30000)})}
    catch(e){if(i<5){await sleep(2000*2**i);continue}throw e}
    if(r.status===404||r.status===400)return null   // 400: no data in the requested range
    if(r.ok)return (await r.json()).chart?.result?.[0]??null
    if((r.status===429||r.status>=500)&&i<5){await sleep(5000*2**i);continue}
    throw Error(`${r.status} ${sym}`)
  }
}

// One file per first letter so an interrupted download resumes.
async function fetchAll(){
  const syms=JSON.parse(fs.readFileSync(new URL('../auction/rows.json',STORE))).syms.slice().sort(),tails={}
  const SRC=new URL('../daily/daily/',STORE)
  for(const f of fs.readdirSync(SRC))for(const [k,x] of Object.entries(JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(f,SRC))))))
    if(x.d?.length&&x.ac[0]>0)tails[k]={d0:x.d[0],f:x.c[0]/x.ac[0]}
  fs.mkdirSync(BARS,{recursive:true})
  const groups=Map.groupBy(syms,s=>s[0])
  let n=0,got=0
  for(const [k,list] of groups){
    const f=new URL(k+'.json.gz',BARS);if(fs.existsSync(f)){n+=list.length;continue}
    const out={}
    for(const s of list){
      const r=await yahoo(s);await sleep(250);n++;if(!r?.timestamp?.length||!tails[s])continue
      const x=bars(r,r.events?.splits??{},tails[s]);if(x){out[s]=x;got++}}
    fs.writeFileSync(f,zlib.gzipSync(JSON.stringify(out)));console.log(k,n,'symbols',got,'with data')
  }
  console.log('done',n)
}

export function* yahooBars(){for(const f of fs.readdirSync(BARS).sort())yield* Object.entries(JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(f,BARS)))))}

// Rows in the research/auction/data.mjs format, for the given [symbol, bars] entries and date range. Dollar-volume
// floor $2M (lower than round 4's $20M) so that a top-1,000 universe is not truncated; the universe rule itself
// ranks by dollar volume.
export function writeRows(entries,name,{minDv=2e6,from='0000',to='9999'}={}){
  const syms=[],chunks=[];let n=0
  for(const [s,x] of entries){
    const r=rowsOf(x,{minPx:5,minDv}).filter(r=>r[0]>=from&&r[0]<=to);if(!r.length)continue
    const si=syms.push(s)-1,a=new Float32Array(r.length*F.length),days=[]
    r.forEach((row,i)=>{days.push(row[0]);a[i*F.length+1]=si;for(let j=2;j<F.length;j++)a[i*F.length+j]=row[j-1]})
    chunks.push({a,days});n+=r.length
  }
  const days=[...new Set(chunks.flatMap(c=>c.days))].sort(),di=new Map(days.map((d,i)=>[d,i]))
  const count=new Int32Array(days.length+1);for(const c of chunks)for(const d of c.days)count[di.get(d)+1]++
  for(let i=1;i<=days.length;i++)count[i]+=count[i-1]
  const out=new Float32Array(n*F.length),pos=count.slice(0,days.length)
  for(const c of chunks)c.days.forEach((d,i)=>{const k=di.get(d),p=pos[k]++;out.set(c.a.subarray(i*F.length,(i+1)*F.length),p*F.length);out[p*F.length]=k})
  fs.mkdirSync(STORE,{recursive:true})
  fs.writeFileSync(new URL(name+'.bin',STORE),Buffer.from(out.buffer))
  fs.writeFileSync(new URL(name+'.json',STORE),JSON.stringify({n,days,syms}))
  console.log(name,'rows',n,'symbols',syms.length,'days',days.length,days[0],days.at(-1))
}
const build=()=>writeRows(yahooBars(),'yahoo-rows',{to:LAST})

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  Promise.resolve().then(()=>({fetch:fetchAll,build}[cmd]??(()=>{throw Error('usage: fetch | build')}))()).catch(e=>{console.error(e);process.exit(1)})
}
