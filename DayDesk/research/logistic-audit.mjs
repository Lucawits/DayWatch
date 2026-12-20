import {get,loadRows,write} from './penny-panel.mjs'
import {score} from './predictors.mjs'
import {rankings} from './breadth.mjs'
import {execute} from './forest.mjs'
const money=v=>Math.round(100*v)/100
function audit(fold){
  const windows=loadRows(fold,'final',{liquidOnly:true})
  const model=get('fit-'+fold).models.logistic
  for(const w of windows)for(const r of w.rows)r.scores={logistic:score('logistic',model,r)}
  const ranked=rankings(windows,'logistic',true)
  const base=get('results-'+fold).result.logistic
  let cash=10000,free=0,peak=cash,stopped=false
  const decisions=[]
  for(const t of ranked){
    const r=t.pick
    const order=execute(r,t.ts,cash)
    const reason=stopped?'halted':free>t.ts-300000?'busy':!order?'missed':'filled'
    decisions.push({k:r.symbol,ts:t.ts,reason,up:r.up,move:r.change,price:r.p,actual:reason==='filled'?order:null})
    if(reason!=='filled')continue
    if(order.unresolved)throw Error('Unresolved replay')
    cash=money(cash+order.pnl)
    free=t.ts+1800000+order.delay*300000
    peak=Math.max(peak,cash)
    if(cash<=.95*peak)stopped=true
  }
  if(money(cash-10000)!==base.stats.net)throw Error('Audit mismatch')
  return decisions
}
export function auditReport(){
  const data=[0,1,2,3].flatMap(audit)
  const counts={}
  for(const reason of ['filled','missed','busy','halted']){
    const rows=data.filter(d=>d.reason===reason),marks=rows.filter(d=>d.up!==null)
    counts[reason]={count:rows.length,measured:marks.length,risers:marks.filter(d=>d.up).length,
      mean:marks.reduce((s,d)=>s+d.move,0)/marks.length}
  }
  const fills=data.map(d=>d.actual).filter(Boolean)
  const totals=set=>({
    n:set.length,gross:money(set.reduce((n,t)=>n+t.gross,0)),fees:money(set.reduce((n,t)=>n+t.fee,0)),
    pnl:money(set.reduce((n,t)=>n+t.pnl,0))})
  const summary={counts,all:totals(fills),grossWinners:totals(fills.filter(t=>t.gross>0)),
    delayed:totals(fills.filter(t=>t.delay)),winners:totals(fills.filter(t=>t.pnl>0)),
    losers:totals(fills.filter(t=>t.pnl<0))}
  write('logistic-audit',summary)
  console.log(summary)
}
if(import.meta.main)auditReport()
