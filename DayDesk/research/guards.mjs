import {get,loadRows,write} from './penny-panel.mjs'
import {rankings,portfolio,mark} from './breadth.mjs'
import {budget} from './forest.mjs'
import {evaluate} from './predictors.mjs'

// Exploratory follow-up. Same held-out dates as the main comparisons.
// Only past observable prices and model scores can affect the shortlist.
export function screen(row,t,method){
  if(!row.liquid||row.p<.1)return false
  const {hurdle}=budget(row,t)
  if(method==='friction')return hurdle<.005
  if(method==='volatility')return row.x[9]<.025&&row.p>=2&&row.x[1]>=Math.log(250000)
  if(method==='consensus')return row.scores.edge>0&&row.scores.direction>.45
  throw Error('Unknown follow-up screen')
}

function follow(fold){
  const windows=loadRows(fold,'final',{liquidOnly:true})
  mark(windows,get('fit-'+fold).models)
  const results={}
  for(const method of ['friction','volatility','consensus']){
    const filtered=windows.map(w=>({...w,rows:w.rows.filter(r=>screen(r,w.ts,method))}))
    const rank=rankings(filtered,'logistic',true).filter(t=>t.score>=.5)
    const signal=rank.some(t=>t.coverage>=2&&t.pick.up!==null)?evaluate(rank):null
    const {stats,trades}=portfolio(rank)
    const stressed=portfolio(rank,{stress:true}).stats
    results[method]={stats,trades,signal,stressed}
    console.log(fold,method,signal?.n,signal?.lift,stats.n,stats.net,stats.randomNet,stats.halted)
  }
  write('guards-'+fold,results)
}
if(import.meta.main)for(let fold=0;fold<4;fold++)follow(fold)
