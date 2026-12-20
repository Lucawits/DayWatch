import {history} from './history.mjs'
import fs from 'node:fs'
import {createServer} from 'node:http'
import {fileURLToPath} from 'node:url'
import {AutomationService,CachedMarketData} from './automation/service.mjs'
import {BotService} from './bot/service.mjs'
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
 if(a.meta.symbol!==key||a.meta.currency!=='USD')return
 const bars=a.timestamp.map((t,i)=>[t,...['open','high','low','close','volume'].map(k=>q[k][i])]).filter(b=>b[0]+300<=Date.now()/1000&&b[5]>0&&b.slice(1).every(x=>x>0)&&b[2]>=Math.max(b[1],b[4])&&b[3]<=Math.min(b[1],b[4])).map(b=>b.map(n=>+n.toFixed(5)))
 if(bars.length)return {key,bars,checked:Date.now()}
 }catch{}
}
const cache=JSON.parse(fs.existsSync('bars.json')?fs.readFileSync('bars.json'):'{}')
if(process.argv.includes('--seed')){
 const q=list.slice(0,200).map(x=>x.key)
 async function run(){while(q.length&&!blocked){let k=q.shift(),a=await download(k);if(a)cache[k]=a;await new Promise(r=>setTimeout(r,400))}}
 await Promise.all([run(),run(),run()]);fs.writeFileSync('bars.json',JSON.stringify(cache));console.log(Object.keys(cache).length)
}else{
let pending=0
const requests=new Map()
async function refreshSymbol(k){
 if(requests.has(k))return requests.get(k)
 if(pending>=4||Date.now()-cache[k]?.checked<60000)return cache[k]||null
 pending++
 const request=(async()=>{
  try{
   const a=await download(k)
   if(a){cache[k]=a;try{fs.writeFileSync('bars.json',JSON.stringify(cache))}catch{}}
   return cache[k]||null
  }finally{pending--;requests.delete(k)}
 })()
 requests.set(k,request)
 return request
}
const automation=new AutomationService({
 provider:new CachedMarketData({directory:list,getCache:()=>cache,refreshSymbol,source:'DayWatch market data (Yahoo Finance, may be delayed)'}),
 storageDir:'.automation'
})
const bot=new BotService()
function researchReport(){
 return fs.existsSync('.automation/research.html')?'.automation/research.html':'research/snapshot/research.html'
}
async function readJson(req){
 let size=0
 const chunks=[]
 for await(const chunk of req){
  size+=chunk.length
  if(size>16384)throw Error('Request is too large.')
  chunks.push(chunk)
 }
 return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
createServer(async(req,res)=>{
 if(req.headers.host!=='127.0.0.1:8768')return res.writeHead(403).end()
 const send=(v,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(v))}
 if(req.url==='/automation/control'){
  if(req.method!=='POST'||req.headers.origin!=='http://127.0.0.1:8768'||!req.headers['content-type']?.startsWith('application/json'))return res.writeHead(403).end()
  try{
   const body=await readJson(req)
   return send(body.action==='start'?await automation.start(body):automation.control(body.action))
  }catch(error){return send({error:error.message},400)}
 }
 if(req.url==='/bot/control'||req.url==='/bot/keys'){
  if(req.method!=='POST'||req.headers.origin!=='http://127.0.0.1:8768'||!req.headers['content-type']?.startsWith('application/json'))return res.writeHead(403).end()
  try{
   const body=await readJson(req)
   if(req.url==='/bot/keys')return send(await bot.saveKeys(body))
   return send(body.action==='start'?bot.start():body.action==='stop'?await bot.stop():{error:'Unknown action'})
  }catch(error){return send({error:error.message},400)}
 }
 if(req.method!=='GET')return res.writeHead(403).end()
 if(req.url==='/bot/state')return send(await bot.state())
 if(req.url==='/bot'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});return res.end(fs.readFileSync('bot.html'))}
 if(req.url==='/automation/state')return send(automation.state())
 if(req.url==='/automation/metadata')return send({...automation.metadata,researchAvailable:fs.existsSync(researchReport())})
 if(req.url==='/research'){
   try{
     const report=fs.readFileSync(researchReport())
     res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
       'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"})
     return res.end(report)
   }catch{return res.writeHead(404).end('Research report unavailable.')}
 }
 if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(fs.readFileSync('index.html'))}
 // Explicit static routes only; no arbitrary file reads or external animation scripts.
 const assets={'/workspace.css':['workspace.css','text/css; charset=utf-8'],'/workspace.js':['workspace.js','text/javascript; charset=utf-8'],'/automation.css':['automation.css','text/css; charset=utf-8'],'/automation-ui.js':['automation-ui.js','text/javascript; charset=utf-8'],'/assets/motion.js':['node_modules/motion/dist/motion.js','text/javascript; charset=utf-8'],'/bot.css':['bot.css','text/css; charset=utf-8'],'/bot.js':['bot.js','text/javascript; charset=utf-8']}
 if(Object.hasOwn(assets,req.url)){
  const [file,type]=assets[req.url]
  let content
  try{content=fs.readFileSync(file)}catch(error){
   if(req.url==='/assets/motion.js'&&error.code==='ENOENT')content='/* Motion is optional: run npm install to enable it. Native transitions remain available. */'
   else return res.writeHead(error.code==='ENOENT'?404:500).end()
  }
  res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
  return res.end(content)
 }
 if(req.url==='/data')return send({list,cache})
 if(req.url.startsWith('/history/')){const key=req.url.slice(9);if(list.some(d=>d.key===key))return send(await history(key)||null)}
 const k=req.url.slice(1)
 if(!list.some(d=>d.key===k))return res.writeHead(404).end()
 send(await refreshSymbol(k))
}).listen(8768,'127.0.0.1')
}

