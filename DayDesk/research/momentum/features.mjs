// What the bot knows at the close of bar m when a setup arms (DECISIONS.md). Uses bars 0..m only, the prior
// close and 20-day average volume, the prior day's return, and SPY / IWM 1-minute bars 0..m.
import {state} from './rules.mjs'

export const NAMES=['gapOpen','upNow','logRvol','minute','pbDepth','riskPct','vwapDist','logPbVolRatio','newHighs',
  'barRange','logPrice','logDollarVol','prevRet','spyRet','iwmRet']

const fin=x=>Number.isFinite(x)?x:0
// Index return from the 09:30 open to the close of the last bar at or before m.
function since(idx,m){
  if(!idx)return 0
  let first=null,last=null
  for(let i=0;i<=m&&i<idx.length;i++){const b=idx[i];if(!b)continue;first??=b;last=b}
  return first&&last?last.c/first.o-1:0
}

export function features(bars,m,ord,{pc,av,r1,spy,iwm}){
  const s=state(bars,m)
  let first=null,hodAt=-1,hi=-Infinity,newHighs=0,lastBar=null
  for(let i=0;i<=m;i++){const b=bars[i];if(!b)continue
    first??=b;lastBar=b
    if(b.h>hi){if(hi>-Infinity)newHighs++;hi=b.h}
    if(b.h>=s.hod)hodAt=i}
  const vols=(a,z)=>{let v=0,n=0;for(let i=Math.max(0,a);i<=z;i++)if(bars[i]){v+=bars[i].v;n++}return n?v/n:NaN}
  const pbVol=vols(hodAt+1,m),pushVol=vols(hodAt-2,hodAt)
  const x=[
    first.o/pc-1,
    s.last/pc-1,
    Math.log(s.vol/(av*(m+1)/390)),
    m,
    (s.hod-s.low)/s.hod,
    ord.risk/ord.trigger,
    s.last/s.vwap-1,
    Math.log(pbVol/pushVol),
    newHighs,
    (lastBar.h-lastBar.l)/lastBar.c,
    Math.log(s.last),
    Math.log(av*pc),
    r1,
    since(spy,m),
    since(iwm,m)
  ]
  return x.map(fin)
}
