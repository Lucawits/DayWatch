const $=k=>document.getElementById(k),fmt=n=>n.toLocaleString('en-US',{maximumFractionDigits:3}),cash=n=>'US$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}),esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const time=t=>new Date(t*1000).toLocaleTimeString('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit'}),date=t=>new Date(t*1000).toISOString().slice(0,10)
let list=[],cache={},key='AAPL',mode='Directory',page=0,stars=readStars(),bars=[],shown=[],playing=false,i=0,bank=10000,held=0,entry=0,log=[],loading=false
const modes=['Directory','Buy ideas','Active','Gainers','Under $1','Watchlist']
function readStars(){try{const saved=JSON.parse(localStorage.dayWatchUSStars||'[]');return new Set(Array.isArray(saved)?saved:[])}catch{return new Set()}}
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)')
const animations=new WeakMap()
function reveal(element,{distance=7,delay=0,duration=.25}={}){
 if(!element||reducedMotion.matches)return
 animations.get(element)?.cancel?.()
 const from={opacity:.65,transform:'translateY('+distance+'px)'},to={opacity:1,transform:'translateY(0px)'}
 if(window.Motion?.animate){
  const animation=window.Motion.animate(element,{opacity:[from.opacity,to.opacity],transform:[from.transform,to.transform]},{duration,delay,ease:[.22,1,.36,1]})
  animations.set(element,animation)
 }else if(element.animate){
  const animation=element.animate([from,to],{duration:duration*1000,delay:delay*1000,easing:'cubic-bezier(.22,1,.36,1)'})
  animations.set(element,animation)
 }
}
function revealRows(){[...$('rows').querySelectorAll('.row')].slice(0,8).forEach((row,index)=>reveal(row,{distance:5,delay:index*.018,duration:.2}))}
let lastScannerView='',lastInstrumentView='',lastPaperValue='',lastLog=''
function setMetricColors(){const change=$('metrics').children[1]?.querySelector('b');if(change){const v=parseFloat(change.textContent);change.textContent=(v>0?'+':'')+change.textContent;change.className=v>0?'green':v<0?'red':''}}
const fmtChange=n=>(n>0?'+':'')+n.toFixed(2)+'%'
function setEmptyChart(empty){$('chartEmpty').hidden=!empty}
function chartColors(){
 return {grid:'#e3eaf2',label:'#52677f',up:'#2265a8',down:'#bd5054',vwap:'#b6892f',crosshair:'#839cb7',volume:'#749fc9'}
}
function updateMarketCoverage(){
 const feeds=Object.values(cache).filter(item=>item?.bars?.length)
 const latest=feeds.reduce((ts,item)=>Math.max(ts,item.bars.at(-1)[0]),0)
 $('listingCount').textContent=fmt(list.length)
 $('feedCount').textContent=fmt(feeds.length)
 $('latestSession').textContent=latest?new Date(latest*1000).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'America/New_York'}):'—'
}
function tickLabel(minutes){return String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0')}
function readBars(k,day){
 let b=cache[k]?.bars||[],d=day||date(b.at(-1)?.[0]||0)
 if(day)return b.filter(x=>date(x[0])===d)
 if(!b.length)return []
 const midnight=Math.floor(b.at(-1)[0]/86400)*86400
 let i=b.length
 while(i&&b[i-1][0]>=midnight)i--
 return b.slice(i)
}
const setupCache=new WeakMap()
function idea(b){
 if(!b.length||b.length<7)return null
 if(setupCache.has(b[0])&&setupCache.get(b[0]).length===b.length)return setupCache.get(b[0]).result
 const cutoff=(date(b[0][0]).endsWith('-12-24')||(()=>{const d=new Date(b[0][0]*1000);return d.getUTCMonth()===10&&d.getUTCDay()===5&&d.getUTCDate()>=23&&d.getUTCDate()<=29})())?'12:45':'15:45'
 let result=null,turn=0,vol=0
 const ceiling=Math.max(...b.slice(0,6).map(x=>x[2]))
 if(!['09:30','09:35'].includes(time(b[0][0])))return null
 for(let j=0;j<b.length;j++){
 const [t,o,h,l,p,n]=b[j]
 if(t!==b[0][0]+j*300||time(t)>=cutoff)break
 turn+=(h+l+p)*n/3;vol+=n
 if(j<6||turn<250000||p<1||time(t)>=(cutoff==='12:45'?'12:00':'15:00'))continue
 const prev=b.slice(j-6,j),ratio=n*6/prev.reduce((s,r)=>s+r[5],0)
 if(p<=ceiling||p<=turn/vol||ratio<1.25||b[j-1][4]>ceiling)continue
 const limit=Math.ceil(p*100)/100,stop=Math.floor(Math.min(p*.995,...b.slice(j-2,j+1).map(x=>x[3]))*100)/100
 const risk=limit-stop
 if(risk<=0||risk>limit*.03)continue
 const target=+(limit+2*risk).toFixed(2)
 const qty=Math.min(Math.floor(9989/(limit*1.001)),Math.floor(n*.01),Math.floor(80/(risk+limit*.002)))
 if(qty<=0||qty*(target-limit-(target+limit)*.001)<=19.90)continue
 result={t,limit,stop,target,qty,ratio,cutoff,j,state:'Watch',last:b.at(-1)[0]}
 }
 if(result){
 const r=result,next=b[r.j+1]
 if(next){
 if(next[0]!==r.t+300||next[1]>r.limit||next[1]<=r.stop)r.state='Skipped'
 else{
 r.state='Tracking'
 for(let z=r.j+1;z<b.length;z++){
 const [t,o,h,l]=b[z]
 if(t!==b[z-1][0]+300){r.state='Gap in data';break}
 if(time(t)>=cutoff){r.state='Time exit';break}
 if(l<=r.stop){r.state='Stop hit';break}
 if(h>=r.target){r.state='Target hit';break}
 }
 }
 }
 }
 setupCache.set(b[0],{length:b.length,result})
 return result
}
function label(r){
 const age=Date.now()/1000-r.last-300
 return age<0||age>120||time(r.last+300)>=r.cutoff?'Review · '+r.state:r.state
}
function plans(){
 const box=$('plans')
 box.hidden=mode!=='Buy ideas'||(ideaUnderTen&&!belowTen(shown.at(-1)?.[4]))
 if(box.hidden)return
 const r=idea(shown)
 box.innerHTML='<h2>Buy ideas · Paper only</h2><p>Latest qualifying breakout per loaded symbol. Review means historical only. Check the date and the next open before considering an entry. Stale setups are for review only.</p>'
 if(!r&&ideaUnderTen&&!strictOnly&&shown.length){
 const v=shown.reduce((s,x)=>s+x[4]*x[5],0)
 if(candidate(shown,v,shown.at(-1)[4])){
 box.innerHTML='<h2>Watch only · No entry signal</h2><p>'+date(shown[0][0])+' · About US$'+(v/1e6).toFixed(2)+'M traded across '+shown.length+' five-minute intervals. The session high and low were at least 1% apart relative to the last price. No qualifying breakout in this session.</p>'
 return
 }
 }
 if(!r){box.innerHTML+='<b>No qualifying entry for this session.</b>';return}
 const state=label(r)
 box.innerHTML+='<b class="green">'+key+' · '+date(r.t)+' · '+time(r.t+300)+' ET · '+state+'</b><p>'+r.ratio.toFixed(1)+'× recent volume, above the recorded range starting at '+time(shown[0][0])+' ET and estimated volume-weighted price.</p><div class="metrics">'+[['Buy limit',cash(r.limit)],['Stop exit',cash(r.stop)],['Take profit',cash(r.target)],['Exit by',r.cutoff+' ET']].map(([a,v])=>'<div><small>'+a+'</small><b>'+v+'</b></div>').join('')+'</div><p>'+(state==='Watch'?'Consider only the next five-minute open.':'No new entry from this signal.')+' Skip if the open is above the limit or at or below the stop. Once in, exit on the first stop, target or time cutoff. Exit earlier on shortened sessions.</p><small>Example size up to '+r.qty+' shares on US$10,000. Estimated loss at the stop '+cash(19.9+r.qty*(r.limit-r.stop+.001*(r.stop+r.limit)))+' including costs. Gaps and slippage can increase losses.</small>'
}
async function refreshIdeas(){
 if(playing||mode!=='Buy ideas'||$('updateIdeas').disabled)return
 $('updateIdeas').disabled=true
 const keys=Object.keys(cache)
 for(let j=0;j<keys.length&&!playing&&mode==='Buy ideas';j+=3){
 await Promise.all(keys.slice(j,j+3).map(async k=>{try{let a=await (await fetch('/'+k)).json();if(a)cache[k]=a}catch{}}))
 if(!playing&&mode==='Buy ideas'){$('updateIdeas').textContent='Checking '+Math.min(j+3,keys.length)+' / '+keys.length;scan()}
 await new Promise(r=>setTimeout(r,400))
 }
 $('updateIdeas').textContent='Refresh saved symbols';$('updateIdeas').disabled=false
 if(!playing&&mode==='Buy ideas')selectDay()
}
$('updateIdeas').onclick=refreshIdeas

let ideaUnderTen=false,strictOnly=false
const attempted=new Set()
function candidate(b,v,p){
 if(!belowTen(p)||v<500000||b.length<30)return false
 return (Math.max(...b.map(x=>x[2]))-Math.min(...b.map(x=>x[3])))/p>=.01
}
$('strictOnly').onclick=()=>{
 strictOnly=!strictOnly
 $('strictOnly').ariaPressed=String(strictOnly)
 $('strictOnly').textContent=strictOnly?'Show candidates':'Setups only'
 page=0;scan();$('rows').scrollTop=0
 const first=$('rows').querySelector('button')
 if(first&&!playing)load(first.dataset.key);else render()
}
$('discover').onclick=async()=>{
 if(playing||$('updateIdeas').disabled)return
 const q=list.filter(d=>!cache[d.key]&&!attempted.has(d.key)&&!['ETP','CDR','Closed-End Funds'].includes(d.sector)&&(!$('ex').value||$('ex').value===d.ex)&&(!$('sector').value||$('sector').value===d.sector)&&
 (d.name+' '+d.key).toLowerCase().includes($('query').value.trim().toLowerCase()))
 .slice(0,100)
 let done=0,added=0,miss=0
 $('discover').disabled=$('updateIdeas').disabled=true
 try{
 while(done<q.length&&miss<10&&!playing&&ideaUnderTen&&mode==='Buy ideas'){
 await Promise.all(q.slice(done,done+2).map(async d=>{
 try{
 const a=await(await fetch('/'+d.key)).json()
 if(a?.bars?.length){cache[d.key]=a;added++;miss=0}
 else {miss++;attempted.add(d.key)}
 }catch{miss++}
 done++
 }))
 $('progress').textContent=done+' checked · '+added+' feeds added'
 if(done%10===0)scan()
 await new Promise(resolve=>setTimeout(resolve,550))
 }
 $('progress').textContent=!q.length?'No more unscanned stocks for these filters.':done+' checked · '+added+' feeds added'+(miss>=10?' · Data unavailable, retry later.':'')
 }finally{$('discover').disabled=$('updateIdeas').disabled=false;scan()}
}
const belowTen=p=>Number.isFinite(p)&&p>0&&p<10
function scan(){
 updateMarketCoverage()
 $('cheapTools').hidden=mode!=='Buy ideas'||!ideaUnderTen
 $('ideaFilters').hidden=mode!=='Buy ideas'
 $('anyPrice').ariaPressed=String(!ideaUnderTen)
 $('underTen').ariaPressed=String(ideaUnderTen)
 $("updateIdeas").hidden=mode!=="Buy ideas"
 if(!$('rail').children.length)$('rail').innerHTML=modes.map(m=>'<button type="button">'+m+'</button>').join('')
 for(const button of $('rail').children){button.classList.toggle('on',button.textContent===mode);button.setAttribute('aria-pressed',String(button.textContent===mode))}
 let rows=list.filter(d=>(!$('ex').value||d.ex===$('ex').value)&&(!$('sector').value||d.sector===$('sector').value)&&(d.name+' '+d.key).toLowerCase().includes($('query').value.trim().toLowerCase())).map(d=>{
 const b=readBars(d.key),p=b.at(-1)?.[4],r=(p/b[0]?.[1]-1)*100,v=b.reduce((s,x)=>s+x[4]*x[5],0)
 return {d,p,r,v,watch:mode==='Buy ideas'&&ideaUnderTen&&!strictOnly&&candidate(b,v,p),plan:mode==='Buy ideas'?idea(b):null,dt:b.length?date(b[0][0]).slice(5):''}
 }).filter(x=>mode==='Buy ideas'?(ideaUnderTen?belowTen(x.p)&&(x.plan||x.watch):x.plan):mode==='Directory'||(mode==='Watchlist'?stars.has(x.d.key):mode==='Under $1'?x.p<1:mode==='Gainers'?x.r>0:x.v>0))
 if(mode==='Buy ideas')rows.sort((x,y)=>(y.plan?.t||0)-(x.plan?.t||0)||(y.plan?.ratio||0)-(x.plan?.ratio||0)||y.v-x.v)
 if(mode==='Active'||mode==='Under $1')rows.sort((a,b)=>b.v-a.v)
 if(mode==='Gainers')rows.sort((a,b)=>b.r-a.r)
 const pages=Math.max(1,Math.ceil(rows.length/40));page=Math.min(page,pages-1)
 $('count').textContent=rows.length+(rows.length===1?' match · ':' matches · ')+Object.keys(cache).length+' feeds saved'
 if(mode==='Buy ideas'&&ideaUnderTen){
 const setups=rows.filter(x=>x.plan).length
 $('count').textContent=setups+' setups · '+(rows.length-setups)+' watch only · '+Object.keys(cache).length+' feeds saved'
 }
 $('page').textContent=(page+1)+' / '+pages;$('prev').disabled=!page;$('next').disabled=page>=pages-1

 const focusKey=document.activeElement?.closest('.row')?.dataset.key
 const view=[mode,page,$('query').value,$('ex').value,$('sector').value,ideaUnderTen,strictOnly].join('|')
 const visible=rows.slice(page*40,page*40+40)
 $('rows').innerHTML=visible.map(({d,p,r,dt,plan,v,watch})=>'<button type="button" data-key="'+esc(d.key).replaceAll('"','&quot;')+'" aria-pressed="'+(d.key===key)+'" class="row '+(d.key===key?'on':'')+'"><span class="row-symbol"><span class="row-avatar" aria-hidden="true">'+esc(d.key.slice(0,2))+'</span><span class="row-copy"><b>'+esc(d.key)+'</b>'+(plan?'<small>'+esc(label(plan))+' · '+time(plan.t+300)+'</small>':watch?'<small>Watch only · US$'+(v/1e6).toFixed(1)+'M est.</small>':'')+'<small>'+esc(d.name)+'</small></span></span><span class="row-quote">'+(p?'$'+fmt(p)+'<small class="'+(r<0?'red':r>0?'green':'')+'">'+dt+' · '+fmtChange(r)+'</small>':'<small>Load ↗</small>')+'</span></button>').join('')||'<p class="empty-results">No matches. Try changing your filters.</p>'
 if(focusKey)[...$('rows').children].find(row=>row.dataset.key===focusKey)?.focus({preventScroll:true})
 if(view!==lastScannerView){lastScannerView=view;revealRows()}
}
let range=1,archive=null,requested='',waiting=false,points=[]
const ranges=['1 hour','1 day','1 week','1 month','1 year','All time']
const rangeLabels=['1H','1D','1W','1M','1Y','All']
async function fetchArchive(){
 const k=key
 if(requested===k&&waiting)return
 requested=k;waiting=true;render()
 try{const a=await (await fetch('/history/'+k)).json();if(k===key&&a?.key===k)archive=a}catch{}
 if(requested===k){waiting=false;render()}
}
$('ranges').onclick=e=>{
 const idx=e.target.dataset.idx
 if(idx==null||e.target.disabled)return
 range=+idx
 if(range>=3&&archive?.key!==key)fetchArchive()
 else render()
}
function chartData(){
 if(range===0)return shown.filter(x=>x[0]>(shown.at(-1)?.[0]??0)-3600)
 if(range===1)return shown
 if(range===2)return cache[key]?.bars||[]
 const data=archive?.key===key?archive.bars:[]
 if(!data.length||range===5)return data
 const dt=new Date(data.at(-1)[0]*1000),day=dt.getUTCDate()
 dt.setUTCDate(1);dt.setUTCMonth(dt.getUTCMonth()-(range===3?1:12))
 dt.setUTCDate(Math.min(day,new Date(Date.UTC(dt.getUTCFullYear(),dt.getUTCMonth()+1,0)).getUTCDate()))
 return data.filter(b=>date(b[0])>=dt.toISOString().slice(0,10))
}
function rangePlot(){
 const c=$('chart'),w=c.clientWidth,h=c.clientHeight,s=devicePixelRatio||1
 c.width=w*s;c.height=h*s
 const ctx=c.getContext('2d');ctx.scale(s,s)
 const b=points=chartData(),last=b.at(-1)
 setEmptyChart(!last);if(!last)return
 const colors=chartColors()
 const top=Math.max(...b.map(r=>r[2])),bottom=Math.min(...b.map(r=>r[3])),maxV=Math.max(...b.map(r=>r[5]))
 const X=j=>8+(w-86)*(j+.5)/b.length,Y=p=>12+(top-p)/(top-bottom||1)*(h-90)
 ctx.font='11px Segoe UI';ctx.textBaseline='middle'
 for(let j=0;j<=4;j++){
 const price=bottom+(top-bottom)*j/4
 ctx.fillStyle=colors.grid;ctx.fillRect(5,Y(price),w-78,1)
 ctx.fillStyle=colors.label;ctx.fillText(fmt(price),w-68,Y(price)+4)
 }
 const ticks=Math.min(b.length,w<480?3:6)
 for(let j=0;j<ticks;j++){
 const idx=Math.round(j*(b.length-1)/Math.max(ticks-1,1)),t=b[idx][0]
 const label=range===0?time(t):range===5?date(t).slice(0,4):date(t).slice(5)
 ctx.fillStyle=colors.grid;ctx.fillRect(X(idx),12,1,h-36)
 ctx.fillStyle=colors.label
 ctx.fillText(label,Math.max(1,X(idx)-14),h-6)
 }
 const dx=Math.max(1,(w-86)/b.length*.65),candles=b.length<(w-86)/3
 ctx.beginPath()
 b.forEach(([t,o,hi,lo,p,v],j)=>{
 const u=X(j);ctx.fillStyle=p>=o?colors.volume:colors.down
 ctx.globalAlpha=.42;ctx.fillRect(u-dx/2,h-24,dx,-v/(maxV||1)*39);ctx.globalAlpha=1
 ctx.fillStyle=p>=o?colors.up:colors.down
 if(candles){ctx.fillRect(u,Y(hi),1,Math.max(1,Y(lo)-Y(hi)));ctx.fillRect(u-dx/2,Y(Math.max(o,p)),dx,Math.max(1,Math.abs(Y(o)-Y(p))))}
 else ctx.lineTo(u,Y(p))
 })
 if(!candles){ctx.strokeStyle=colors.up;ctx.lineWidth=1.8;ctx.stroke()}
}
function showBar(r){
 $('info').textContent=r?date(r[0])+(range<3?' '+time(r[0])+' ET':'')+' · Open '+fmt(r[1])+'   High '+fmt(r[2])+'   Low '+fmt(r[3])+'   Close '+fmt(r[4]):''
}
$('chart').onpointermove=e=>{
 const c=$('chart'),w=c.clientWidth,h=c.clientHeight
 draw()
 let bar,x
 if(range===1){
  const slot=Math.floor((e.offsetX-6)/((w-72)/78))
  bar=shown.find(r=>{const [hour,minute]=time(r[0]).split(':').map(Number);return (hour*60+minute-570)/5===slot})
  x=6+(slot+.5)*(w-72)/78
 }else{
  const j=Math.floor((e.offsetX-8)/(w-86)*points.length)
  bar=points[j];x=8+(j+.5)*(w-86)/Math.max(1,points.length)
 }
 if(!bar||x<0||x>w-60)return
 const ctx=c.getContext('2d');ctx.save();ctx.strokeStyle=chartColors().crosshair;ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(x,3);ctx.lineTo(x,h-23);ctx.stroke();ctx.restore();showBar(bar)
}
$('chart').onpointerleave=()=>{draw();showBar(range===1?shown.at(-1):points.at(-1))}
function paintRange(){
 if(!$('ranges').children.length)$('ranges').innerHTML=ranges.map((s,j)=>'<button type="button" data-idx="'+j+'" aria-label="'+s+'" title="'+s+'">'+rangeLabels[j]+'</button>').join('')
 for(const button of $('ranges').children){const j=Number(button.dataset.idx);button.setAttribute('aria-pressed',String(range===j));button.disabled=playing&&j>1}
 $('vwapLegend').hidden=range!==1
 $('session').hidden=range>=2
 if(range===1)return
 const b=points,l=b.at(-1)
 $('status').textContent=l?ranges[range]+' · '+date(b[0][0])+' to '+date(l[0])+' · '+(range<3?'5 min · '+time(b[0][0])+' – '+time(l[0])+' ET':'Daily · '+b.length+' sessions')+' · Yahoo Finance':waiting?'Loading price history…':'No data available for this range'
 $('metrics').innerHTML=l?[['Last close','$'+fmt(l[4])],['From first open',((l[4]/b[0][1]-1)*100).toFixed(2)+'%'],['Period high','$'+fmt(Math.max(...b.map(x=>x[2])))],['Period low','$'+fmt(Math.min(...b.map(x=>x[3])))]] .map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join(''):''
 showBar(l)
 if(range>=2)$('signal').textContent='Use 1 day for intraday signals'
}

function draw(){
 if(range!==1){rangePlot();return shown.reduce((s,r)=>s+(r[2]+r[3]+r[4])*r[5]/3,0)/shown.reduce((s,r)=>s+r[5],0)}
 const c=$('chart'),w=c.clientWidth,h=c.clientHeight,s=devicePixelRatio||1
 c.width=w*s;c.height=h*s;const x=c.getContext('2d');x.scale(s,s)
 const b=shown;setEmptyChart(!b.length);if(!b.length)return
 const colors=chartColors()
 const lo=Math.min(...b.map(j=>j[3])),hi=Math.max(...b.map(j=>j[2])),v=Math.max(...b.map(j=>j[5])),y=p=>12+(hi-p)/(hi-lo||1)*(h-95),dx=(w-72)/78
 const slot=t=>{const [hh,mm]=time(t).split(':').map(Number);return (hh*60+mm-570)/5}
 x.font='11px Segoe UI';for(let j=0;j<=4;j++){let p=lo+(hi-lo)*j/4;x.fillStyle=colors.grid;x.fillRect(4,y(p),w-68,1);x.fillStyle=colors.label;x.fillText(fmt(p),w-59,y(p)+3)}
 for(let j=0;j<78;j+=w<550?24:12){
  x.fillStyle=colors.grid;x.fillRect(5+j*dx,12,1,h-35)
  x.fillStyle=colors.label;x.fillText(tickLabel(570+j*5),5+j*dx,h-7)
 }
 let tot=0,vol=0,weighted=0,last=-2
 x.beginPath()
 for(let [t,o,a,l,p,n] of b){
 const k=slot(t),u=6+(k+.5)*dx; x.fillStyle=p>=o?colors.up:colors.down
 x.fillRect(u,y(a),1,Math.max(1,y(l)-y(a)));x.fillRect(u-dx*.32,y(Math.max(o,p)),dx*.68,Math.max(1,Math.abs(y(o)-y(p))))
 x.fillStyle=p>=o?colors.volume:colors.down
 x.globalAlpha=.5;x.fillRect(u-dx*.32,h-22-n/(v||1)*45,dx*.68,n/(v||1)*45);x.globalAlpha=1
 tot+=(a+l+p)*n/3;vol+=n;weighted=vol?tot/vol:0
 x[k===last+1?'lineTo':'moveTo'](u,y(weighted));last=k
 }x.strokeStyle=colors.vwap;x.lineWidth=1.6;x.stroke()
 return weighted
}
function render(){
 shown=playing?bars.slice(0,i):bars
 plans();const b=shown,l=b.at(-1),p=l?.[4],d=list.find(z=>z.key===key),vw=draw()
 $('ticker').textContent=key;$('symbolMark').textContent=key.slice(0,2);$('company').textContent=d?[d.name,d.sector].filter(Boolean).join(' · '):'Unknown symbol';$('exchangeTag').textContent=d?.ex||''
 $('source').href='https://finance.yahoo.com/quote/'+key+'/'
 $('star').disabled=false;$('star').textContent=stars.has(key)?'★ Saved':'☆ Watch';$('star').setAttribute('aria-pressed',String(stars.has(key)))
 $('status').textContent=playing&&l?'REPLAY · '+date(l[0])+' · '+time(l[0])+' ET':l?'Last bar starts '+date(l[0])+' · '+time(l[0])+' ET · 5 min · '+(loading?'Checking…':'Saved data'):loading?'Requesting Yahoo Finance…':'No matching intraday data available'
 $('metrics').innerHTML=l?[['Last close','$'+fmt(p)],['From open',((p/b[0][1]-1)*100).toFixed(2)+'%'],['Volume',fmt(b.reduce((s,j)=>s+j[5],0))],['Est. VWAP',Number.isFinite(vw)?'$'+fmt(vw):'—']].map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join(''):''
 $('info').textContent=l?time(l[0])+' ET   ·   Open '+fmt(l[1])+'   High '+fmt(l[2])+'   Low '+fmt(l[3])+'   Close '+fmt(p):''
 const ready=l&&b.length>=7&&['09:30','09:35'].includes(time(b[0][0]))&&l[0]-b[0][0]===(b.length-1)*300&&l[5]>b.slice(-7,-1).reduce((s,j)=>s+j[5],0)/6
 $('signal').textContent=!l?'':!ready?'No confirmed setup':p>vw&&p>Math.max(...b.slice(0,6).map(j=>j[2]))?'Upside breakout':p<vw&&p<Math.min(...b.slice(0,6).map(j=>j[3]))?'Downside break':'Inside range'
 $('value').textContent=cash(bank+held*(p||0));$('position').textContent=held?held+' shares · Cash '+cash(bank):'No position · '+cash(bank)+(playing&&i===bars.length?' · Session finished':'')
 $('start').disabled=bars.length<8||held>0||loading;$('start').textContent=playing?'Exit replay':'Start replay'
 $('session').disabled=playing;$('refresh').disabled=playing||loading
 $('step').disabled=!playing||i>=bars.length;$('buy').disabled=$('step').disabled||!!held||i>=bars.length-1;$('sell').disabled=!held
 paintRange()
 setMetricColors()
 const instrumentView=key+'|'+range+'|'+$('session').value+'|'+(playing?'replay':'market')
 if(instrumentView!==lastInstrumentView){lastInstrumentView=instrumentView;reveal(document.querySelector('.instrument-identity'));reveal($('metrics'),{distance:5,delay:.025});reveal(document.querySelector('.chart-area'),{distance:3,delay:.04})}
 const displayedValue=$('value').textContent;if(displayedValue!==lastPaperValue){if(lastPaperValue)reveal($('value'),{distance:3,duration:.18});lastPaperValue=displayedValue}
 const logMarkup=log.map(x=>'<div class="log-entry">'+esc(x)+'</div>').join('')||'<p class="empty-log">Start a replay to practice a trade.</p>'
 if(lastLog!==logMarkup){lastLog=logMarkup;$('log').innerHTML=logMarkup;if(log.length)reveal($('log').firstElementChild,{distance:4,duration:.2})}
}
function selectDay(day){
 const dates=[...new Set((cache[key]?.bars||[]).map(x=>date(x[0])))].reverse()
 $('session').innerHTML=dates.map(d=>'<option>'+d+'</option>').join('')
 if(dates.includes(day))$('session').value=day
 bars=readBars(key,$('session').value);render()
}
async function load(k,keep=false){
 if(playing)return
 key=k;const day=keep?$('session').value:null
 loading=true;selectDay(day);scan();if(range>=3)fetchArchive()
 try{const r=await fetch('/'+k);if(r.ok){const a=await r.json();if(a)cache[k]=a}}catch{}
 if(k===key&&!playing){loading=false;selectDay(day);scan()}
}
function fill(sell,n,p,t){
 p=+p.toFixed(3);let gross=Math.round(n*p*100+1e-7),cost=(995+Math.round(gross/1000))/100
 if(!sell&&n*p+cost>bank){log.unshift('Order rejected · Insufficient cash');return}
 bank=(Math.round(bank*100)+(sell?1:-1)*gross-Math.round(cost*100))/100;held=sell?0:n
 log.unshift(time(t)+' ET · '+(sell?'Sold ':'Bought ')+n+' × $'+fmt(p)+' · Cost '+cash(cost))
}
function advance(action){
 const n=Number($('qty').value)
 if(action==='buy'&&(!Number.isSafeInteger(n)||n<1||n>shown.at(-1)[5]*.01)){log.unshift('Enter 1 to '+Math.floor(shown.at(-1)[5]*.01)+' whole shares based on last volume.');render();return}
 let bar=bars[i++]
 if(action==='buy')fill(false,n,bar[1],bar[0])
 if(action==='sell')fill(true,held,bar[1],bar[0])
 if(i===bars.length&&held)fill(true,held,bar[4],bar[0]+300)
 render()
}
$('start').onclick=()=>{if($('start').disabled)return;playing=!playing;range=1;i=6;bank=10000;log=[];render()}
for(let k of ['step','buy','sell'])$(k).onclick=()=>advance(k)
$('star').onclick=()=>{stars.has(key)?stars.delete(key):stars.add(key);try{localStorage.dayWatchUSStars=JSON.stringify([...stars])}catch{}scan();render()}
$('ideaFilters').onclick=e=>{
 if(e.target.tagName!=='BUTTON')return
 ideaUnderTen=e.target.id==='underTen'
 page=0
 scan()
 $('rows').scrollTop=0
 const first=$('rows').querySelector('button')
 if(first&&!playing)load(first.dataset.key)
 else render()
}
$('rail').onclick=e=>{if(e.target.tagName==='BUTTON'){mode=e.target.textContent;page=0;scan();let first=$('rows').querySelector('button');if(mode==='Buy ideas'&&first&&!playing)load(first.dataset.key);else render()}}
$('rows').onclick=e=>{const k=e.target.closest('button')?.dataset.key;if(k){if(playing)return alert('Close any position and exit replay first.');load(k)}}
$('next').onclick=()=>{page++;scan();$('rows').scrollTop=0};$('prev').onclick=()=>{page--;scan();$('rows').scrollTop=0}
for(const k of ['ex','sector','query'])$(k).oninput=()=>{page=0;scan();$('rows').scrollTop=0}
$('session').onchange=()=>selectDay($('session').value)
$('refresh').onclick=()=>load(key)
$('methodologyLink').onclick=()=>{$('methodology').open=true}
const resizeChart=new ResizeObserver(()=>{if(list.length)draw()})
resizeChart.observe($('chart'))
reveal(document.querySelector('.workspace-heading'),{distance:6})
reveal(document.querySelector('.scanner'),{distance:8,delay:.04})
reveal(document.querySelector('.instrument'),{distance:8,delay:.07})
reveal(document.querySelector('.paper'),{distance:8,delay:.1})
fetch('/data').then(r=>{if(!r.ok)throw new Error('Data unavailable');return r.json()}).then(a=>{
 if(!Array.isArray(a.list)||!a.cache||!a.list.length)throw new Error('Empty directory')
 list=a.list;cache=a.cache
 if(!list.some(d=>d.key===key))key=list[0].key
 for(let s of [...new Set(list.map(d=>d.sector))].filter(Boolean).sort())$('sector').add(new Option(s,s))
 load(key);setInterval(()=>{if(!playing&&!loading)load(key,true)},60000)
}).catch(()=>{
 $('count').textContent='Directory unavailable'
 $('rows').innerHTML='<p class="empty-results">Could not load the local market directory.</p>'
 $('status').textContent='Check that the DayDesk server is running, then reload.'
 $('chartEmpty').hidden=false
 for(const id of ['start','step','buy','sell','refresh','star','prev','next'])$(id).disabled=true
})
