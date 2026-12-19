import fs from 'node:fs'
export async function history(key){
 fs.mkdirSync('history-us',{recursive:true})
 const path='history-us/'+key+'.json'
 let prior
 try{prior=JSON.parse(fs.readFileSync(path));if(Date.now()-prior.checked<900000)return prior}catch{}
 try{
 const response=await fetch('https://query1.finance.yahoo.com/v8/finance/chart/'+key+'?interval=1d&period1=0&period2='+Math.floor(Date.now()/1000),{signal:AbortSignal.timeout(15000)})
 const a=(await response.json()).chart.result[0],q=a.indicators.quote[0]
 if(a.meta.symbol!==key||a.meta.currency!=='USD')return prior
 const bars=a.timestamp.map((t,i)=>[t,q.open[i],q.high[i],q.low[i],q.close[i],q.volume[i]]).filter(b=>b.slice(1).every(n=>Number.isFinite(n)&&n>0))
 if(!bars.length)return prior
 const value={key,bars,checked:Date.now()}
 fs.writeFileSync(path,JSON.stringify(value));return value
 }catch{return prior}
}
