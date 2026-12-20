import {loadPaths} from './logistic-paths.mjs'
import {get,write} from './penny-panel.mjs'
import {exits,eligible,fill,slip} from './logistic-fill.mjs'

const sigmoid=x=>1/(1+Math.exp(-x))
const clamp=x=>Math.max(-4,Math.min(4,x))
function extras(r){
  const cost=(.0102+2*slip(r.p))/r.p
  const trend=r.x[3],range=r.x[9],vol=r.x[11]
  return [...r.x,Math.log(cost),cost/(.005+vol),Math.max(0,trend),
    trend/(.005+range),range*range,vol*r.x[10]]
}

export function probability(model,r,raw=extras(r)){
  let z=model.w[0]
  for(let i=0;i<raw.length;i++)z+=model.w[i+1]*clamp((raw[i]-model.mean[i])/model.sd[i])
  return sigmoid(z)
}
export function fitPayoff(rows){
  const n=rows.length,m=rows[0].x.length
  const mean=Array(m).fill(0),sd=Array(m).fill(0)
  for(const r of rows)for(let j=0;j<m;j++)mean[j]+=r.x[j]/n
  for(const r of rows)for(let j=0;j<m;j++)sd[j]+=(r.x[j]-mean[j])**2/n
  for(let j=0;j<m;j++)sd[j]=Math.sqrt(sd[j])||1
  const xs=new Float64Array(n*m)
  for(let i=0;i<n;i++)for(let j=0;j<m;j++)xs[i*m+j]=clamp((rows[i].x[j]-mean[j])/sd[j])
  const fit=weighted=>{
    const w=new Float64Array(m+1),g=new Float64Array(m+1)
    const weights=Float64Array.from(rows,r=>weighted?Math.min(Math.abs(r.y),.10):1)
    const total=weights.reduce((a,b)=>a+b,0)
    if(total<=0)throw Error('No nonzero training returns')
    for(let iter=0;iter<45;iter++){
      g.fill(0)
      for(let i=0;i<n;i++){
        let z=w[0]
        const off=i*m
        for(let j=0;j<m;j++)z+=xs[off+j]*w[j+1]
        const e=weights[i]*((rows[i].y>0?1:0)-sigmoid(z))
        g[0]+=e
        for(let j=0;j<m;j++)g[j+1]+=e*xs[off+j]
      }
      for(let j=0;j<=m;j++)w[j]+=.3*(g[j]/total-(j?.015*w[j]:0))
    }
    return {w:[...w],mean,sd,n}
  }
  return {profit:fit(false),magnitude:fit(true)}
}
if(import.meta.main){
  const windows=loadPaths(0,30)
  for(let i=0;i<exits.length;i++){
    const exit=exits[i],rows=[]
    for(const w of windows)for(const r of w.rows){
      if(!eligible(r,'wide',exit,false))continue
      const t=fill(r,'wide',exit)
      if(!t||t.unresolved)continue
      rows.push({fold:r.fold,x:extras(r),y:t.pnl/(t.qty*t.buy)})
    }
    for(let fold=0;fold<4;fold++){
      const other=rows.filter(r=>r.fold!==fold)
      const fitted=fitPayoff(other)
      write('logistic-'+fold+'-'+i,{...fitted,original:get('fit-'+fold).models.logistic})
    }
    console.log(i,rows.length)
  }
}
