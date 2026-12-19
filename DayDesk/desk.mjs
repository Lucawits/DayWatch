import {history} from './history.mjs'
import fs from 'node:fs'
import {createServer} from 'node:http'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
export const list=JSON.parse(fs.readFileSync('list.json'))
let blocked=0
export async function download(key){
 if(blocked>Date.now())return
 try{
 const r=await fetch('https://query1.finance.yahoo.com/v8/finance/chart/'+key+'?range=5d&interval=5m',{signal:AbortSignal.timeout(8500)})
 if([429,403].includes(r.status))blocked=Date.now()+900000
 if(!r.ok)return
 const a=(await r.json()).chart.result[0],q=a.indicators.quote[0]
 if(a.meta.symbol!==key||a.meta.currency!=='CAD')return
 const bars=a.timestamp.map((t,i)=>[t,...['open','high','low','close','volume'].map(k=>q[k][i])]).filter(b=>b[0]+300<=Date.now()/1000&&b[5]>0&&b.slice(1).every(x=>x>0)&&b[2]>=Math.max(b[1],b[4])&&b[3]<=Math.min(b[1],b[4])).map(b=>b.map(n=>+n.toFixed(5)))
 if(bars.length)return {key,bars,checked:Date.now()}
 }catch{}
}
const cache=JSON.parse(fs.existsSync('bars.json')?fs.readFileSync('bars.json'):'{}')
if(process.argv.includes('--seed')){
 const q=[...new Set([...list.filter(x=>!['ETP','CDR','Closed-End Funds'].includes(x.sector)).slice(0,55).map(x=>x.key),...list.filter(x=>x.ex==='TSXV').slice(0,14).map(x=>x.key),...list.filter(x=>x.ex==='CSE').slice(0,10).map(x=>x.key),...list.filter(x=>x.size<80000000&&x.size>20000000).slice(0,18).map(x=>x.key)])]
 async function run(){while(q.length&&!blocked){let k=q.shift(),a=await download(k);if(a)cache[k]=a;await new Promise(r=>setTimeout(r,400))}}
 await Promise.all([run(),run(),run()]);fs.writeFileSync('bars.json',JSON.stringify(cache));console.log(Object.keys(cache).length)
}else{
let pending=0
createServer(async(req,res)=>{
 if(req.headers.host!=='127.0.0.1:8768'||req.method!=='GET')return res.writeHead(403).end()
 const send=v=>{res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(v))}
 if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(fs.readFileSync('index.html'))}
 if(req.url==='/data')return send({list,cache})
 if(req.url.startsWith('/history/')){const key=req.url.slice(9);if(list.some(d=>d.key===key))return send(await history(key)||null)}
 const k=req.url.slice(1)
 if(!list.some(d=>d.key===k))return res.writeHead(404).end()
 if(pending<4&&!(Date.now()-cache[k]?.checked<60000)){
 pending++;const a=await download(k);pending--
 if(a){cache[k]=a;try{fs.writeFileSync('bars.json',JSON.stringify(cache))}catch{}}
 }
 send(cache[k]||null)
}).listen(8768,'127.0.0.1')
}

