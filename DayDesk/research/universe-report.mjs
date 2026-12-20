import fs from 'node:fs'
const root=new URL('../.automation/all-penny/',import.meta.url)
const read=f=>JSON.parse(fs.readFileSync(new URL(f+'.json',root)))
const fmt=x=>x.toLocaleString('en-US')
const pct=x=>(100*x).toFixed(1)+'%'
const usd=x=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(x)
const color=x=>`<b class="${x<0?'loss':'gain'}">${usd(x)}</b>`
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const labels={logistic:'Logistic regression',profit:'Forest · chance of profit',periodic:'Time of day',
  direction:'Forest · direction',boost:'Boosted trees',reversal:'Reversal',momentum:'Momentum',edge:'Forest · expected net gain',selected:'Validation choice'}
const sum=(a,fn)=>a.reduce((s,v)=>s+fn(v),0)
const bucket=i=>'ABCD'[i]
const thin=(s,r)=>!s.penny?'No close under $5':!s.training&&!s.validation&&!s.final?'Too few consecutive prices':
  !r?'No qualifying final window':!r.scored?'Missing outcome':!r.liquid?'Forecast only':'Trading screen'
export function universeReport(){
  if(!fs.existsSync(new URL('summary.json',root)))return ''
  const {info,results}=read('summary')
  const sets=[0,1,2,3].map(i=>read('results-'+i))
  const extra=[0,1,2,3].map(i=>read('guards-'+i))
  const universe=read('symbols')
  const stocks=universe.filter(x=>x.penny).sort((a,b)=>a.k.localeCompare(b.k))
  const inv=Object.assign({},...sets.map(x=>x.inventory))
  const scored=Object.values(inv).filter(s=>s.scored).length
  const unavailable=universe.filter(s=>!s.prints&&s.status!=='above')
  const techniques=Object.keys(labels).filter(k=>k!=='selected')
  const rows=[['Symbol','Group','Status','Signals','Observed returns','Liquid signals',...techniques.flatMap(n=>[n+' top decile',n+' observed',n+' rises'])]]
  const audit=stocks.map(s=>{
    const r=inv[s.k],status=thin(s,r)
    rows.push([s.k,bucket(s.fold),status,r?.forecasts??0,r?.scored??0,r?.liquid??0,...techniques.flatMap(n=>{
      const t=r?.ranks[n]
      return t?[t.top,t.scored,t.wins]:['','','']
    })])
    return `<tr><td><b>${esc(s.k)}</b></td><td>${bucket(s.fold)}</td><td>${status}</td><td>${r?.forecasts??0}</td><td>${r?.scored??0}</td><td>${r?.liquid??0}</td><td>${esc(s.name)}</td></tr>`
  }).join('')
  const csv=rows.map(r=>r.join(',')).join('\r\n')
  fs.writeFileSync(new URL('stock-results.csv',root),csv)
  const priced=Object.values(inv).filter(s=>s.liquid).length
  const table=Object.entries(labels).map(([id,label])=>{
    const stat=results[id],folds=sets.map(s=>s.result[id])
    const n=sum(folds,f=>f.all.n)
    const hit=sum(folds,f=>f.all.hits)/n
    const base=sum(folds,f=>f.all.base*f.all.n)/n
    return `<tr><td>${label}</td><td>${pct(hit)} / ${pct(base)}</td><td>${pct(stat.rate)} / ${pct(stat.base)}</td><td>${stat.beat}/4</td><td>${stat.positive}/4</td><td>${color(stat.meanNet)}</td><td>${usd(stat.meanRandom)}</td></tr>`
  }).join('')
  const methods=Object.entries(labels).map(([id,label])=>`<details><summary>${label}</summary><div class="scroll"><table><thead><tr><th>Group</th><th>Risers</th><th>Random</th><th>Trades</th><th>Before costs</th><th>Net</th><th>Higher costs</th><th>Outcome</th></tr></thead><tbody>${sets.map((set,i)=>{
    const {id:chosen,liquid,stats,stressed,trades}=set.result[id]
    if(Math.abs(sum(trades,t=>t.pnl)-stats.net)>.001)throw Error('Ledger mismatch')
    return `<tr><td>${bucket(i)} ${id==='selected'?labels[chosen]:''}</td><td>${liquid.hits}/${liquid.n}</td><td>${pct(liquid.base)}</td><td>${stats.n}</td><td>${usd(stats.gross)}</td><td>${color(stats.net)}</td><td>${usd(stressed.net)}</td><td>${esc(stats.halted??'Complete')}</td></tr>`
  }).join('')}</tbody></table></div></details>`).join('')
  const lr=results.logistic
  const log=[['Method','Group','Date','Entry UTC','Symbol','Shares','Buy USD','Sell USD','Delay minutes','Fees USD','Gross USD','Net USD','Balance USD']]
  for(const [i,set] of sets.entries())for(const [tech,r] of Object.entries(set.result)){
    for(const t of r.trades)log.push([tech,bucket(i),t.date,new Date(t.ts).toISOString(),t.symbol,t.qty,t.buy,t.sell,t.delay*5,t.fee,t.gross,t.pnl,t.cash])
  }
  const tradeCsv=log.map(r=>r.join(',')).join('\r\n')
  fs.writeFileSync(new URL('paper-trades.csv',root),tradeCsv)
  const logistic=sets.flatMap(f=>f.result.logistic.trades)
  const largest=logistic.reduce((a,b)=>a.pnl<b.pnl?a:b)
  return `<section id="all-penny">
  <div class="head"><h2>US penny stocks · market-wide test</h2><b class="loss">${Object.values(results).filter(x=>x.pass).length} passed</b></div>
  <p>September 25 – December 18, 2026 · Out-of-sample forecasts from November 20 · US dollars</p>
  <div class="stats"><div>Under $5<strong>${fmt(info.penny)}</strong></div><div>Final forecasts by stock<strong>${fmt(info.final)}</strong></div><div>Scorable stocks<strong>${fmt(scored)}</strong></div><div>Trading screen<strong>${fmt(priced)}</strong></div></div>
  <p>Logistic regression picked a riser in <b>${pct(lr.rate)}</b> of liquid-stock windows, versus ${pct(lr.base)} for a random pick. It beat random on direction in ${lr.beat} of 4 groups. The average account lost <b>${usd(-lr.meanNet)}</b> after costs. Direction alone does not measure the size of a loss.</p>
  <p>The score counts price moves before trading costs. Only ${logistic.filter(t=>t.pnl>0).length} of ${logistic.length} executed logistic trades made money. The largest loss was ${usd(-largest.pnl)} on ${largest.symbol} on ${largest.date}, with an exit delayed by ${largest.delay*5} minutes.</p>
  <p><a download="daywatch-penny-stocks.csv" href="data:text/csv;base64,${Buffer.from(csv).toString('base64')}">Download all ${fmt(stocks.length)} stock results (CSV)</a> · <a download="paper-trades.csv" href="data:text/csv;base64,${Buffer.from(tradeCsv).toString('base64')}">Paper trades (CSV)</a></p>
  <details><summary>Look up a stock and check coverage</summary>
  <p>Open this list and use Find in your browser. The CSV counts how often each stock ranked in the top 10% of its group for each method, how often the outcome was available, and how often it rose.</p>
  <div class="scroll"><table><thead><tr><th>Symbol</th><th>Group</th><th>Coverage</th><th>Forecasts</th><th>Scored</th><th>Liquid</th><th>Company</th></tr></thead><tbody>${audit}</tbody></table></div></details>
  <h3>Did each method beat random selection?</h3>
  <p>Hit rates show the top pick / the expected random pick. Group counts use the liquid screen. Profit is the mean across four separate US$10,000 accounts per method, including stopped accounts.</p>
  <div class="scroll"><table><thead><tr><th>Method</th><th>All · hits</th><th>Liquid · hits</th><th>Beat random</th><th>Profitable</th><th>Avg net</th><th>Random net</th></tr></thead><tbody>${table}</tbody></table></div>
  <details><summary>Results for each test group</summary>${methods}</details>
  <details><summary>Follow-up filters and limitations</summary>
  <p>After seeing the results, we explored higher-scoring logistic picks with extra filters on the same dates. These exploratory tests cannot confirm a profitable rule. No trades means no evidence.</p>
  <div class="scroll"><table><thead><tr><th>Screen</th><th>Trades</th><th>Group A</th><th>Group B</th><th>Group C</th><th>Group D</th></tr></thead><tbody>
  ${Object.entries({friction:'Estimated costs below 0.5%',volatility:'Quiet, higher volume',consensus:'Positive forest forecast'}).map(([name,desc])=>`<tr><td>${desc}</td><td>${sum(extra,e=>e[name].stats.n)}</td>${extra.map(e=>`<td>${e[name].stats.n?color(e[name].stats.net):'No trades'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>
  <details><summary>Data, prediction rules and trading costs</summary>
  <p>Screened ${fmt(info.listed)} candidates from <a href="https://www.nasdaqtrader.com/trader.aspx?id=symboldirdefs">Nasdaq Trader’s US exchange directories</a> dated December 18. The screen excludes ETFs, test issues and securities identified by name as warrants, funds, preferred stock and similar instruments. It includes ADRs and some listed trusts. It excludes OTC and delisted names. Using today's listings can bias historical results.</p>
  <p>Of ${fmt(info.read)} with usable Yahoo Finance prices, ${fmt(info.penny)} had a positive five-minute close below $5 and ${fmt(info.usable)} had six consecutive observations at a decision point. ${fmt(info.final)} had forecasts in the last 20 sessions. ${fmt(info.final-scored)} lacked any complete 30-minute outcomes. The price screen is an operational definition, not a legal classification.</p>
  <p>Excluded or unavailable for price screening (${unavailable.length}) · ${unavailable.map(s=>esc(s.k)+(s.status==='non-equity'?' (non-equity)':'')).join(', ')}</p>
  <p>Four groups rotate as held-out stocks. Each model fit the other three groups over the first 30 sessions. The next 10 sessions selected a method and cutoff for the validation-choice row. Each ticker was scored by a model that had never trained on it. Most tickers had appeared in separate earlier experiments. No ticker names entered the predictors.</p>
  <p>Signals use six consecutive five-minute observations and leave five minutes before a 30-minute open-to-open forecast. Missing outcomes stay unscored. The random baseline averages all observed candidates in the same group and window. Trading additionally requires a $0.10 minimum, $100,000 turnover over the six bars and $10,000 in the last one. The liquid-stock screen does not imply an actual order.</p>
  <p>Paper buys use at most 10% of current funds and 0.1% of six-bar share volume. The buy limit is 0.5% above the signal price, capped below $5. Entries cannot overlap. The model charges $0.005 per share per side with a $1 minimum capped at 1% of value, plus modeled sale fees. Each fill worsens by 0.05% or a quarter tick, whichever is greater. The higher-cost test triples that price penalty. Delayed exits wait for the next same-day print. A realized 5% drawdown stops trading, so a gap can exceed the threshold. Random net uses the same decision times and budget, averaging across candidates with zero for unfilled orders and omitting unresolved exits.</p>
  <p>Passing requires a direction advantage across the full and liquid screens and both halves of the liquid test, at least 20 trades per group, positive returns in both halves, higher profit than random picks, a profit without the biggest winner and a profit with higher costs. A pooled session bootstrap adjusts for nine comparisons. This is a short historical test, and portfolio returns overlap in time.</p>
  </details></section>`
}
