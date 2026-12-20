import {loadRows,get,write,counts} from './penny-panel.mjs'
import {fit,score,evaluate} from './predictors.mjs'
import {fitForest,predictForest,budget,execute} from './forest.mjs'
import {dates} from './prediction-data.mjs'

const methods=['momentum','reversal','periodic','logistic','boost','direction','profit','edge']
const sum=a=>a.reduce((s,x)=>s+x,0)
const avg=a=>sum(a)/a.length
const money=x=>Math.round(x*100)/100

export function mark(windows,models){
  for(const w of windows){
    for(const r of w.rows){
      const [dir,profit,gross]=predictForest(models.forest,r.x)
      const hurdle=budget(r,w.ts).hurdle
      r.scores={direction:dir,profit,edge:gross-hurdle}
      for(const name of methods.slice(0,5))r.scores[name]=score(name,models[name],r)
    }
  }
}
export function rankings(windows,name,liquid){
  const out=[]
  for(const w of windows){
    const rows=liquid?w.rows.filter(r=>r.liquid&&r.p>=.1):w.rows
    if(rows.length<3)continue
    const pick=rows.reduce((a,b)=>a.scores[name]>b.scores[name]||(a.scores[name]===b.scores[name]&&a.symbol<b.symbol)?a:b)
    const valid=rows.filter(r=>r.up!==null)
    out.push({date:w.date,ts:w.ts,pick,rows,score:pick.scores[name],coverage:valid.length,
      base:avg(valid.map(r=>r.up)),baseRet:avg(valid.map(r=>r.change))})
  }
  return out
}
export function portfolio(ranked,{cut=-Infinity,stress=false,fill=execute}={}){
  let cash=10000,peak=cash,last=0,dd=0,halted=null,skipped=0,randomNet=0,attempts=0
  const trades=[],actual=[]
  for(const t of ranked){
    // No simultaneous orders: the previous trade must have finished
    // by the decision, five minutes before the next possible fill.
    if(t.score<cut||t.ts-300000<last)continue
    attempts++
    // The reference portfolio selects one uniform candidate per identical
    // decision using the same budget. Rejected buys earn zero. Report
    // missing exits separately rather than filling at an invented price.
    const ref=t.rows.map(r=>fill(r,t.ts,cash,stress))
    skipped+=ref.filter(r=>r?.unresolved).length
    const usable=ref.filter(r=>!r?.unresolved)
    if(usable.length)randomNet+=avg(usable.map(r=>r?.pnl??0))
    const trade=fill(t.pick,t.ts,cash,stress)
    if(!trade)continue
    if(trade.unresolved){halted='Missing exit '+t.pick.symbol;break}
    cash=money(cash+trade.pnl)
    last=t.ts+1800000+trade.delay*300000
    peak=Math.max(cash,peak)
    dd=Math.max(dd,1-cash/peak)
    actual.push(t)
    trades.push({...trade,symbol:t.pick.symbol,date:t.date,ts:t.ts,cash})
    if(dd>=.05){halted='5% drawdown';break}
  }
  const net=money(cash-10000)
  const byHalf=[0,1].map(i=>money(sum(trades.filter(t=>Number(t.date>=dates[50].date)===i).map(t=>t.pnl))))
  const stats={attempts,delayed:trades.filter(t=>t.delay>0).length,n:trades.length,net,dd,halted,skipped,randomNet:money(randomNet),byHalf,
    wins:trades.filter(t=>t.pnl>0).length,withoutBest:money(net-Math.max(0,...trades.map(t=>t.pnl))),
    gross:money(sum(trades.map(t=>t.gross))),fees:money(sum(trades.map(t=>t.fee))),
    symbols:new Set(trades.map(t=>t.symbol)).size}
  return {stats,trades}
}

