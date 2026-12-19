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
  const fields={capital:'autoCapital',maxPosition:'autoPositionMax',riskPerTrade:'autoRisk',dailyLoss:'autoDailyLoss',
    maxPositions:'autoMaxPositions',maxTrades:'autoMaxTrades',minPrice:'autoMinPrice',maxPrice:'autoMaxPrice',holdMinutes:'autoHold'}
  const controls=['autoMode','autoDate','autoStrategy','autoSymbols','autoWatchlist','autoLoaded',...Object.values(fields)]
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
  function symbols(){
    return [...new Set(el('autoSymbols').value.toUpperCase().split(/[\s,;]+/).filter(Boolean))]
  }
  function symbolLimit(){return el('autoMode').value==='forward'?24:250}
  function updateSymbolCount(){
    const count=symbols().length
    el('autoSymbolCount').textContent=count+' / '+symbolLimit()+' symbols'
    el('autoSymbolCount').className=count>symbolLimit()?'red':''
  }
  function updateMode(){
    const replay=el('autoMode').value==='replay'
    el('autoDateField').hidden=!replay
    el('autoStart').textContent=replay?'Run recorded session':'Start forward paper'
    updateSymbolCount()
  }
  function applyConfig(config){
    for(const [key,id] of Object.entries(fields))el(id).value=config[key]
    el('autoStrategy').value=config.strategy
    el('autoSymbols').value=config.symbols.join(', ')
    updateSymbolCount()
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
    el('autoStop').disabled=!active||busy||!!state?.halted
    el('autoExport').disabled=!state?.trades?.length
  }
  function render(data){
    state=data
    if(data.runId&&data.runId!==activeRun&&data.config&&metadata){
      activeRun=data.runId
      el('autoMode').value=data.mode
      if(data.mode==='replay')el('autoDate').value=data.session?.date||el('autoDate').value
      updateMode()
      applyConfig(data.config)
    }
    const status=data.status||'Ready'
    el('autoState').textContent=status
    el('autoState').dataset.status=status
    el('autoStatus').textContent=data.message||''
    el('autoEquity').textContent=money(data.equity)
    el('autoCash').textContent=money(data.availableCash)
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
    el('autoProgressWrap').hidden=!data.progress
    if(data.progress){
      el('autoProgress').max=Math.max(1,data.progress.total)
      el('autoProgress').value=data.progress.processed
      el('autoProgressText').textContent=data.progress.processed+' / '+data.progress.total+' bars'
    }
    el('autoFeedNote').textContent=data.mode==='replay'?
      'Historical market clock. Orders and costs are simulated on genuine saved price and volume bars.':
      'Newly received five-minute bars may be delayed. Orders require a later market interval and fresh data.'
    displayRows('autoPositions',data.positions,8,p=>[p.symbol,p.qty,price(p.entry),price(p.mark),stamp(p.markAt),price(p.stop),price(p.target),colored(p.unrealized)],
      'No open paper positions.')
    displayRows('autoOrders',data.orders,7,o=>[stamp(o.marketBarAt||o.createdAt),o.symbol,{text:o.side.toUpperCase(),className:o.side==='buy'?'auto-buy':'auto-sell'},
      o.qty,price(o.fillPrice),o.status,o.result||o.reason],'Order activity will appear here as the strategy runs.')
    displayRows('autoTrades',data.trades,6,t=>[t.symbol,t.qty,price(t.entry),price(t.exit),colored(t.pnl),t.reason],
      'No completed trades in this session.')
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
      el('autoSource').textContent=metadata.source
      el('autoBroker').textContent=metadata.broker+' · '+metadata.barMinutes+' min bars'
      for(const item of metadata.strategies){
        el('autoStrategy').add(new Option(item.name,item.id))
      }
      for(const session of metadata.availableSessions){
        el('autoDate').add(new Option(session.date+' · '+session.symbols+' saved symbols',session.date))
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
    if(symbols().length>symbolLimit()){setMessage('Reduce the number of symbols to '+symbolLimit()+' or fewer.',true);return}
    const config={symbols:symbols(),strategy:el('autoStrategy').value}
    for(const [key,id] of Object.entries(fields))config[key]=Number(el(id).value)
    command('start',{mode:el('autoMode').value,date:el('autoDate').value,config})
  })
  el('autoMode').addEventListener('change',updateMode)
  el('autoSymbols').addEventListener('input',updateSymbolCount)
  el('autoWatchlist').addEventListener('click',()=>{
    try{
      const saved=JSON.parse(localStorage.dayWatchUSStars||'[]')
      if(!Array.isArray(saved)||!saved.length){setMessage('Your DayWatch watchlist is empty.',true);return}
      el('autoSymbols').value=saved.slice(0,symbolLimit()).join(', ')
      updateSymbolCount();setMessage()
    }catch{setMessage('The watchlist could not be read.',true)}
  })
  el('autoLoaded').addEventListener('click',()=>{
    el('autoSymbols').value=metadata.savedSymbols.slice(0,symbolLimit()).join(', ')
    updateSymbolCount();setMessage()
  })
  el('autoPause').addEventListener('click',()=>command(state?.paused?'resume':'pause'))
  el('autoStop').addEventListener('click',()=>command('stop'))
  el('autoExport').addEventListener('click',()=>{
    if(!state?.trades?.length)return
    const rows=[['symbol','shares','entry_usd','exit_usd','entry_utc','exit_bar_utc','fees_usd','net_pnl_usd','exit_reason'],
      ...state.trades.map(t=>[t.symbol,t.qty,t.entry,t.exit,new Date(t.entryAt).toISOString(),new Date(t.exitAt).toISOString(),t.fees,t.pnl,t.reason])]
    const csv=rows.map(row=>row.map(value=>'"'+String(value).replaceAll('"','""')+'"').join(',')).join('\r\n')
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a')
    a.href=url
    a.download='DayWatch-paper-'+state.session.date+'.csv'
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
