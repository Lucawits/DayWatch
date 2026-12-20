// Momentum v2: better decisions, chosen on 2024–2026 and tested once on 2017–2023 (DECISIONS.md).
//   node research/momentum/decide.mjs index       SPY and IWM 1-minute bars for every day with candidates
//   node research/momentum/decide.mjs ticks       SIP prints for ambiguous minutes of every dev shadow trade
//   node research/momentum/decide.mjs select      shadow trades, walk-forward filters, the grid; freezes the choice
//   node research/momentum/decide.mjs fetch-test  2017–2023 candidates and 1-minute bars (only after select is committed)
//   node research/momentum/decide.mjs test        the single test run (refuses to run twice)
// Read-only data calls; keys from DAYWATCH_DATA_KEY / _SECRET.
import fs from 'node:fs'
import zlib from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {openUtc,etDate} from '../daily/fetch.mjs'
import {P,arm,play,shares} from './rules.mjs'
import {features,NAMES} from './features.mjs'
import {fitLogistic,scoreLogistic,auc} from '../../quant/src/ml/models.mjs'
import {CASES,EQUITY,session,summarize,candidatesFor,toBars,printsFrom,printKey,fetchPrints,months,load,save,has,pages,daily,minute} from './replay.mjs'

const STORE=new URL('../../.automation/momentum/',import.meta.url),TEST_ROOT=new URL('test/',STORE)
const DAILY=new URL('../../.automation/daily/daily/',import.meta.url),RESULTS=new URL('results/',import.meta.url)
export const DEV={from:'2024-01-02',to:'2026-12-18',scored:'2024-07-01'}
export const TEST={from:'2017-01-03',to:'2023-12-29',since:'2016-11-01'}
export const COMBOS=[
  {id:'stop-fixed',entry:'stop',exit:'fixed',rr:2},     // the current rules
  {id:'stop-trail',entry:'stop',exit:'trail',rr:1.5},
  {id:'limit-fixed',entry:'limit',exit:'fixed',rr:2},
  {id:'limit-trail',entry:'limit',exit:'trail',rr:1.5}]
export const KEEP=[.5,.3,.15],FIT={l2:1,iters:800,lr:.3},MIN_TRADES=300,WIN_R=.5
const money=x=>Math.round(x*100)/100,iso=t=>new Date(t).toISOString()
const base=CASES.base

// ---- pure pieces (tested) ---------------------------------------------------------------------------
export const quarter=d=>`${d.slice(0,4)}Q${Math.floor((+d.slice(5,7)-1)/3)+1}`
export const quarterStart=q=>`${q.slice(0,4)}-${String((+q[5]-1)*3+1).padStart(2,'0')}-01`
// Training rows for quarter q: strictly earlier days only.
export const trainFor=(rows,q)=>rows.filter(r=>r.d<quarterStart(q))
// Score cut-off that keeps the top `keep` share of the training scores.
export function cutoff(scores,keep){const s=[...scores].sort((a,b)=>b-a);return s[Math.max(0,Math.ceil(keep*s.length)-1)]}
// R after costs of one shadow trade (the order played alone, $25,000 book).
export function outcome(ord,r,open,cost=base.cost){
  const qty=shares(EQUITY,ord,r.fill);if(qty<1)return null
  const fees=cost.fees('buy',qty,r.fill,open+r.entryBar*60e3)+cost.fees('sell',qty,r.exit,open+r.exitBar*60e3)
  const net=qty*(r.exit-r.fill)-fees;return {qty,net,R:net/(qty*ord.risk)}
}
export function dollarDrawdown(trades){
  const by=new Map();for(const t of trades)by.set(t.d,(by.get(t.d)??0)+t.net)
  let cum=0,peak=0,dd=0;for(const d of [...by.keys()].sort()){cum+=by.get(d);peak=Math.max(peak,cum);dd=Math.max(dd,peak-cum)}
  return money(dd)
}
export function passes(v2,baseline){
  const yrs=Object.values(v2.base.years)
  const c={baseNet:v2.base.net>0,ciAboveZero:!!v2.base.ci95&&v2.base.ci95[0]>0,stressNet:v2.stress.net>0,
    years:yrs.filter(x=>x>0).length>=5,drawdown:v2.base.drawdownDollars<.25*EQUITY,beatsBaseline:v2.base.net>baseline.base.net}
  return {...c,all:Object.values(c).every(Boolean)}
}

