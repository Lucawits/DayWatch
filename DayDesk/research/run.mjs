import {load,read,save,reddit} from './hourly.mjs'
import {candidates,fit,simulate} from './models.mjs'

const groups=read('universe.json')
const extra=read('social.json')
const all=[...Object.values(groups).flat(),...extra]
if(new Set(all).size!==all.length)throw Error('Groups must not overlap')
const stages={train:['2025-02-01','2025-08-31'],validation:['2025-09-01','2025-12-31'],test:['2026-01-01','2026-12-18']}
const segments=[{label:'under10',min:1,max:10},{label:'broad',min:1,max:500}]
const info=({days,...data})=>({...data,days:days.length,from:days.at(0).date,to:days.at(-1).date})
const print=(r)=>[r.rule,r.slot,r.count,r.minimum,r.train.net,r.validation.net,r.validation.winPct,r.validation.trades,r.score]
function develop(segment){
  const a=load(groups.train,...stages.train,segment)
  const b=load(groups.validation,...stages.validation,segment)
  const weights=[0,1].map(slot=>fit(a.days,slot))
  const results=candidates().map(spec=>{
    const train=simulate(a.days,spec,weights[spec.slot],segment).summary
    const validation=simulate(b.days,spec,weights[spec.slot],segment).summary
    // Prioritize the weaker daily result, with a drawdown penalty. Never
    // discard losses or count halted portfolios as successful trials.
    const score=train.trades>=30&&validation.trades>=25&&!train.reason&&!validation.reason?
      Math.min(train.net/train.days,validation.net/validation.days)-.25*Math.max(train.dd,validation.dd):null
    return {...spec,train,validation,score}
  })
  const eligible=results.filter(r=>r.score!==null).sort((a,b)=>b.score-a.score)
  if(!eligible.length)throw Error('No candidate cleared sample requirements')
  const {rule,slot,count,minimum,longer=false}=eligible[0]
  const spec={rule,slot,count,minimum,longer}
  console.log(segment.label,info(a),info(b),results.length,eligible.length,eligible.filter(r=>r.train.net>0&&r.validation.net>0).length)
  console.table(eligible.slice(0,5).map(print))
  save(segment.label+'-selection.json',{spec,weights:weights[slot],train:info(a),validation:info(b),results})
}
function verify(segment){
  const locked=read(segment.label+'-selection.json')
  const {spec,weights}=locked
  const sample=load(groups.test,...stages.test,segment)
  const result=simulate(sample.days,spec,weights,segment)
  const stressed=simulate(sample.days,spec,weights,{...segment,bps:15}).summary
  const periods=[1,2,3,4].map(q=>{
    const ledger=result.ledger.filter(d=>Math.ceil(Number(d.date.slice(5,7))/3)===q)
    return {q,days:ledger.length,net:ledger.length?+ledger.reduce((s,d)=>s+d.net,0).toFixed(2):null}
  })
  const sorted=result.trades.map(t=>t.pnl).sort((a,b)=>b-a)
  const withoutBest=+(result.summary.net-(sorted[0]||0)).toFixed(2)
  const consistent=!result.summary.reason&&result.summary.trades>=100&&periods.every(p=>p.net>0)
    &&!stressed.reason&&stressed.net>0&&withoutBest>0
  console.log(segment.label,spec,info(sample),result.summary,periods,stressed.net,withoutBest,consistent)
  save(segment.label+'-test.json',{spec,sample:info(sample),...result,periods,stressed,withoutBest,consistent})
}
function social(){
  const mentions=reddit()
  // Auxiliary retrospective comparison only, separate from both holdouts.
  const sample=load(extra,'2025-02-01','2025-12-31',{mentions,max:500})
  const results=[]
  for(const slot of [0,1]){
    const rows=sample.days.flatMap(d=>d.rows[slot])
    const spikes=rows.filter(r=>r.x.attention?.mentions>=5&&r.x.attention.ratio>=2)
    const spec={rule:'reddit',slot,minimum:1,count:3}
    const r=simulate(sample.days,spec,null,{max:500})
    const baseline=simulate(sample.days,{...spec,rule:'redditRaw'},null,{max:500})
    results.push({slot,rows:rows.length,spikes:spikes.length,relative:r.summary,raw:baseline.summary})
  }
  console.log('Reddit',info(sample),mentions.size,JSON.stringify(results))
  save('reddit-test.json',{sample:info(sample),tickers:mentions.size,results})
}
switch(process.argv[2]){
  case 'develop':segments.forEach(develop);break
  case 'test':segments.forEach(verify);break
  case 'social':social();break
  default:throw Error('Choose develop, test or social')
}
