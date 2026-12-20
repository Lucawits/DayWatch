// Development-only exploration (2016-2020). Prints, per feature decile, the mean open-to-close return in bp
// and a day-clustered t-statistic. Nothing from 2021 onward is read.
import {loadRows} from './data.mjs'
const R=loadRows(),END=R.days.findIndex(d=>d>'2020-12-31')
const idx=[];for(let i=0;i<R.n&&R.day[i]<END;i++)idx.push(i)
const byDay=new Map();for(const i of idx){const d=R.day[i];if(!byDay.has(d))byDay.set(d,[]);byDay.get(d).push(i)}
const y=i=>Math.max(-.5,Math.min(.5,R.y[i]))
function deciles(feat,{filter=()=>true,q=10}={}){
  const per=Array.from({length:q},()=>[])
  for(const ids of byDay.values()){const s=ids.filter(filter).sort((a,b)=>feat(a)-feat(b));if(s.length<q*5)continue
    for(let k=0;k<q;k++){const part=s.slice(Math.floor(k*s.length/q),Math.floor((k+1)*s.length/q));per[k].push(part.reduce((a,i)=>a+y(i),0)/part.length)}}
  return per.map(v=>{const m=v.reduce((a,b)=>a+b,0)/v.length,sd=Math.sqrt(v.reduce((a,b)=>a+(b-m)**2,0)/(v.length-1));return [+(m*1e4).toFixed(1),+(m/sd*Math.sqrt(v.length)).toFixed(1)]})
}
const show=(name,feat,o)=>console.log(name.padEnd(28),deciles(feat,o).map(([m,t])=>`${m}(${t})`).join(' '))
console.log('dev days',byDay.size,'rows',idx.length,'| decile 1 = lowest; mean open->close bp (t)')
show('all: r1 prior-day return',i=>R.r1[i])
show('all: r5',i=>R.r5[i])
show('all: r20',i=>R.r20[i])
show('all: oc1 prior intraday',i=>R.oc1[i])
show('all: vr prior volume ratio',i=>R.vr[i])
show('all: vol20',i=>R.vol20[i])
show('vr>2: r1',i=>R.r1[i],{filter:i=>R.vr[i]>2,q:5})
show('vr>3: r1',i=>R.r1[i],{filter:i=>R.vr[i]>3,q:5})
show('r1 scaled by vol20',i=>R.r1[i]/R.vol20[i])
show('oc1 scaled by vol20',i=>R.oc1[i]/R.vol20[i])
show('px<20: r1',i=>R.r1[i],{filter:i=>R.px[i]<20})
show('dv>1e8: r1',i=>R.r1[i],{filter:i=>R.dv[i]>1e8})