// ---- data ----------------------------------------------------------------------------------------------
// SPY and IWM 1-minute bars 09:30–11:31 for the given days, one request series per month.
async function indexBars(days){
  for(const month of [...new Set(days.map(d=>d.slice(0,7)))]){const name=`index/${month}.json.gz`;if(has(name))continue
    const ds=days.filter(d=>d.startsWith(month)).sort(),opens=new Map(ds.map(d=>[d,openUtc(d)])),out={}
    const got=await pages(`https://data.alpaca.markets/v2/stocks/bars?symbols=SPY,IWM&timeframe=1Min&start=${iso(opens.get(ds[0]))}&end=${iso(opens.get(ds.at(-1))+122*60e3)}&adjustment=raw&feed=sip&limit=10000`)
    for(const [k,bars] of Object.entries(got))for(const b of bars){const t=Date.parse(b.t),d=etDate(t),o=opens.get(d);if(o==null)continue
      const i=(t-o)/60e3;if(i>=0&&i<=P.exitBar+1)((out[d]??={})[k]??=[]).push([i,b.o,b.h,b.l,b.c,b.v])}
    save(name,out);console.log(name,Object.keys(out).length,'days')}
}
function indexAll(){const out={};if(fs.existsSync(new URL('index/',STORE)))for(const [,m] of months('index'))Object.assign(out,m);return out}
// Prior-day return (split-adjusted) for each candidate symbol-day, from the round-3 daily store.
function prevReturns(cand){
  const need=new Map();for(const [d,x] of Object.entries(cand))for(const k of Object.keys(x))(need.get(k)??need.set(k,[]).get(k)).push(d)
  const out=new Map()
  for(const f of fs.readdirSync(DAILY).sort())for(const [k,x] of Object.entries(JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(f,DAILY)))))){
    const ds=need.get(k);if(!ds)continue;const at=new Map(x.d.map((d,i)=>[d,i]))
    for(const d of ds){const t=at.get(d);out.set(d+'|'+k,t>=2?x.ac[t-1]/x.ac[t-2]-1:0)}}
  return out
}
// Every day of a store, month by month: candidates with r1, the day's index bars and the prints lookup.
function* days(root,{from='0000',to='9999'}={}){
  const cand=load('candidates.json.gz',root),r1=prevReturns(cand),idx=indexAll()
  const store=has('prints.json.gz',root)?load('prints.json.gz',root):{}
  for(const [,minuteMonth] of months('minute',root))for(const d of Object.keys(minuteMonth).sort()){if(d<from||d>to)continue
    const ix=idx[d]??{},ctx={spy:ix.SPY?toBars(ix.SPY):null,iwm:ix.IWM?toBars(ix.IWM):null}
    const cs=candidatesFor(cand,minuteMonth,{},d).map(c=>({...c,r1:r1.get(d+'|'+c.k)??0}))
    yield {d,cs,ctx,prints:printsFrom(store,d),store}}
}
// Setups armed on one day for one combo (news ignored: no news history before 2026-04-29), with features.
function armsOf(day,combo){
  const out=new Map()
  for(const c of day.cs)for(let m=0;m<=P.lastScan;m++){
    const ord=arm(c.bars,m,{prevClose:c.pc,avgVol:c.av,news:true},{entry:combo.entry,rr:combo.rr});if(!ord)continue
    out.set(c.k+'|'+m,{c,m,ord,x:features(c.bars,m,ord,{pc:c.pc,av:c.av,r1:c.r1,...day.ctx})})}
  return out
}
function shadowRows(day,combo,arms,{slip=base.slip,onAmbiguous=()=>{}}={}){
  const rows=[],o=openUtc(day.d)
  for(const a of arms.values()){
    const r=play(a.c.bars,a.m,a.ord,{slip,exit:combo.exit,prints:i=>{onAmbiguous(a.c.k,i);return day.prints(a.c.k,i,a.c.bars[i])}});if(!r)continue
    const z=outcome(a.ord,r,o);if(z)rows.push({d:day.d,k:a.c.k,m:a.m,x:a.x,R:z.R,y:z.R>=WIN_R?1:0})}
  return rows
}
// A full session (one position at a time, daily limits) for one combo, with an optional score filter.
function runSession(day,combo,arms,c,accept=()=>true){
  return session(day.d,day.cs,{...c,newsRequired:false,prints:day.prints,variant:combo,armOf:(cand,m)=>arms.get(cand.k+'|'+m)?.ord??null,
    accept:(cand,m)=>accept(arms.get(cand.k+'|'+m))})
}
function report(trades){const s=summarize(trades);return {...s,drawdownDollars:dollarDrawdown(trades)}}

