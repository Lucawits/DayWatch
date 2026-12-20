import {read,save,sample} from './prediction-data.mjs'
import {rank,evaluate} from './predictors.mjs'
import {CostModel} from '../quant/src/costs.mjs'

const fees=new CostModel()
const avg=a=>a.reduce((s,v)=>s+v,0)/a.length
const cents=v=>Math.round(v*100)/100
const friction=p=>Math.max(p*.0005,p>=1?.0025:.000025)
const adverse=(p,side)=>side==='buy'?Math.ceil((p+friction(p))*1e4)/1e4:Math.floor((p-friction(p))*1e4)/1e4
const charges=(qty,buy,sell,t)=>fees.fees('buy',qty,buy,t)+fees.fees('sell',qty,sell,t+1800000)
export function calibrate(ranking){
  // Freeze the validation estimate before viewing final prices. Scores
  // are raw classification outputs, not promised win probabilities.
  const rows=ranking.filter(t=>t.score>=.5&&t.pick.change!==null)
  return {n:rows.length,estimate:rows.length?avg(rows.map(t=>Math.max(-.03,Math.min(.03,t.pick.change)))):0}
}
export function paper(ranking,band,mode){
  let cash=10000,peak=cash,dd=0,halted=null,freeAt=0,blocked=0,rejected=0,eligible=0
  const trades=[]
  for(const t of ranking){
    const {pick:r,score,ts}=t
    if(ts-300000<freeAt)continue
    if(mode!=='all'&&score<.5)continue
    eligible++
    // Price, size and the cost gate use only information known at signal time.
    const limit=Math.min(4.9999,r.p*1.005)
    const qty=Math.floor(Math.min(cash*.1/limit,r.volume*.001))
    if(qty<1){rejected++;continue}
    const hurdle=(charges(qty,r.p,r.p,ts)/qty+2*friction(r.p))/r.p
    if(mode==='guarded'&&(band.n<10||band.estimate<=hurdle)){blocked++;continue}
    if(!r.entry||r.entry<.1||adverse(r.entry,'buy')>limit){rejected++;continue}
    if(!r.exit){halted='Missing exit for '+r.symbol;break}
    const buy=adverse(r.entry,'buy'),sell=adverse(r.exit,'sell')
    const fee=charges(qty,buy,sell,ts)
    const pnl=cents(qty*(sell-buy)-fee)
    const gross=cents(qty*(r.exit-r.entry))
    cash=cents(cash+pnl)
    peak=Math.max(cash,peak)
    dd=Math.max(dd,1-cash/peak)
    trades.push({symbol:r.symbol,ts,qty,buy,sell,fee:cents(fee),pnl,gross,cash})
    freeAt=ts+1800000
    if(dd>=.05){halted='5% drawdown';break}
  }
  return {mode,trades,eligible,blocked,rejected,halted,dd,wins:trades.filter(t=>t.pnl>0).length,
    gross:cents(trades.reduce((n,t)=>n+t.gross,0)),net:cents(cash-10000),cash}
}

if(import.meta.main){
  const {name,model}=read('forecast/model.json')
  const v=read('forecast/validation.json')
  if(v.name!==name||name!=='boost')throw Error('Frozen model mismatch')
  const band=calibrate(v.ranking)
  const {windows,info}=sample(['E'],40,60)
  const ranking=rank(windows,name,model)
  const result=evaluate(ranking)
  const split=[evaluate(ranking.filter(t=>t.date<[...new Set(ranking.map(x=>x.date))][10])),
    evaluate(ranking.filter(t=>t.date>=[...new Set(ranking.map(x=>x.date))][10]))]
  const simulations=['guarded','confidence','all'].map(mode=>paper(ranking,band,mode))
  const evidence=result.low>0&&split.every(r=>r.lift>0)
  console.log(info,result,split,band,evidence)
  console.table(simulations.map(({trades,...s})=>({...s,trades:trades.length})))
  save('final',{name,info,result,split,band,evidence,simulations,ranking})
}