function train(fold){
  const set=loadRows(fold,'training',{liquidOnly:true})
  const train=set.flatMap(w=>w.rows).filter(r=>r.up!==null)
  const models={...fit(set),forest:fitForest(set)}
  const tune=loadRows(fold,'validation',{liquidOnly:true})
  mark(tune,models)
  const candidates=[]
  for(const name of methods){
    const ranked=rankings(tune,name,true)
    const sorted=ranked.map(t=>t.score).sort((a,b)=>a-b)
    for(const cut of [-1e6,sorted[Math.floor(sorted.length*.7)]]){
      const selected=ranked.filter(t=>t.score>=cut)
      const signal=evaluate(selected)
      const {stats}=portfolio(ranked,{cut})
      const criterion=stats.n>=10&&!stats.halted?Math.min(stats.net,stats.net-stats.randomNet)/stats.n+10*signal.lift:-1e6
      candidates.push({name,cut,criterion,stats,signal})
    }
  }
  candidates.sort((a,b)=>b.criterion-a.criterion)
  const winner=candidates[0]
  const qualified=winner.criterion>-1e6&&winner.signal.lift>0&&winner.stats.net>Math.max(0,winner.stats.randomNet)
  console.log('Fold',fold,train.length,winner.name,winner.cut,winner.stats.net,winner.signal.lift,qualified)
  write('fit-'+fold,{models,candidates,train:train.length,qualified})
}
function test(fold){
  const {models,candidates,qualified}=get('fit-'+fold)
  const windows=loadRows(fold,'final')
  mark(windows,models)
  const winner=candidates[0]
  const result={}
  for(const name of [...methods,'selected']){
    const id=name==='selected'?winner.name:name,cut=name==='selected'?winner.cut:-1e6
    const broad=rankings(windows,id,false).filter(t=>t.score>=cut)
    const filtered=rankings(windows,id,true).filter(t=>t.score>=cut)
    if(!filtered.length){result[name]=null;continue}
    const {trades,stats}=portfolio(filtered)
    const stressed=portfolio(filtered,{stress:true}).stats
    const all=evaluate(broad),liquid=evaluate(filtered)
    const halves=[0,1].map(i=>{
      const z=filtered.filter(t=>Number(t.date>=dates[50].date)===i&&t.pick.up!==null&&t.coverage>=2)
      return z.length?avg(z.map(t=>t.pick.up-t.base)):null
    })
    const pass=stats.n>=20&&!stats.halted&&stats.net>Math.max(0,stats.randomNet)&&
      stats.withoutBest>0&&stressed.net>0&&!stressed.halted&&stats.byHalf.every(x=>x>0)&&
      liquid.lift>0&&halves.every(x=>x>0)&&all.lift>0&&(name!=='selected'||qualified)
    result[name]={id,all,liquid,stats,stressed,pass,halves,trades,
      daily:filtered.filter(t=>t.pick.up!==null&&t.coverage>=2).map(t=>[t.date,t.pick.up-t.base])}
  }
  // Every scored symbol is evaluated by a model trained on other symbols.
  const inventory={}
  for(const w of windows)for(const r of w.rows){
    const row=inventory[r.symbol]??={forecasts:0,scored:0,gains:0,liquid:0,up:0}
    row.forecasts++
    if(r.liquid&&r.p>=.1)row.liquid++
    if(r.up!==null){row.scored++;row.gains+=r.change;row.up+=r.up}
  }
  // Per-ticker audit across all observed windows, including thin trades.
  for(const name of methods){
    for(const w of windows){
      const rs=w.rows.slice().sort((a,b)=>b.scores[name]-a.scores[name]||a.symbol.localeCompare(b.symbol))
      for(let i=0;i<rs.length;i++){
        const r=rs[i],v=inventory[r.symbol]
        v.ranks??={}
        const record=v.ranks[name]??={sum:0,top:0,scored:0,wins:0}
        record.sum+=i/rs.length
        if(i<Math.ceil(rs.length*.1)){
          record.top++
          if(r.up!==null){record.scored++;record.wins+=r.up}
        }
      }
    }
  }
  write('results-'+fold,{result,inventory})
  console.log('Test',fold,Object.keys(inventory).length)
}

// Correct for looking at many techniques. Session-level resampling keeps
// all four folds and simultaneous ranks together in each sampled session.
function interval(folds){
  const days=new Map()
  for(const {daily} of folds)for(const [date,lift] of daily){
    const d=days.get(date)??[0,0]
    d[0]+=lift;d[1]++
    days.set(date,d)
  }
  const v=[...days.values()],samples=[]
  let seed=15481
  for(let i=0;i<10000;i++){
    let n=0,a=0
    for(let j=0;j<v.length;j++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      const row=v[Math.floor(v.length*seed/4294967296)]
      a+=row[0];n+=row[1]
    }
    samples.push(a/n)
  }
  samples.sort((a,b)=>a-b)
  const tail=Math.floor(10000*.025/(methods.length+1))
  return [samples[tail],samples[9999-tail]]
}
function combine(){
  const sets=[0,1,2,3].map(i=>get('results-'+i))
  const results={}
  for(const name of [...methods,'selected']){
    const folds=sets.map(s=>s.result[name]).filter(Boolean)
    if(!folds.length)continue
    const [low,high]=interval(folds)
    const total=sum(folds.map(x=>x.liquid.n))
    const rate=sum(folds.map(x=>x.liquid.hits))/total
    const base=sum(folds.map(x=>x.liquid.n*x.liquid.base))/total
    results[name]={rate,base,total,low,high,positive:folds.filter(f=>f.stats.net>0).length,
      beat:folds.filter(f=>f.liquid.lift>0).length,pass:folds.length===4&&low>0&&folds.every(f=>f.pass),
      meanNet:avg(folds.map(f=>f.stats.net)),meanRandom:avg(folds.map(f=>f.stats.randomNet))}
  }
  const info=counts(get('symbols'))
  console.log(info)
  console.table(results)
  write('summary',{info,results})
}
if(import.meta.main){
  const job=process.argv[2]
  if(job==='combine')combine()
  else if(['train','test'].includes(job)){
    for(const i of process.argv[3]?[Number(process.argv[3])]:[0,1,2,3])job==='train'?train(i):test(i)
  }else throw Error('Use train, test or combine')
}