// ---- commands --------------------------------------------------------------------------------------
async function index(){
  const ds=[STORE,TEST_ROOT].filter(r=>has('candidates.json.gz',r)).flatMap(r=>Object.keys(load('candidates.json.gz',r)))
  await indexBars([...new Set(ds)].sort())
}
async function collectTicks(root,{from,to}={},sessions=null,cases=Object.keys(CASES)){
  const want=new Set();let store=has('prints.json.gz',root)?load('prints.json.gz',root):{}
  for(const day of days(root,{from,to})){store=day.store
    for(const combo of sessions?[...new Set(sessions.map(s=>s.combo))]:COMBOS){const arms=armsOf(day,combo)
      for(const c of cases.map(k=>CASES[k])){const onAmbiguous=(k,i)=>want.add(printKey(day.d,k,i))
        if(sessions)for(const s of sessions.filter(s=>s.combo===combo))runSession(day,combo,arms,{...c,onAmbiguous},s.accept)
        else shadowRows(day,combo,arms,{slip:c.slip,onAmbiguous})}}}
  save('ticks-want.json.gz',[...want],root)   // the list, so the fetch can be inspected or resumed
  if(process.env.TICKS_LIST_ONLY)return
  await fetchPrints(want,store,root)
}
async function ticks(){await collectTicks(STORE,DEV,null,['base','stress'])}   // development uses only these two

