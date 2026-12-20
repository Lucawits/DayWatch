// Round 4 data: one row per liquid symbol-day, using only what is known before the open, plus that day's
// open-to-close return (target). Built from the round-3 daily store (raw + split-adjusted SIP daily bars,
// delisted symbols included). node research/auction/data.mjs  -> .automation/auction/rows.bin(+json)
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'

const SRC=new URL('../../.automation/daily/daily/',import.meta.url),OUT=new URL('../../.automation/auction/',import.meta.url)
export const F=['day','sym','px','dv','r1','r5','r20','oc1','vr','vol20','y','o','c']   // y = open->close of day t; o, c raw
const DAY=86400000

// x: {d,o,c,v,ao,ac}. Row on day t uses days < t only (except y). Needs 21 prior sessions without a gap > 7 days.
export function rowsOf(x,{minPx=5,minDv=2e7}={}){
  const out=[]
  for(let t=21;t<x.d.length;t++){
    if((Date.parse(x.d[t])-Date.parse(x.d[t-21]))/DAY>35)continue
    const px=x.c[t-1];if(!(px>minPx))continue
    let dv=0,v20=0;for(let i=t-20;i<t;i++){dv+=x.v[i]*x.c[i];v20+=x.v[i]*(x.ac[i]/x.c[i])}   // split-consistent volume
    dv/=20;if(dv<minDv)continue
    const ret=(a,b)=>x.ac[a]/x.ac[b]-1
    let s=0,s2=0;for(let i=t-20;i<t;i++){const r=ret(i,i-1);s+=r;s2+=r*r}
    const vol20=Math.sqrt(Math.max(0,s2/20-(s/20)**2))
    const vr=x.v[t-1]*(x.ac[t-1]/x.c[t-1])/(v20/20)
    out.push([x.d[t],px,dv,ret(t-1,t-2),ret(t-1,t-6),ret(t-1,t-21),x.c[t-1]/x.o[t-1]-1,vr,vol20,x.c[t]/x.o[t]-1,x.o[t],x.c[t]])
  }
  return out
}

export function loadRows(dir=OUT,name='rows'){
  const meta=JSON.parse(fs.readFileSync(new URL(name+'.json',dir))),buf=fs.readFileSync(new URL(name+'.bin',dir))
  const n=meta.n,f32=new Float32Array(buf.buffer,buf.byteOffset,n*(F.length))
  const col=j=>{const a=new Float32Array(n);for(let i=0;i<n;i++)a[i]=f32[i*F.length+j];return a}
  const cols=Object.fromEntries(F.map((k,j)=>[k,col(j)]))
  return {n,days:meta.days,syms:meta.syms,...cols}
}

function build(){
  const rows=[],syms=[]
  for(const f of fs.readdirSync(SRC).sort()){
    const j=JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(f,SRC))))
    for(const [k,x] of Object.entries(j)){const r=rowsOf(x);if(!r.length)continue;const si=syms.push(k)-1;for(const row of r)rows.push([row[0],si,...row.slice(1)])}
    console.log(f,rows.length)
  }
  const days=[...new Set(rows.map(r=>r[0]))].sort(),di=new Map(days.map((d,i)=>[d,i]))
  rows.sort((a,b)=>di.get(a[0])-di.get(b[0])||a[1]-b[1])
  const f32=new Float32Array(rows.length*F.length)
  rows.forEach((r,i)=>{f32[i*F.length]=di.get(r[0]);for(let j=1;j<F.length;j++)f32[i*F.length+j]=r[j]})
  fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(new URL('rows.bin',OUT),Buffer.from(f32.buffer))
  fs.writeFileSync(new URL('rows.json',OUT),JSON.stringify({n:rows.length,days,syms}))
  console.log('rows',rows.length,'days',days.length,days[0],days.at(-1))
}
if(process.argv[1]===fileURLToPath(import.meta.url))build()
