'use strict'
const $=id=>document.getElementById(id)
const usd=x=>(x<0?'−$':'$')+Math.abs(x).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
const el=(tag,attrs={},...kids)=>{const e=document.createElement(tag);for(const [k,v] of Object.entries(attrs))k==='class'?e.className=v:e.setAttribute(k,v);e.append(...kids);return e}
let busy=false

function until(ms){
  const m=Math.max(0,Math.round(ms/60000)),d=Math.floor(m/1440),h=Math.floor(m%1440/60)
  return d?`${d}d ${h}h`:h?`${h}h ${m%60}m`:`${m}m`
}

export function speech(s){
  const t=s.today,m=s.market
  if(!s.keys.saved)return ['sleeping','Hi, I’m Penny! Connect your practice account below and I’ll trade fake money for you.']
  if(s.running&&t.open.length)return ['holding',`Holding ${t.open.length} position${t.open.length>1?'s':''}: ${t.open.map(p=>`${p.k} (${p.rule??'fade'})`).join(', ')}. Every one has an exit planned.`]
  if(s.running)return ['hunting',t.signals?`Still hunting. ${t.signals} setup${t.signals>1?'s':''} spotted today.`:'Watching small caps for gappers that pull back and break out, and for 15% spikes to fade…']
  if(m.phase==='open'&&s.trend?.next===m.date&&!s.cloud?.includes('trend'))return ['hunting','Rebalance day for the monthly trend bot. Wake me up before 3:45 pm ET.']
  if(m.phase==='open')return ['hunting','The market is open. Wake me up and I’ll start watching.']
  if(m.phase==='before')return ['sleeping',`Market opens in ${until(m.opensAt-Date.now())}.${s.cloud?.includes('meanrev')?'':' Wake me before 9:27 am ET so the swing bot can place its opening orders.'}`]
  if(t.closed.length)return [t.realistic>=0?'happy':'sad',`Done for today: ${t.closed.length} trade${t.closed.length>1?'s':''}, ${usd(t.realistic)} after costs.`]
  return ['sleeping','Market’s closed. See you next session.']
}

function render(s){
  const [mood,line]=speech(s)
  $('penny').dataset.mood=mood;$('say').textContent=line
  $('go').hidden=!s.keys.saved||s.running||!['open','before'].includes(s.market.phase)
  $('stop').hidden=!s.running&&!s.today.open.length
  $('setup').hidden=s.keys.saved

  const t=s.today
  $('todayPnl').textContent=usd(t.realistic);$('todayPnl').className='big-num '+(t.realistic>0?'up':t.realistic<0?'down':'')
  $('todaySub').textContent=t.closed.length?`${t.closed.length} closed · ${t.open.length} open`:t.open.length?`${t.open.length} open`:'No trades yet'
  $('openList').replaceChildren(...t.open.map(p=>el('li',{},`${p.k} ${p.qty} @ ${p.price}`)))

  const r=s.test,n=r?.sessions??0
  $('levelFill').style.width=Math.min(100,n/20*100)+'%'
  $('levelSub').textContent=`Day ${n} of 20 · ${r?.decision??'IN PROGRESS'}`
  const mo=s.momentum
  $('momSub').textContent=mo?`Momentum: day ${mo.sessions} of 20 · ${mo.liveTrades} trades · ${usd(mo.liveNet)} after costs · ${mo.decision}`:'Momentum: not started'
  const labels={signals:'40+ trades checked',shortable:'Half or more could be shorted',entryGap:'Fills close to the model',realistic:'Profit after all costs',noHalt:'Never hit the 5% loss stop'}
  $('checks').replaceChildren(...Object.entries(labels).map(([k,label])=>{
    const ok=r?.criteria?.[k],state=n<20&&k!=='noHalt'?'wait':ok?'pass':'fail'
    return el('li',{class:state},el('span',{class:'mark'},state==='pass'?'✓':state==='fail'?'✗':'…'),label)
  }))

  $('equity').textContent=s.account?usd(s.account.equity):'—'
  $('equitySub').textContent=s.account?`Alpaca paper · ${usd(s.account.equity-s.account.lastEquity)} today`:s.keys.saved?'Could not reach Alpaca':'Not connected'

  chart(s.history)
  $('histTable').tBodies[0].replaceChildren(...s.history.map(h=>el('tr',{},el('td',{},h.date),el('td',{},String(h.trades)),el('td',{},usd(h.realistic)))))

  trend(s.trend,s.cloud?.includes('trend'))
  swing(s.swing,s.cloud?.includes('meanrev'))
  $('rounds').replaceChildren(...s.lab.rounds.map(x=>el('li',{},el('span',{class:'stamp '+x.verdict},x.verdict),el('div',{},el('b',{},`${x.name} · ${x.years}`),el('span',{},x.detail)))))
  $('brokers').replaceChildren(...s.brokers.map(b=>el('li',{},el('b',{},b.name,el('span',{class:'tag '+(b.status==='used now'?'used':b.status==='locked'?'locked':'no')},b.status)),el('p',{},`${b.role} · Canada: ${b.canada}. ${b.note}`))))
}