// DECIDE_DRY_TO=YYYY-MM-DD: a mechanics check on the start of the period, written to DECIDE_DRY_OUT, numbers not printed.
const DRY=process.env.DECIDE_DRY_TO?{to:process.env.DECIDE_DRY_TO,out:new URL('file://'+process.env.DECIDE_DRY_OUT+'/')}:null
async function select(){
  const dev=DRY?{...DEV,to:DRY.to}:DEV,outDir=DRY?DRY.out:RESULTS,t0=Date.now()
  // 1. shadow trades for every combo (every armed setup, played alone)
  const shadow=Object.fromEntries(COMBOS.map(c=>[c.id,[]]))
  for(const day of days(STORE,dev))for(const combo of COMBOS)shadow[combo.id].push(...shadowRows(day,combo,armsOf(day,combo)))
  if(DRY)console.log('shadow rows',Object.fromEntries(Object.entries(shadow).map(([k,v])=>[k,v.length])),Math.round((Date.now()-t0)/1e3),'s')
  // 2. walk-forward models by quarter (trained on earlier quarters only), and the final model on all dev rows
  const qs=[...new Set(Object.values(shadow)[0].map(r=>quarter(r.d)))].sort().filter(q=>quarterStart(q)>=DEV.scored)
  const models={},diag={}
  for(const combo of COMBOS){const rows=shadow[combo.id];models[combo.id]={}
    const oof=[]
    for(const q of qs){const tr=trainFor(rows,q),m=fitLogistic(tr.map(r=>r.x),tr.map(r=>r.y),FIT),sc=tr.map(r=>m.predict(r.x))
      models[combo.id][q]={model:m.toJSON(),cut:Object.fromEntries(KEEP.map(k=>[k,cutoff(sc,k)]))}
      for(const r of rows)if(quarter(r.d)===q)oof.push([scoreLogistic(models[combo.id][q].model,r.x),r.y,r.R])}
    const fm=fitLogistic(rows.map(r=>r.x),rows.map(r=>r.y),FIT),fsc=rows.map(r=>fm.predict(r.x))
    models[combo.id].final={model:fm.toJSON(),cut:Object.fromEntries(KEEP.map(k=>[k,cutoff(fsc,k)]))}
    const top=k=>{const c=cutoff(oof.map(o=>o[0]),k),sel=oof.filter(o=>o[0]>=c);return +(sel.reduce((s,o)=>s+o[2],0)/(sel.length||1)).toFixed(3)}
    diag[combo.id]={shadowTrades:rows.length,winShare:+(rows.filter(r=>r.y).length/rows.length).toFixed(3),avgR:+(rows.reduce((s,r)=>s+r.R,0)/rows.length).toFixed(3),
      outOfFoldAuc:+auc(oof.map(o=>o[0]),oof.map(o=>o[1])).toFixed(3),avgROutOfFold:{all:top(1),...Object.fromEntries(KEEP.map(k=>[`top${k*100}`,top(k)]))},
      finalWeights:Object.fromEntries(NAMES.map((n,j)=>[n,+(fm.toJSON().w[j]).toFixed(3)]))}
  }
  // 3. the grid: 12 filtered candidates (+4 unfiltered references) on the scored dev period, base and stress
  const configs=[...COMBOS.map(combo=>({id:combo.id+'-all',combo,keep:null})),...COMBOS.flatMap(combo=>KEEP.map(keep=>({id:`${combo.id}-top${keep*100}`,combo,keep})))]
  const trades=Object.fromEntries(configs.flatMap(c=>['base','stress'].map(k=>[c.id+'|'+k,[]])))
  for(const day of days(STORE,{from:DEV.scored,to:dev.to})){const q=quarter(day.d)
    for(const combo of COMBOS){const mq=models[combo.id][q];if(!mq)continue
      const arms=armsOf(day,combo),score=new Map();for(const [key,a] of arms)score.set(key,scoreLogistic(mq.model,a.x))
      for(const cfg of configs.filter(c=>c.combo===combo))for(const k of ['base','stress'])
        trades[cfg.id+'|'+k].push(...runSession(day,combo,arms,CASES[k],a=>cfg.keep==null||score.get(a.c.k+'|'+a.m)>=mq.cut[cfg.keep]))}}
  const grid=configs.map(c=>({id:c.id,combo:c.combo.id,keep:c.keep,base:report(trades[c.id+'|base']),stress:report(trades[c.id+'|stress'])}))
  const eligible=grid.filter(g=>g.keep!=null&&g.base.trades>=MIN_TRADES&&g.stress.net>0).sort((a,b)=>b.base.net-a.base.net)
  const chosen=eligible[0]??null
  const out={note:'Development selection on 2024-2026 data read before; scores are walk-forward (trained on earlier quarters only).',
    period:[DEV.scored,dev.to],features:NAMES,fit:FIT,winR:WIN_R,diagnostics:diag,
    grid:grid.map(g=>({id:g.id,keep:g.keep,base:{trades:g.base.trades,net:g.base.net,ci95:g.base.ci95,winRate:g.base.winRate,avgR:g.base.avgR,positiveDays:g.base.positiveDays,drawdownDollars:g.base.drawdownDollars,years:g.base.years},
      stress:{trades:g.stress.trades,net:g.stress.net}})),
    chosen:chosen?.id??null,verdict:chosen?'a candidate qualified; frozen for the 2017-2023 test':'NO CANDIDATE: none had >= 300 trades and a positive stress result; no test is run'}
  fs.mkdirSync(outDir,{recursive:true});fs.writeFileSync(new URL('decide-dev.json',outDir),JSON.stringify(out,null,1)+'\n')
  if(chosen){const combo=COMBOS.find(c=>c.id===chosen.combo)
    fs.writeFileSync(new URL('decide-model.json',outDir),JSON.stringify({id:chosen.id,combo,keep:chosen.keep,features:NAMES,
      model:models[combo.id].final.model,cut:models[combo.id].final.cut[chosen.keep]},null,1)+'\n')}
  if(DRY){console.log('dry run done',Math.round((Date.now()-t0)/1e3),'s; trades per config',out.grid.map(g=>g.base.trades).join(','));return}
  console.log(JSON.stringify({diagnostics:diag,grid:out.grid.map(g=>[g.id,g.base.trades,g.base.net,g.stress.net]),chosen:out.chosen},null,1))
}

