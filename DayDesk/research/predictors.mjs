const sum=a=>a.reduce((s,v)=>s+v,0)
const avg=a=>sum(a)/a.length
const sigmoid=z=>1/(1+Math.exp(-z))
const clip=v=>Math.max(-4,Math.min(4,v))
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0)
function scale(x,m){return [1,...x.map((v,i)=>clip((v-m.mean[i])/m.sd[i]))]}
function logistic(rows){
  const cols=rows[0].x.map((_,i)=>rows.map(r=>r.x[i]))
  const mean=cols.map(avg)
  const sd=cols.map((c,i)=>Math.sqrt(avg(c.map(v=>(v-mean[i])**2)))||1)
  const w=Array(cols.length+1).fill(0)
  const model={mean,sd,w}
  const xs=rows.map(r=>scale(r.x,model))
  for(let j=0;j<100;j++){
    const g=w.map(()=>0)
    for(let i=0;i<xs.length;i++){
      const e=rows[i].up-sigmoid(dot(xs[i],w))
      for(let k=0;k<w.length;k++)g[k]+=e*xs[i][k]
    }
    for(let k=0;k<w.length;k++)w[k]+=.24*(g[k]/rows.length-(k?.02*w[k]:0))
  }
  return model
}
function value(tree,x){
  while(typeof tree!=='number')tree=x[tree.j]<=tree.cut?tree.left:tree.right
  return tree
}
// Depth-two logistic gradient boosting with fixed quantile splits,
// shrinkage and a minimum leaf size to limit small-sample fitting.
function boost(rows){
  const p=avg(rows.map(r=>r.up)),bias=Math.log(p/(1-p))
  const cuts=rows[0].x.map((_,j)=>{
    const v=rows.map(r=>r.x[j]).sort((a,b)=>a-b)
    return [...new Set(Array.from({length:9},(_,i)=>v[Math.floor(v.length*(i+1)/10)]))]
  })
  const trees=[],logits=rows.map(()=>bias)
  const ids=rows.map((_,i)=>i)
  for(let iter=0;iter<32;iter++){
    const prob=logits.map(sigmoid),grad=prob.map((p,i)=>rows[i].up-p),hess=prob.map(p=>p*(1-p))
    function grow(set,depth){
      let g=0,h=0
      for(const i of set){g+=grad[i];h+=hess[i]}
      const leaf=.12*g/(h+10)
      if(!depth||set.length<200)return leaf
      let best=g*g/(h+10),split
      for(let j=0;j<cuts.length;j++){
        const bins=cuts[j],gs=Array(bins.length+1).fill(0),hs=gs.slice(),ns=gs.slice()
        for(const i of set){
          let k=0
          while(k<bins.length&&rows[i].x[j]>bins[k])k++
          gs[k]+=grad[i];hs[k]+=hess[i];ns[k]++
        }
        let a=0,b=0,n=0
        for(let k=0;k<bins.length;k++){
          a+=gs[k];b+=hs[k];n+=ns[k]
          if(n<100||set.length-n<100)continue
          const gain=a*a/(b+10)+(g-a)**2/(h-b+10)
          if(gain>best){best=gain;split={j,cut:bins[k]}}
        }
      }
      if(!split)return leaf
      const {j,cut}=split
      return {j,cut,left:grow(set.filter(i=>rows[i].x[j]<=cut),depth-1),
        right:grow(set.filter(i=>rows[i].x[j]>cut),depth-1)}
    }
    const tree=grow(ids,2)
    trees.push(tree)
    for(const i of ids)logits[i]+=value(tree,rows[i].x)
  }
  return {bias,trees}
}
export function fit(windows){
  const rows=windows.flatMap(m=>m.rows).filter(r=>r.up!==null)
  if(rows.length<500)throw Error('Too few labels')
  return {momentum:{},reversal:{},periodic:{},logistic:logistic(rows),boost:boost(rows)}
}
export function score(name,model,r){
  if(name==='momentum')return r.ret
  if(name==='reversal')return -r.ret
  if(name==='periodic')return r.periodic
  if(name==='logistic')return sigmoid(dot(scale(r.x,model),model.w))
  if(name==='boost')return sigmoid(model.bias+sum(model.trees.map(t=>value(t,r.x))))
  throw Error('Unknown model')
}

export function rank(windows,name,model){
  return windows.map(m=>{
    const sorted=m.rows.map(r=>({r,v:score(name,model,r)}))
      .sort((a,b)=>b.v-a.v||a.r.symbol.localeCompare(b.r.symbol))
    // Never replace an unobserved winner with the next highest score.
    const valid=sorted.filter(t=>t.r.up!==null)
    const top=sorted[0]
    return {date:m.date,ts:m.ts,pick:top.r,score:top.v,coverage:valid.length,
      base:avg(valid.map(t=>t.r.up)),baseRet:avg(valid.map(t=>t.r.change))}
  })
}

// Resample whole sessions to keep correlated half-hours together.
export function evaluate(ranking){
  const known=ranking.filter(t=>t.pick.up!==null&&t.coverage>=2)
  if(!known.length)throw Error('No comparable forecasts')
  const days=new Map()
  for(const t of known){
    const row=days.get(t.date)??[0,0]
    row[0]+=t.pick.up-t.base;row[1]++
    days.set(t.date,row)
  }
  const clusters=[...days.values()],samples=[]
  let seed=11007
  for(let j=0;j<3000;j++){
    let n=0,lift=0
    for(let i=0;i<clusters.length;i++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      const [s,m]=clusters[Math.floor(seed/4294967296*clusters.length)]
      lift+=s;n+=m
    }
    samples.push(lift/n)
  }
  samples.sort((a,b)=>a-b)
  const hits=sum(known.map(t=>t.pick.up))
  const base=avg(known.map(t=>t.base))
  return {n:known.length,skipped:ranking.length-known.length,days:days.size,hits,rate:hits/known.length,base,
    lift:hits/known.length-base,low:samples[75],high:samples[2924],
    meanReturn:avg(known.map(t=>t.pick.change)),baseReturn:avg(known.map(t=>t.baseRet)),
    picks:new Set(known.map(t=>t.pick.symbol)).size}
}