function trend(tr,cloud){
  if(!tr)return
  const day=tr.next?new Date(tr.next+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'}):null
  $('trendNext').textContent=day?`Next rebalance ${day} · ${cloud?'runs from the cloud, nothing to do':'wake Penny before 3:45 pm ET that day'}`:'Next rebalance: the exchange calendar here is verified through 2027 only'
  $('trendHold').replaceChildren(...tr.holdings.map(h=>el('li',{class:h.hold?'on':h.hold===false?'off':''},
    `${h.a} · ${h.hold==null?'no decision yet':h.hold?`hold ${h.target}`:'cash'}${tr.known&&h.qty!==(h.target??0)?` (have ${h.qty})`:''}`)))
  const r=tr.report,labels={noMissed:'No missed rebalance',signalsMatch:'Signals match the model',positionsMatch:'Holdings match the targets',fills:'Fills within 5 bp of the close'}
  $('trendChecks').replaceChildren(...Object.entries(labels).map(([k,label])=>{
    const state=!r?.executions?'wait':r.criteria[k]?'pass':r.decision==='IN PROGRESS'&&k==='fills'&&r.fills===0?'wait':'fail'
    return el('li',{class:state},el('span',{class:'mark'},state==='pass'?'✓':state==='fail'?'✗':'…'),label)
  }))
  $('trendSub').textContent=r?.executions?`Paper P&L since start ${usd(r.pnl)} after IBKR fees · ${r.executions} execution${r.executions>1?'s':''} · ${r.decision}`
    :'Not started yet. Wake Penny on any market day before 3:45 pm ET and it buys this month’s holdings at the close.'
}

function swing(sw,cloud){
  if(!sw)return
  const t=sw.today,day=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'})
  $('swingToday').textContent=t?.sent?.length?`This morning: ${t.sent.map(o=>`${o.side==='buy'?'bought':'sold'} ${o.symbol} ${o.qty}${o.ok?'':' (rejected)'}`).join(', ')} at the open.`
    :t?.checked?'No signal at the last close: nothing to do this morning.'
    :t?.skip?`Not run this morning: ${t.skip}.`:cloud?'Runs from the cloud at 8:13 am ET on market days: nothing to do.':'Wake Penny before 9:27 am ET on market days: it checks the last close and places opening-auction orders.'
  $('swingHold').replaceChildren(...(sw.held.length?sw.held.map(h=>el('li',{class:'on'},`${h.k} · ${h.qty}${h.since?` since ${day(h.since)}`:''} · ${usd(h.pl)}`)):[el('li',{class:'off'},sw.known?'No positions':'Holdings unknown')]))
  const r=sw.report,labels={noMissed:'Every signal traded at the next open',signalsMatch:'Signals match the model',positionsMatch:'Holdings match the model',fills:'Fills within 5 bp of the opening print'}
  $('swingChecks').replaceChildren(...Object.entries(labels).map(([k,label])=>{
    const v=r?.criteria?.[k],state=!r?.sessions||v==null?'wait':v?'pass':'fail'
    return el('li',{class:state},el('span',{class:'mark'},state==='pass'?'✓':state==='fail'?'✗':'…'),label)
  }))
  $('swingSub').textContent=r?.sessions?`Paper P&L since start ${usd(r.pnl)} after IBKR fees · session ${r.sessions} of 20 · ${r.fills} fill${r.fills===1?'':'s'} · ${r.decision}`:'Not started yet.'
}

function chart(hist){
  const box=$('chart')
  if(!hist.length){box.replaceChildren(el('p',{class:'empty'},'No finished paper sessions yet. Bars appear here after each close.'));return}
  const W=box.clientWidth||600,H=box.clientHeight||160,max=Math.max(1,...hist.map(h=>Math.abs(h.realistic)))
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),mid=H/2,bw=Math.min(28,W/hist.length-4)
  svg.setAttribute('viewBox',`0 0 ${W} ${H}`);svg.setAttribute('role','img');svg.setAttribute('aria-label','Daily paper results')
  const line=document.createElementNS(ns,'line');Object.entries({x1:0,x2:W,y1:mid,y2:mid,stroke:'#d9ccb0','stroke-width':1}).forEach(([k,v])=>line.setAttribute(k,v));svg.append(line)
  const tip=el('div',{class:'tip',hidden:''})
  hist.forEach((h,i)=>{
    const x=i*(W/hist.length)+(W/hist.length-bw)/2,hgt=Math.max(2,Math.abs(h.realistic)/max*(mid-6))
    const r=document.createElementNS(ns,'rect')
    Object.entries({x,y:h.realistic>=0?mid-hgt:mid,width:bw,height:hgt,rx:4,fill:h.realistic>=0?'#1f9d6b':'#c8414f'}).forEach(([k,v])=>r.setAttribute(k,v))
    r.addEventListener('pointerenter',()=>{tip.hidden=false;tip.textContent=`${h.date}: ${usd(h.realistic)} (${h.trades} trades)`;tip.style.left=x+bw/2+'px';tip.style.top=(h.realistic>=0?mid-hgt:mid)+'px'})
    r.addEventListener('pointerleave',()=>tip.hidden=true)
    svg.append(r)
  })
  box.replaceChildren(svg,tip)
}

async function api(path,body){
  const r=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  const j=await r.json();if(!r.ok)throw Error(j.error??'Something went wrong');return j
}
async function refresh(){if(busy)return;try{render(await api('/bot/state'))}catch(e){$('say').textContent='I can’t reach the DayWatch server. Is it running?'}}
async function act(body){busy=true;$('err').textContent='';try{await api('/bot/control',body)}catch(e){$('err').textContent=e.message}finally{busy=false;refresh()}}

if(typeof document!=='undefined'&&document.getElementById('go')){
  $('go').onclick=()=>act({action:'start'})
  $('stop').onclick=()=>confirm('Stop Penny and close every open day trade now? The monthly trend holdings stay.')&&act({action:'stop'})
  $('keys').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);$('keysMsg').textContent='Checking with Alpaca…'
    try{const r=await api('/bot/keys',{key:f.get('key').trim(),secret:f.get('secret').trim()});e.target.reset();$('keysMsg').textContent=`Connected! Practice balance ${usd(r.equity)}.`;refresh()}
    catch(err){$('keysMsg').textContent=err.message}}
  refresh();setInterval(refresh,15000)
}
