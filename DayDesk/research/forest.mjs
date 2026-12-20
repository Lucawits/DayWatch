// Shallow extremely randomized trees. Fixed hyperparameters across folds.
// Predict three different outcomes: direction, a profitable return and
// expected move (training labels clipped, realized returns never clipped).
import {CostModel} from '../quant/src/costs.mjs'
const cost=new CostModel()
const clip=n=>Math.max(-.03,Math.min(.03,n))
const spread=p=>Math.max(.0005*p,p>=1?.0025:.000025)
const charges=(n,b,s,ts)=>cost.fees('buy',n,b,ts)+cost.fees('sell',n,s,ts+1800000)
const money=n=>Math.round(n*100)/100
export function budget(r,ts,cash=10000){
  const limit=Math.min(4.9999,r.p*1.005)
  const qty=Math.max(0,Math.floor(Math.min(cash*.10/limit,r.volume*.001)))
  const hurdle=qty?(charges(qty,r.p,r.p,ts)/qty+2*spread(r.p))/r.p:1
  return {limit,qty,hurdle}
}
export function execute(r,ts,cash=10000,stress=false){
  const {qty,limit}=budget(r,ts,cash)
  if(!r.entry||!qty||r.entry>=5||r.entry<.1)return null
  const factor=stress?3:1
  const buy=Math.ceil((r.entry+factor*spread(r.entry))*10000)/10000
  if(buy>limit)return null
  const exit=r.exit??r.resume
  if(!exit)return {unresolved:true}
  const sell=Math.max(0,Math.floor((exit-factor*spread(exit))*10000)/10000)
  const fee=charges(qty,buy,sell,ts)
  const pnl=money((sell-buy)*qty-fee)
  return {qty,buy,sell,delay:r.delay??0,fee:money(fee),pnl,gross:money(qty*(exit-r.entry))}
}
export function fitForest(windows){
  let seed=8367
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  const rows=windows.flatMap(w=>w.rows.filter(r=>r.change!==null).map(r=>{
    const b=budget(r,w.ts)
    return {x:r.x,y:[r.up,+(r.change>b.hurdle),clip(r.change)]}
  }))
  const nb=rows.length
  if(nb<500)throw Error('Not enough training observations')
  function build(ids,depth){
    const total=[0,0,0]
    for(const i of ids)for(let j=0;j<3;j++)total[j]+=rows[i].y[j]
    const leaf=total.map(v=>v/ids.length)
    if(!depth||ids.length<200)return leaf
    let best=0,split
    for(let t=0;t<14;t++){
      const j=Math.floor(rand()*rows[0].x.length)
      const cut=rows[ids[Math.floor(rand()*ids.length)]].x[j]
      let n=0,a=0,b=0,c=0
      for(const i of ids)if(rows[i].x[j]<=cut){
        n++;a+=rows[i].y[0];b+=rows[i].y[1];c+=rows[i].y[2]
      }
      if(n<80||ids.length-n<80)continue
      const gain=((a-n*leaf[0])**2+(b-n*leaf[1])**2+1000*(c-n*leaf[2])**2)/(n*(ids.length-n))
      if(gain>best){best=gain;split={j,cut}}
    }
    if(!split)return leaf
    const {j,cut}=split
    return {j,cut,l:build(ids.filter(i=>rows[i].x[j]<=cut),depth-1),r:build(ids.filter(i=>rows[i].x[j]>cut),depth-1)}
  }
  return Array.from({length:48},()=>build(Array.from({length:Math.min(nb,12000)},()=>Math.floor(rand()*nb)),6))
}
export function predictForest(model,x){
  const v=[0,0,0]
  for(let t of model){
    while(!Array.isArray(t))t=x[t.j]<=t.cut?t.l:t.r
    for(let j=0;j<3;j++)v[j]+=t[j]/model.length
  }
  return v
}