async function fetchTest(){
  if(!fs.existsSync(new URL('decide-model.json',RESULTS)))throw Error('select first: the model must be frozen and committed before test data is downloaded')
  if(!has('candidates.json.gz',TEST_ROOT))await daily({from:TEST.from,to:TEST.to,root:TEST_ROOT,since:TEST.since})
  await minute({root:TEST_ROOT})
  await indexBars(Object.keys(load('candidates.json.gz',TEST_ROOT)).sort())
}

async function test(){
  const file=new URL('decide-test.json',RESULTS)
  if(fs.existsSync(file))throw Error('the test has already been run once; its result is in results/decide-test.json')
  const frozen=JSON.parse(fs.readFileSync(new URL('decide-model.json',RESULTS),'utf8'))
  const v2={combo:frozen.combo,accept:a=>scoreLogistic(frozen.model,a.x)>=frozen.cut},baseline={combo:COMBOS[0],accept:()=>true}
  // prints for every ambiguous minute of both runs first; results are computed only after that
  await collectTicks(TEST_ROOT,TEST,frozen.combo.id===COMBOS[0].id?[v2,{...baseline,combo:frozen.combo}]:[v2,baseline])
  const t={v2:{},baseline:{}}
  for(const k of Object.keys(CASES)){t.v2[k]=[];t.baseline[k]=[]}
  for(const day of days(TEST_ROOT,TEST)){
    const a2=armsOf(day,frozen.combo),a0=frozen.combo.id===COMBOS[0].id?a2:armsOf(day,COMBOS[0])
    for(const [k,c] of Object.entries(CASES)){t.v2[k].push(...runSession(day,frozen.combo,a2,c,v2.accept));t.baseline[k].push(...runSession(day,COMBOS[0],a0,c))}}
  const sum=o=>Object.fromEntries(Object.entries(o).map(([k,tr])=>[k,report(tr)]))
  const res={note:'Single run on 2017-2023 1-minute SIP bars; the model and threshold were frozen on 2024-2026 (decide-model.json). No news filter.',
    period:[TEST.from,TEST.to],chosen:frozen.id,v2:sum(t.v2),baseline:sum(t.baseline)}
  res.pass=passes(res.v2,res.baseline)
  res.sampleTrades=t.v2.base.slice(0,5)
  fs.writeFileSync(file,JSON.stringify(res,null,1)+'\n')
  save('test/trades-v2-base.json.gz',t.v2.base)
  console.log(JSON.stringify({pass:res.pass,v2:Object.fromEntries(Object.entries(res.v2).map(([k,s])=>[k,[s.trades,s.net,s.ci95]])),
    baseline:Object.fromEntries(Object.entries(res.baseline).map(([k,s])=>[k,[s.trades,s.net]])),years:res.v2.base.years},null,1))
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cmd=process.argv[2]
  const cmds={index,ticks,select,'fetch-test':fetchTest,test}
  Promise.resolve().then(()=>(cmds[cmd]??(()=>{throw Error('usage: '+Object.keys(cmds).join(' | '))}))()).catch(e=>{console.error(e);process.exit(1)})
}
