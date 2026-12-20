import {CostModel} from '../quant/src/costs.mjs'
const fees=new CostModel()
export const money=n=>Math.round(n*100)/100
export const step=300000
export const exits=[
  {bars:2,kind:'clock'},
  {bars:6,kind:'clock'},
  {bars:12,kind:'clock'},
  {bars:6,kind:'bracket'},
  {bars:6,kind:'trailing'},
  {bars:12,kind:'trailing'}
]
export const slip=p=>Math.max(.0005*p,p>=1?.0025:.000025)
export function eligible(r,entry,exit,guard){
  const later=entry==='confirm'
  if(r.remaining<=exit.bars+(later?2:0))return false
  if(guard&&(r.p<1||r.x[9]>.10||r.x[1]<Math.log(250000)))return false
  // The delayed decision sees only the just-completed bar and waits
  // a further five minutes before trying to enter.
  if(later){
    const observed=r.quotes[0]
    if(!observed||observed[2]<r.p*.99||observed[1]<r.p*1.005)return false
  }
  return true
}
export function fill(r,entry,exit,cash=10000,stress=false){
  const start=entry==='confirm'?2:0
  const bar=r.quotes[start]
  if(!bar)return null
  const spread=stress?3:1
  const buy=Math.ceil((bar[0]+spread*slip(bar[0]))*1e4)/1e4
  const ceiling=entry==='confirm'?r.quotes[0][1]*1.005:r.p*(entry==='wide'?1.05:1.005)
  const limit=Math.min(4.9999,ceiling)
  if(bar[0]<.1||buy>limit)return null
  const qty=Math.floor(Math.min(.10*cash/limit,.001*r.volume))
  if(qty<1)return null
  let stop=buy*(exit.kind==='bracket'?.9875:.98)
  const take=buy*1.025
  const expiry=start+exit.bars
  for(let j=start;j<r.quotes.length;j++){
    const q=r.quotes[j]
    if(!q)continue
    const [open,high,low]=q
    let quote,why
    if(j>=expiry){quote=open;why=j===expiry?'Time':'Delayed exit'}
    else if(exit.kind!=='clock'&&low<=stop){
      // Gaps can cost more than the stop. An ambiguous bar stops out first.
      quote=Math.min(open,stop);why='Stop'
    }else if(exit.kind==='bracket'&&high>=take+spread*slip(take)){
      quote=take;why='Target'
    }else{
      // Raise the stop only on subsequent bars.
      if(exit.kind==='trailing')stop=Math.max(stop,high*.98)
      continue
    }
    const sell=Math.max(0,Math.floor((quote-spread*slip(quote))*1e4)/1e4)
    const fee=fees.fees('buy',qty,buy,r.ts+start*step)+fees.fees('sell',qty,sell,r.ts+j*step)
    const pnl=money(qty*(sell-buy)-fee)
    return {pnl,fee:money(fee),qty,buy,sell,why,gross:money(qty*(quote-bar[0])),
      at:r.ts+start*step,end:r.ts+(j+(j<expiry?1:0))*step}
  }
  return {unresolved:true}
}
