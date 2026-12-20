// Small-cap momentum ("gap and go") rules, shared by the replay and the paper runner (PLAN.md).
// Bars are 1-minute regular-session bars: i = minutes since 09:30 ET, {o,h,l,c,v}.
// No order is placed by this module.

export const P=Object.freeze({
  minPx:2,maxPx:20,minUp:.10,minRvol:5,newsHours:24,
  lastScan:89,          // the last bar whose close can arm an order (10:59–11:00)
  exitBar:120,          // anything still open is sold at the open of the 11:30 bar
  pullbackBars:2,maxRiskFrac:.10,limitPad:.005,rr:2,
  riskPct:.01,capPct:.20,maxTrades:3,maxLosses:2,maxDayLoss:.02
})
const r2=x=>Math.round(x*100)/100

// Session state after bar m: high of day, bars since it (pullback length), pullback low, VWAP, cumulative volume.
export function state(bars,m){
  let pv=0,vv=0,hod=-Infinity,pb=0,low=Infinity
  for(let i=0;i<=m;i++){const b=bars[i];if(!b)continue
    pv+=(b.h+b.l+b.c)/3*b.v;vv+=b.v
    if(b.h>=hod){hod=b.h;pb=0;low=Infinity}else{pb++;low=Math.min(low,b.l)}}
  const last=bars.slice(0,m+1).findLast(Boolean)?.c
  return {hod,pb,low,vwap:vv?pv/vv:NaN,vol:vv,last}
}

// Scanner: price $2–$20, up ≥ 10% on the prior close, relative volume ≥ 5, a headline in the last 24 hours.
export function scanOk({last,prevClose,vol,avgVol,m,news}){
  if(!(last>=P.minPx&&last<=P.maxPx)||!(prevClose>0)||!(avgVol>0))return false
  return last>=prevClose*(1+P.minUp)&&vol/(avgVol*(m+1)/390)>=P.minRvol&&!!news
}

// Setup at the close of bar m: above VWAP, a pullback of ≥ 2 bars under the high of day. Returns the order to
// work during bar m+1: buy stop at the high + $0.01, limit 0.5% above, stop under the pullback low, target 2R.
// Variants (DECISIONS.md): entry 'limit' buys inside the pullback at its low + ¼ of the range instead of on the
// break; rr sets the target in R. Defaults are the original rules.
export function arm(bars,m,{prevClose,avgVol,news},{entry='stop',rr=P.rr}={}){
  if(m>P.lastScan)return null
  const s=state(bars,m)
  if(!scanOk({last:s.last,prevClose,vol:s.vol,avgVol,m,news}))return null
  if(!(s.last>s.vwap)||s.pb<P.pullbackBars||!Number.isFinite(s.low))return null
  const stop=r2(s.low-.01),up=s.last/prevClose-1
  if(entry==='limit'){
    const px=r2(s.low+.25*(s.hod-s.low)),risk=px-stop
    if(!(risk>0)||risk>P.maxRiskFrac*px)return null
    return {kind:'limit',trigger:px,limit:px,stop,target:r2(px+rr*risk),risk,up}
  }
  const trigger=r2(s.hod+.01),risk=trigger-stop
  if(!(risk>0)||risk>P.maxRiskFrac*trigger)return null
  return {trigger,limit:r2(trigger*(1+P.limitPad)),stop,target:r2(trigger+rr*risk),risk,up}
}

export function shares(equity,order,fill){
  return Math.floor(Math.min(P.riskPct*equity/(fill-order.stop),P.capPct*equity/fill))
}

// Which level a print sequence reaches first. levels: [{name, px, dir}] with dir +1 (≥ px) or −1 (≤ px).
export function firstHit(prints,levels){
  for(const p of prints)for(const l of levels)if(l.dir>0?p>=l.px:p<=l.px)return l.name
  return null
}

// One position from the entry order armed at bar m. slip(price) is the adverse slippage of a stop or market fill.
// prints(i) -> ordered eligible SIP prints of bar i, or null when they cannot reproduce the bar (then worst case).
// Returns null if the order does not fill in bar m+1, else {entryBar, fill, exitBar, exit, how, ambiguous}.
// exit 'trail' (DECISIONS.md): once +1R is reached the stop also trails 1 cent under the previous 1-minute low.
// A limit order (order.kind 'limit') fills at the open if the open is at or under the limit (paying slippage,
// capped at the limit), else at the limit only if the bar trades below it.
export function play(bars,m,order,{slip,prints=()=>null,exit='fixed'}){
  const k=m+1,b=bars[k],lim=order.kind==='limit';if(!b)return null
  let fill
  if(lim){if(b.o<=order.limit)fill=Math.min(order.limit,b.o+slip(b.o));else if(b.l<order.limit)fill=order.limit;else return null}
  else{if(b.h<order.trigger||b.o>order.limit)return null
    fill=Math.min(order.limit,Math.max(order.trigger,b.o)+slip(Math.max(order.trigger,b.o)))}
  let stop=order.stop,be=false,amb=0
  const out=(i,exit,how)=>({entryBar:k,fill,exitBar:i,exit,how,ambiguous:amb})
  // Entry bar: after the fill, did the bar reach the stop or the target? Only the prints can say.
  if(b.l<=stop||b.h>=order.target){amb++
    const p=prints(k),j=!p?-1:lim?(b.o<=order.limit?0:p.findIndex(x=>x<order.limit)):p.findIndex(x=>x>=order.trigger)   // unresolved: worst case (stop if touched)
    const hit=j>=0?firstHit(p.slice(j),[{name:'stop',px:stop,dir:-1},{name:'target',px:order.target,dir:1}]):(b.l<=stop?'stop':null)
    if(hit==='stop')return out(k,stop-slip(stop),'stop-entry-bar')
    if(hit==='target')return out(k,order.target,'target-entry-bar')}
  if(!lim&&b.h>=order.trigger+order.risk)be=true   // a limit fill may come after the bar's high: not counted
  let prev=b
  for(let i=k+1;i<bars.length;i++){const x=bars[i];if(!x)continue
    if(be){stop=Math.max(stop,fill);if(exit==='trail')stop=Math.max(stop,r2(prev.l-.01))}
    prev=x
    if(i>=P.exitBar)return out(i,x.o-slip(x.o),'time')
    if(x.o<=stop)return out(i,x.o-slip(x.o),'stop-gap')
    if(x.o>=order.target)return out(i,x.o,'target-gap')
    const hs=x.l<=stop,ht=x.h>=order.target
    if(hs&&ht){amb++;const p=prints(i),hit=p?firstHit(p,[{name:'stop',px:stop,dir:-1},{name:'target',px:order.target,dir:1}]):'stop'
      return hit==='target'?out(i,order.target,'target'):out(i,stop-slip(stop),'stop')}
    if(hs)return out(i,stop-slip(stop),'stop')
    if(ht)return out(i,order.target,'target')
    if(x.h>=order.trigger+order.risk)be=true}
  const last=bars.findLast(Boolean);return out(bars.length-1,last.c-slip(last.c),'data-end')
}

// Daily limits: at most 3 trades, stop after 2 losses or a day loss of 2% of equity, one trade per stock.
export class Day{
  constructor(equity){Object.assign(this,{equity,trades:0,losses:0,pnl:0,done:new Set()})}
  canTrade(sym){return this.trades<P.maxTrades&&this.losses<P.maxLosses&&this.pnl>-P.maxDayLoss*this.equity&&!this.done.has(sym)}
  record(sym,pnl){this.trades++;this.done.add(sym);this.pnl+=pnl;if(pnl<0)this.losses++}
}
