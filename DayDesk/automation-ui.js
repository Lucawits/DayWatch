// Local browser controller. The server owns the paper account and all orders.
(() => {
  'use strict'
  const el=id=>document.getElementById(id)
  const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2})
  const quoteFormat=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:4})
  const timeFormat=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'America/New_York'})
  const stamp=value=>value?timeFormat.format(value)+' ET':'—'
  const money=value=>Number.isFinite(value)?usd.format(value):'—'
  const price=value=>Number.isFinite(value)?quoteFormat.format(value):'—'
  const signed=value=>Number.isFinite(value)?(value>0?'+':'')+money(value):'—'
  const fields={capital:'autoCapital',maxPosition:'autoPositionMax',riskPerTrade:'autoRisk',dailyLoss:'autoDailyLoss',maxDrawdownPct:'autoDrawdown',
    maxPositions:'autoMaxPositions',maxTrades:'autoMaxTrades',minPrice:'autoMinPrice',maxPrice:'autoMaxPrice',holdMinutes:'autoHold'}
  const controls=['autoMode','autoDate','autoStrategy','autoBuyingPower',...Object.values(fields)]
  let metadata=null,state=null,activeRun=null,requestVersion=0,busy=false,loadingMetadata=false

  async function json(path,options){
    const response=await fetch(path,{cache:'no-store',...options})
    const data=await response.json()
    if(!response.ok)throw Error(data.error||'Automation service is unavailable.')
    return data
  }
  function setMessage(message='',error=false){
    el('autoFormMessage').textContent=message
    el('autoFormMessage').className='auto-message'+(error?' red':'')
  }
  function updateUniverse(){
    if(!metadata)return
    const active=state?.active
    const count=state?.universe?.available??metadata.savedSymbols.length
    const directory=state?.universe?.directory??metadata.directorySize
    el('autoUniverseCount').textContent=count.toLocaleString('en-US')+' saved stocks / '+directory.toLocaleString('en-US')+' listed'
    el('autoUniverseNote').textContent=el('autoMode').value==='replay'?
      'Every saved stock is evaluated at its price in each historical bar.':
      'All listings are scanned in rotation. Open positions and in-range stocks receive priority.'+
      (active&&state.universe?.refreshAttempted?' Last refresh: '+state.universe.refreshAttempted+' stocks.':'')
  }
  function updateMode(){
    const replay=el('autoMode').value==='replay'
    el('autoDateField').hidden=!replay
    el('autoStart').textContent=replay?'Run recorded sessions':'Start continuous paper'
    updateUniverse()
  }
  function applyConfig(config){
    const values={...metadata.defaults,...config}
    for(const [key,id] of Object.entries(fields))el(id).value=values[key]
    el('autoStrategy').value=values.strategy
    el('autoBuyingPower').value=values.reinvestProceeds===false?'settled':'reinvest'
  }

  function emptyRow(body,count,message){
    const row=document.createElement('tr'),cell=document.createElement('td')
    cell.colSpan=count
    cell.className='empty-cell'
    cell.textContent=message
    row.append(cell);body.append(row)
  }
  function displayRows(id,rows,columnCount,mapper,empty){
    const body=el(id)
    body.replaceChildren()
    if(!rows?.length){emptyRow(body,columnCount,empty);return}
    const fragment=document.createDocumentFragment()
    for(const row of rows.slice(0,100)){
      const tr=document.createElement('tr')
      for(const value of mapper(row)){
        const td=document.createElement('td')
        if(value&&typeof value==='object'){
          td.textContent=value.text
          td.className=value.className||''
        }else td.textContent=value??'—'
        tr.append(td)
      }
      fragment.append(tr)
    }
    body.append(fragment)
  }
  function colored(value){return {text:signed(value),className:value>0?'green':value<0?'red':''}}
  function updateButtons(){
    const active=!!state?.active
    for(const id of controls)el(id).disabled=active||busy||!metadata
    el('autoStart').disabled=active||busy||!metadata
    el('autoPause').disabled=!active||busy||!!state?.halted
    el('autoPause').textContent=state?.paused?'Resume entries':'Pause entries'
    el('autoStop').disabled=!active||busy||!!state?.stopRequested
    el('autoExport').disabled=!state?.trades?.length
  }
  function render(data){
    state=data
    if(data.runId&&data.runId!==activeRun&&data.config&&metadata){
      activeRun=data.runId
      el('autoMode').value=data.mode
      if(data.mode==='replay')el('autoDate').value=data.replayFrom||'all'
      updateMode()
      applyConfig(!data.universe&&!data.active?{...data.config,strategy:metadata.defaults.strategy}:data.config)
    }
    const status=data.status||'Ready'
    el('autoState').textContent=status
    el('autoState').dataset.status=status
    el('autoStatus').textContent=data.message||''
    el('autoEquity').textContent=money(data.equity)
    el('autoCash').textContent=money(data.availableCash)
    el('autoCashNote').textContent=data.config?.reinvestProceeds?'Sale proceeds included · pending buys reserved':'Unspent capital less open buy orders'
    el('autoStarting').textContent='Allocated '+money(data.startingCash)
    const pnl=Number.isFinite(data.equity)?data.equity-data.startingCash:NaN
    el('autoPnl').textContent=signed(pnl)
    el('autoPnl').className=pnl>0?'green':pnl<0?'red':''
    el('autoRealized').textContent='Realized '+signed(data.realized)
    el('autoPositionCount').textContent=data.runId?data.positions.length:'—'
    el('autoTradeCount').textContent='Completed trades '+(data.runId?data.trades.length:'—')
    el('autoSession').textContent=data.session?data.session.date+(data.mode==='replay'?' · Replay':' · Forward'):'—'
    el('autoLastBar').textContent=stamp(data.lastBar)
    el('autoClockLabel').textContent=data.mode==='replay'?'Replay clock':'Next data check'
    el('autoClock').textContent=stamp(data.mode==='replay'?data.lastObserved:data.nextPollAt)
    el('autoBars').textContent=data.runId?data.completedBars.toLocaleString('en-US'):'—'
    el('autoObservedSymbols').textContent=data.observedSymbols?.toLocaleString('en-US')??'—'
    el('autoEligibleSymbols').textContent=data.eligibleSymbols?.toLocaleString('en-US')??'—'
    el('autoDailyTrades').textContent=data.entries?.toLocaleString('en-US')??'—'
    el('autoSessionsCount').textContent=data.sessions?.length??'—'
    el('autoProgressWrap').hidden=!data.progress
    if(data.progress){
      el('autoProgress').max=Math.max(1,data.progress.total)
      el('autoProgress').value=data.progress.processed
      el('autoProgressText').textContent=(data.progress.sessions?'Day '+data.progress.sessionIndex+'/'+data.progress.sessions+' · ':'')+
        data.progress.processed.toLocaleString('en-US')+' / '+data.progress.total.toLocaleString('en-US')+' bars'
    }
    el('autoFeedNote').textContent=data.mode==='replay'?
      'Saved sessions advance automatically in date order. Orders and costs are simulated on genuine historical bars.':
      'Newly received bars may be delayed. The automatic scan resumes on the next market session.'
    displayRows('autoPositions',data.positions,8,p=>[p.symbol,p.qty,price(p.entry),price(p.mark),stamp(p.markAt),price(p.stop),price(p.target),colored(p.unrealized)],
      'No open paper positions.')
    displayRows('autoOrders',data.orders,7,o=>[stamp(o.marketBarAt||o.createdAt),o.symbol,{text:o.side.toUpperCase(),className:o.side==='buy'?'auto-buy':'auto-sell'},
      o.qty,price(o.fillPrice),o.status,o.result||o.reason],'Order activity will appear here as the strategy runs.')
    displayRows('autoTrades',data.trades,6,t=>[t.symbol,t.qty,price(t.entry),price(t.exit),colored(t.pnl),t.reason],
      'No completed trades in this session.')
    displayRows('autoDays',(data.sessions||[]).slice().reverse(),6,d=>[d.date,d.symbols,d.trades,colored(d.pnl),money(d.endingEquity),d.unresolved?'Unresolved exposure':d.reason],
      'Completed session results will appear here.')
    el('autoDayLabel').textContent=(data.sessions?.length||0)+' sessions'
    displayRows('autoSignals',data.signals,5,s=>[stamp(s.at),s.symbol,price(s.price),s.reason,s.result],
      'No qualifying strategy decisions yet.')
    el('autoOpenLabel').textContent=data.positions.length+' open'
    el('autoOrdersLabel').textContent=data.orders.length+' orders · '+(data.pending||0)+' pending'
    el('autoSignalsLabel').textContent=data.signals.length+' recent decisions'
    el('autoEvents').replaceChildren()
    for(const event of (data.events||[]).slice(0,8)){
      const row=document.createElement('p'),time=document.createElement('time')
      time.textContent=stamp(event.at)
      row.append(time,document.createTextNode(event.message))
      el('autoEvents').append(row)
    }
    updateButtons()
    updateUniverse()
  }

  async function refreshState(){
    if(el('automationWorkspace').hidden||busy)return
    const version=++requestVersion
    try{
      const data=await json('/automation/state')
      if(version===requestVersion&&!busy)render(data)
    }catch(error){if(version===requestVersion)setMessage(error.message,true)}
  }

  async function loadMetadata(){
    if(metadata||loadingMetadata)return
    loadingMetadata=true
    try{
      metadata=await json('/automation/metadata')
      el('autoResearch').hidden=!metadata.researchAvailable
      el('autoSource').textContent=metadata.source
      el('autoBroker').textContent=metadata.broker+' · '+metadata.barMinutes+' min bars'
      for(const item of metadata.strategies){
        el('autoStrategy').add(new Option(item.name,item.id))
      }
      for(const session of metadata.availableSessions){
        el('autoDate').add(new Option(session.date+' through latest saved session',session.date))
      }
      applyConfig(metadata.defaults)
      updateMode()
      await refreshState()
      updateButtons()
    }catch(error){setMessage(error.message,true)}
    finally{loadingMetadata=false}
  }

  async function command(action,extras={}){
    if(busy)return
    busy=true
    requestVersion++
    setMessage()
    updateButtons()
    try{
      const data=await json('/automation/control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...extras})})
      render(data)
    }catch(error){setMessage(error.message,true)}
    finally{busy=false;updateButtons()}
  }

  el('autoForm').addEventListener('submit',event=>{
    event.preventDefault()
    if(!metadata||busy)return
    const config={strategy:el('autoStrategy').value,reinvestProceeds:el('autoBuyingPower').value==='reinvest'}
    for(const [key,id] of Object.entries(fields))config[key]=Number(el(id).value)
    command('start',{mode:el('autoMode').value,date:el('autoDate').value,config})
  })
  el('autoMode').addEventListener('change',updateMode)
  el('autoPause').addEventListener('click',()=>command(state?.paused?'resume':'pause'))
  el('autoStop').addEventListener('click',()=>command('stop'))
  el('autoExport').addEventListener('click',()=>{
    if(!state?.trades?.length)return
    const rows=[['symbol','shares','entry_usd','exit_usd','entry_utc','exit_bar_utc','fees_usd','net_pnl_usd','exit_reason'],
      ...state.trades.map(t=>[t.symbol,t.qty,t.entry,t.exit,new Date(t.entryAt).toISOString(),new Date(t.exitAt).toISOString(),t.fees,t.pnl,t.reason])]
    const csv=rows.map(row=>row.map(value=>'"'+String(value).replaceAll('"','""')+'"').join(',')).join('\r\n')
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a')
    a.href=url
    a.download='DayWatch-paper-'+(state.sessions?.[0]?.date||state.session.date)+'-to-'+state.session.date+'.csv'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  })

  function route(){
    const isAutomation=location.hash==='#automation'
    el('marketWorkspace').hidden=isAutomation
    el('automationWorkspace').hidden=!isAutomation
    el('marketsNav').toggleAttribute('aria-current',!isAutomation)
    el('automationNav').toggleAttribute('aria-current',isAutomation)
    el(isAutomation?'automationNav':'marketsNav').setAttribute('aria-current','page')
    if(isAutomation){
      window.scrollTo(0,0)
      loadMetadata()
      refreshState()
    }else{
      const target=document.getElementById(location.hash.slice(1))
      if(target)requestAnimationFrame(()=>target.scrollIntoView({block:'start'}))
    }
  }
  window.addEventListener('hashchange',route)
  setInterval(refreshState,1500)
  route()
})()
