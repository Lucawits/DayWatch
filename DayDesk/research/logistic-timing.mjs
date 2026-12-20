import {loadPaths} from './logistic-paths.mjs'
import {get,write} from './penny-panel.mjs'
import {exits,eligible,fill,money,step} from './logistic-fill.mjs'
import {probability} from './logistic-refit.mjs'
import {score} from './predictors.mjs'
import {dates} from './prediction-data.mjs'

const models=['original','profit','magnitude']
const sum=(a,f)=>a.reduce((s,t)=>s+f(t),0)
export function ranked(windows,spec){
  const {entry,index,guard,model}=spec
  const out=[]
  for(const w of windows){
    const rows=w.rows.filter(r=>eligible(r,entry,exits[index],guard))
    if(rows.length<3)continue
    let pick=rows[0]
    for(const r of rows){
      if(r.scores[model]>pick.scores[model]||(r.scores[model]===pick.scores[model]&&r.k<pick.k))pick=r
    }
    out.push({date:w.date,ts:w.ts,rows,pick,value:pick.scores[model]})
  }
  return out
}

export function replay(ranking,spec,{compare=false,stress=false}={}){
  const {entry,index,cut}=spec
  const exit=exits[index],trades=[]
  let cash=10000,peak=cash,dd=0,free=0,attempts=0,halt=null
  let randomNet=0,refMissing=0,before=0,hits=0,expectedHits=0,scored=0
  for(const t of ranking){
    if(t.value<cut||free>t.ts+(entry==='confirm'?step:-step))continue
    attempts++
    const trade=fill(t.pick,entry,exit,cash,stress)
    if(compare){
      const samples=t.rows.map(r=>fill(r,entry,exit,cash,stress))
      const observed=samples.filter(x=>!x?.unresolved)
      refMissing+=samples.length-observed.length
      if(observed.length)randomNet+=sum(observed,x=>x?.pnl??0)/observed.length
      // Keep the original, independent 30-minute rise label.
      const mark=r=>r.quotes[0]&&r.quotes[6]?Number(r.quotes[6][0]>r.quotes[0][0]):null
      const v=mark(t.pick),ref=t.rows.map(mark).filter(n=>n!==null)
      if(v!==null&&ref.length>=2&&entry!=='confirm'){
        hits+=v;expectedHits+=sum(ref,n=>n)/ref.length;scored++
      }
    }
    if(!trade)continue
    if(trade.unresolved){halt='Missing exit for '+t.pick.k;break}
    trades.push({...trade,k:t.pick.k,date:t.date})
    cash=money(cash+trade.pnl)
    free=trade.end
    peak=Math.max(cash,peak)
    dd=Math.max(dd,1-cash/peak)
    if(t.date<dates[50].date)before+=trade.pnl
    if(dd>=.05){halt='Drawdown';break}
  }
  const net=money(cash-10000)
  const stats={n:trades.length,attempts,net,dd,halt,
    winners:trades.filter(t=>t.pnl>0).length,symbols:new Set(trades.map(t=>t.k)).size,
    fees:money(sum(trades,t=>t.fee)),gross:money(sum(trades,t=>t.gross)),
    first:money(before),second:money(net-before),randomNet:compare?money(randomNet):null,refMissing,
    hits,expectedHits,scored,withoutBest:money(net-Math.max(0,...trades.map(t=>t.pnl)))}
  return {stats,trades}
}
function configs(i){
  const specifications=[]
  for(const model of models)for(const entry of ['tight','wide','confirm']){
    if(entry==='confirm'&&exits[i].bars>6)continue
    for(const guard of [false,true])for(const selective of [false,true]){
      specifications.push({index:i,model,entry,guard,selective})
    }
  }
  return specifications
}
function predictions(data,fold,index){
  const m=get('logistic-'+fold+'-'+index)
  for(const w of data)for(const r of w.rows){
    r.scores={original:score('logistic',m.original,r),profit:probability(m.profit,r),magnitude:probability(m.magnitude,r)}
  }
}
function sample(data,fold,stage){
  return data.map(w=>({...w,rows:w.rows.filter(r=>(r.fold===fold)===(stage==='test'))}))
}
export function validation(data,fold){
  const windows=sample(data,fold,'validation')
  const candidates=[]
  for(let i=0;i<exits.length;i++){
    predictions(windows,fold,i)
    for(const spec of configs(i)){
      const ranks=ranked(windows,spec)
      if(!ranks.length)continue
      const scores=ranks.map(t=>t.value).sort((a,b)=>a-b)
      spec.cut=spec.selective?scores[Math.floor(scores.length*.7)]:-1
      const {stats}=replay(ranks,spec)
      const qualified=stats.n>=12&&!stats.halt&&stats.net>0&&stats.withoutBest>0
      const utility=stats.n>=12&&!stats.halt?stats.withoutBest-5000*stats.dd:-1e6
      candidates.push({spec,stats,utility,qualified})
    }
  }
  const chosen=candidates.slice().sort((a,b)=>Number(b.qualified)-Number(a.qualified)||b.utility-a.utility)[0]
  write('timing-validation-'+fold,{candidates,chosen})
  console.log(fold,candidates.length,candidates.filter(c=>c.qualified).length,chosen.spec,chosen.stats.net,chosen.stats.withoutBest)
}
export function heldout(data,fold){
  const {candidates,chosen}=get('timing-validation-'+fold)
  const windows=sample(data,fold,'test')
  const result=[],details=[]
  for(let i=0;i<exits.length;i++){
    predictions(windows,fold,i)
    for(const {spec,qualified} of candidates.filter(c=>c.spec.index===i)){
      const ranks=ranked(windows,spec)
      const chosenRule=JSON.stringify(spec)===JSON.stringify(chosen.spec)
      const base=spec.entry==='tight'&&!spec.guard&&!spec.selective&&i===1&&spec.model==='original'
      const trial=replay(ranks,spec)
      const s=trial.stats
      const highlight=spec.model==='profit'&&i===2&&spec.guard&&spec.selective&&spec.entry==='wide'
      const check=chosenRule||base||highlight||(s.net>0&&s.n>=15&&!s.halt)
      const {stats,trades}=check?replay(ranks,spec,{compare:true}):trial
      const stress=check?replay(ranks,spec,{stress:true}).stats:null
      if(base&&stats.net!==get('results-'+fold).result.logistic.stats.net)throw Error('Baseline mismatch '+fold+' '+stats.net)
      const pass=qualified&&stats.n>=15&&!stats.halt&&stats.net>0&&stats.withoutBest>0&&
        stats.first>0&&stats.second>0&&stats.net>stats.randomNet&&stress&&!stress.halt&&stress.net>0
      result.push({spec,qualified,chosenRule,base,highlight,stats,stress,pass:!!pass})
      if(chosenRule||base||highlight)details.push({spec,chosenRule,base,highlight,trades})
    }
  }
  write('timing-test-'+fold,{result,details})
  const c=result.find(t=>t.chosenRule)
  console.log(fold,result.length,result.filter(t=>t.pass).length,c.qualified,c.stats.n,c.stats.net,c.stats.randomNet,c.stats.halt)
}

if(import.meta.main){
  const train=process.argv[2]==='validate'
  if(!train&&process.argv[2]!=='test')throw Error('Use validate or test')
  const data=train?loadPaths(30,40):loadPaths(40,60)
  for(let fold=0;fold<4;fold++)(train?validation:heldout)(data,fold)
}
