import fs from 'node:fs'
import {timingReport} from './logistic-report.mjs'
import {universeReport} from './universe-report.mjs'
import {forecastReport} from './forecast-report.mjs'
import {pennyReport} from './penny-report.mjs'
import {shortReport} from './short-report.mjs'
const dir=new URL('../.automation/',import.meta.url)
const get=f=>JSON.parse(fs.readFileSync(new URL(f+'.json',dir)))
const money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n)
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const pnl=n=>`<b class="${n<0?'loss':'gain'}">${money(n)}</b>`
const tests=[
  ['hourly/under10-','Morning momentum','US$4 to under US$10. Buy the strongest combination of a first-hour gain over 1% and volume above 1.5 times normal.'],
  ['hourly/broad-','Rebound after a weekly decline','US$4 to under US$500. Buy a stock down over 5% in five sessions after a positive first hour on above-normal volume.'],
  ['daily/','Opening discount','Rank the sharpest five-day declines relative to trading range when SPY is above its 200-day average. Bid below the prior close at the open.']
].map(([prefix,name,description])=>{
  const dev=get(prefix+'selection'),r=get(prefix+'test')
  const chosen=dev.results.find(x=>Object.entries(dev.spec).every(([k,v])=>(x.spec??x)[k]===v))
  if(!chosen||JSON.stringify(dev.spec)!==JSON.stringify(r.spec))throw Error('Inconsistent selection')
  if(Math.abs(r.trades.reduce((s,t)=>s+t.pnl,0)-r.summary.net)>.001)throw Error('Trade records do not reconcile')
  return {...r,name,description,dev,chosen}
})
const count=tests.reduce((n,t)=>n+t.dev.results.length,0)
const passed=tests.filter(t=>t.consistent).length
const reddit=get('hourly/reddit-test'),twits=get('daily/sentiment-test')
function chart(ledger){
  let total=0
  const points=[0,...ledger.map(d=>total+=d.net)]
  const top=Math.max(0,...points),bottom=Math.min(0,...points)
  const y=v=>(16+(top-v)*98/(top-bottom||1)).toFixed(2)
  return `<svg aria-label="Cumulative paper profit in US dollars" role="img" viewBox="0 0 600 130">
    <line x1="0" x2="600" y1="${y(0)}" y2="${y(0)}" stroke="#c39325" stroke-dasharray="5 4"/>
    <polyline fill="none" stroke-width="2.1" stroke="#165bb0" points="${points.map((p,i)=>i*600/ledger.length+','+y(p)).join(' ')}"/>
    </svg><div class="axis"><span>${ledger[0].date}</span><span>Gold line = break-even</span><span>${ledger.at(-1).date}</span></div>`
}
function panel(t){
  const s=t.summary,halted=s.halted||s.reason
  return `<section>
    <div class="head"><h2>${t.name}</h2>${pnl(s.net)}</div>
    <p>${t.description}</p>
    <div class="stats"><div>Trades<strong>${s.trades}</strong></div><div>Winners<strong>${s.winPct}%</strong></div>
      <div>Stocks traded<strong>${s.symbols}</strong></div><div>Largest drop<strong>${s.dd}%</strong></div></div>
    <div class="grid"><div>${chart(t.ledger)}</div><div>
    <p>${t.sample.files} unseen listings screened. ${s.positiveDays} profitable days, ${s.negativeDays} losing days and ${s.days-s.positiveDays-s.negativeDays} flat days.
    ${halted?'Stopped at the loss limit.':'Completed the test.'}</p>
    <p>Higher trading costs &nbsp; ${pnl(t.stressed.net)} over ${t.stressed.days} sessions</p>
    <p>Excluding the best trade &nbsp; ${pnl(t.withoutBest)}</p>
    </div></div>
    <details><summary>Development and test periods</summary>
    <p>Training ${pnl(t.chosen.train.net)} · Validation ${pnl(t.chosen.validation.net)} · ${t.dev.results.length} configurations</p>
    ${(t.periods??Object.entries(s.years).map(([q,net])=>({q,net}))).map(p=>`<div class="row"><span>${t.periods?'2026 Q':''}${p.q} ${p.days!==undefined?' · '+p.days+' sessions':''}</span>${p.net===null?'Stopped':pnl(p.net)}</div>`).join('')}
    </details>
    <details><summary>All ${s.trades} paper trades</summary><div class="scroll"><table><thead><tr><th>Date</th><th>Stock</th><th>Shares</th><th>Buy</th><th>Sell</th><th>Net</th></tr></thead><tbody>
    ${t.trades.map(x=>`<tr><td>${esc(x.date)}</td><td>${esc(x.k)}</td><td>${x.qty}</td><td>${x.price??x.entry}</td><td>${x.sale??x.exit}</td><td>${pnl(x.pnl)}</td></tr>`).join('')}</tbody></table></div></details>
  </section>`
}
const social=reddit.results.flatMap(x=>[['Reddit · mention spike',x.relative],['Reddit · total mentions',x.raw]].map(([name,s])=>[name+' · '+(x.slot?'11:30':'09:30'),s]))
for(const s of twits.results)social.push(['StockTwits · most '+s.rule,s])
const html=`<!doctype html><html lang="en"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Research | DayWatch</title><style>
*{box-sizing:border-box}body{margin:0;background:#f2f6fc;color:#112c4c;font:15px/1.5 system-ui;font-variant-numeric:tabular-nums}header{background:#0a274b;border-bottom:3px solid #e3b449;padding:15px 5%;display:flex;justify-content:space-between;color:white;font-weight:700}
header a{color:white}a{color:#1459a6}main{max-width:1000px;padding:22px 4% 55px;margin:auto}
h1{font-size:clamp(25px,4vw,38px);line-height:1.2;letter-spacing:-1px}h2{font-size:20px;margin:0}p{color:#46607c;margin:10px 0}
section{background:white;border:1px solid #d7e1ee;margin-top:18px;padding:clamp(14px,3vw,26px);border-radius:13px}
.stats,.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;align-items:center}.stats{padding:13px 0;font-size:13px;color:#506681}.grid{grid-template-columns:55% auto;gap:24px;margin-bottom:18px;font-size:14px}strong{display:block;color:#103967;font-size:21px}
.head,.axis,.row{display:flex;gap:6px;justify-content:space-between;align-items:center;flex-wrap:wrap}.axis{font-size:11px;color:#546b83}.head b{font-size:22px}.loss{color:#b03339}.gain{color:#0b714a}svg{display:block;width:100%}
details,.row{border-top:1px solid #e2e9f3;padding:10px 0}summary{cursor:pointer;color:#1459a6;font-weight:600}.scroll{overflow:auto;max-height:350px}table{border-collapse:collapse;width:100%;white-space:nowrap}td,th{padding:9px;text-align:right;border-bottom:1px solid #e0e8f1;font-size:13px}td:first-child,th:first-child{text-align:left}th{background:#f0f5fc;position:sticky;top:0}
@media(max-width:650px){.stats{grid-template-columns:1fr 1fr}.grid{grid-template-columns:1fr;gap:8px}.axis{font-size:10px}header{font-size:13px}}</style>
<header>DayWatch &nbsp; / &nbsp; Research<a href="/#automation">Return to Automation</a></header><main>
<h1>Strategy research</h1>
${timingReport()}
${universeReport()}
<h2>Previous sample studies</h2>
${forecastReport()}
<h2>Earlier studies · ${passed} of ${tests.length} finalists passed on unseen stocks</h2>
<p>${count} configurations tested across two studies. Each run started with US$10,000 in paper funds. These are independent portfolios. The first two screened the same 360 stocks and the third screened another 260. Results include modeled costs.</p>
${pennyReport()}
${shortReport()}
${tests.map(panel).join('')}
<section><h2>Did social signals help?</h2>
<p>Separate historical experiments using lagged attention and sentiment. Each ran with the same 5% loss limit from the account peak. Times are Eastern.</p>
<div class="scroll"><table><thead><tr><th>Signal</th><th>Trades</th><th>Winners</th><th>Net</th><th>Sessions</th></tr></thead><tbody>${social.map(([n,s])=>`<tr><td>${n}</td><td>${s.trades}</td><td>${s.winPct}%</td><td>${pnl(s.net)}</td><td>${s.days}</td></tr>`).join('')}</tbody></table></div>
<p>Reddit uses seven communities from 2025. A spike means at least five mentions and twice the usual attention after smoothing. The raw count ranks by volume. The annual popularity lists introduce selection bias. StockTwits uses single-stock sentiment labels from August 2018 to March 2019 with a two-day lag. Each portfolio stopped early.</p>
<p>Telegram previews and WhatsApp channel listings lacked a reliable historical series. No private messages were accessed.</p></section>
<section><h2>What the numbers mean</h2>
<p>The first two rules used February–August 2025 for training, September–December for validation and 2026 through December 18 for the final test. Orders entered at 11:30 and exited by 15:30 Eastern. The opening discount rule used 2018–21, 2022–23 and 2024–26 respectively, with exits by the close. Each used disjoint ticker groups. The time periods overlap across studies.</p>
<p>Pass criteria include 100 trades, gains in every tested quarter for hourly data or year for daily data, a gain without the best trade, and profitability with worse fills. Stopping early fails the test. The 90% win-rate goal is a separate check.</p>
<p>Positions up to US$1,000 each, a 2.5% stop per trade and a 5% account drawdown limit checked at day end. Price friction of 0.05% each way rises to 0.15% in the stress run. Commissions and sale fees are estimates. Stops may fill worse in real markets. Historical bars cannot establish available fills, spreads or intraday drawdown. Current listings omit some failed and delisted stocks.</p>
<p>Sources include <a href="https://finance.yahoo.com/">Yahoo Finance</a>, <a href="https://github.com/youyanggu/yolostocks-data">YoloStocks Reddit counts (CC BY 4.0)</a> aggregated by ticker and <a href="https://github.com/Jaxingjili/StockTwits-from-2008-to-2022/blob/main/dataset_access.md">the NYU StockTwits archive</a>.</p>
</section></main></html>`
fs.writeFileSync(new URL('research.html',dir),html)
