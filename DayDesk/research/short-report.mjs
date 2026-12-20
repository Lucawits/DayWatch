import fs from 'node:fs'
const root=new URL('../.automation/',import.meta.url)
const usd=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n)
const pnl=n=>`<b class="${n<0?'loss':'gain'}">${usd(n)}</b>`
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')

function table(rows,cheap){
  const group=rows.filter(r=>r.cheap===cheap).sort((a,b)=>a.name.localeCompare(b.name)||a.fold.localeCompare(b.fold))
  const stats=group.map(r=>r.short.summary)
  const trades=stats.reduce((n,s)=>n+s.trades,0),wins=stats.reduce((n,s)=>n+s.wins,0)
  const tickers=new Set(group.flatMap(r=>r.short.trades.map(t=>t.k)))
  return `<h3>${cheap?'Penny stocks · $0.10 to under $5':'Original price ranges'}</h3>
    <p>${wins} of ${trades} trades profitable (${(wins/trades*100).toFixed(1)}%) across ${tickers.size} traded symbols. ${stats.filter(s=>s.reason==='Drawdown').length} of 6 short portfolios reached the loss limit.</p>
    <div class="scroll"><table><thead><tr><th>Rule / group</th><th>Short net</th><th>Buy net</th><th>Short trades</th><th>Winners</th><th>Last day</th></tr></thead><tbody>
    ${group.map(r=>{
      const s=r.short.summary
      return `<tr><td>${r.name} ${r.fold==='one'?'A':'B'}</td><td>${pnl(s.net)}</td><td>${pnl(r.long.summary.net)}</td><td>${s.trades}</td><td>${s.winPct}%</td><td>${s.last}${s.reason?' *':''}</td></tr>`
    }).join('')}</tbody></table></div>
    <details><summary>Costs and short trade records</summary>
    ${group.map(r=>{
      const s=r.short.summary
      return `<details><summary>${r.name} ${r.fold==='one'?'A':'B'} · ${usd(s.net)}</summary>
      <p>${r.files} screened · ${s.symbols} traded · ${s.restricted} signals skipped by the short-sale screen · ${s.dd}% peak decline</p>
      <p>Price moves ${pnl(s.gross)} · Commissions and fees ${usd(s.fees)} · Borrow and locate ${usd(s.loan)} · Fill costs and rounding ${usd(s.gross-s.net-s.fees-s.loan)}</p>
      <p>Higher cost test ${pnl(r.stressed.summary.net)} through ${r.stressed.summary.last}</p>
      <div class="scroll"><table><thead><tr><th>Date</th><th>Stock</th><th>Shares</th><th>Short</th><th>Cover</th><th>Net</th></tr></thead>
      <tbody>${r.short.trades.map(t=>`<tr><td>${esc(t.date)}</td><td>${esc(t.k)}${t.closingFallback?' †':''}</td><td>${t.qty}</td><td>${t.price}</td><td>${t.exit}</td><td>${pnl(t.pnl)}</td></tr>`).join('')}</tbody></table></div></details>`
    }).join('')}</details>`
}

export function shortReport(){
  const files=['short-hourly','short-daily'].map(k=>new URL(k+'/outcome.json',root))
  if(!files.every(f=>fs.existsSync(f)))return ''
  const rows=files.flatMap(f=>JSON.parse(fs.readFileSync(f)))
  for(const r of rows)for(const run of [r.short,r.long,r.stressed]){
    if(run.summary.reason?.startsWith('Unresolved')||Math.abs(run.trades.reduce((s,t)=>s+t.pnl,0)-run.summary.net)>.001)throw Error('Short comparison incomplete')
  }
  const profitable=rows.filter(r=>r.short.summary.net>0).length
  const screened=rows.filter(r=>!r.cheap&&r.name!=='Rebound').reduce((s,r)=>s+r.files,0)
  return `<section id="shorts"><h2>Short selling · ${profitable} of ${rows.length} portfolios profitable</h2>
    <p>We reversed the three rules on ${screened.toLocaleString('en-US')} new listings, using two separate stock groups for each rule. Each simulation starts with US$10,000. Buying and shorting follow the same rankings with separate stops, eligibility and end dates. * marks an early stop at a 5% drop from the account peak.</p>
    ${table(rows,true)}${table(rows,false)}
    <details><summary>How the short simulations work</summary>
    <p>Momentum and rebound use two groups of 450 and 449 stocks from February 2025 through December 18, 2026. The opening discount uses two different groups of 275 from January 2018 through December 18, 2026. Original signal ranges are $4 to below $10 for momentum and $4 to below $500 for the other two. Penny runs lower the minimum to $0.10 and cap the price below $5. The ranges overlap. Results across portfolios cannot be added as one account.</p>
    <p>Each short uses a simulated 2.5% protective stop above entry. The daily rule assumes a conditional opening fill on the same gap that would have triggered the buy. Hourly records with zero volume cannot supply a fill. † marks a fallback to a recorded daily close when the scheduled exit lacked volume. Nominal hourly share counts are used with split-restored prices.</p>
    <p>We assumed a 30% annual borrow rate for a day plus half a cent per share for locates under $5. Stress assumptions rise to 100% annualized, two cents per share and 0.15% worse fills per side. Real borrow rates, availability, spreads and broker eligibility are unknown. The simulation reserves at least $2.50 a share and uses up to $1,000 per position. It does not model a particular margin account.</p>
    <p>A conservative <a href="https://www.sec.gov/investor/pubs/regsho.htm">Regulation SHO</a> screen skips likely restricted entries after a 10% price decline, including the following session. Historical quotes, formal restriction flags and locates were unavailable. All results are conditional paper estimates.</p></details></section>`
}
