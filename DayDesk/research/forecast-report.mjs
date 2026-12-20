import fs from 'node:fs'
const folder=new URL('../.automation/forecast/',import.meta.url)
const get=name=>JSON.parse(fs.readFileSync(new URL(name+'.json',folder)))
const pct=(v,d=1)=>Number.isFinite(v)?(100*v).toFixed(d)+'%':'—'
const pp=v=>(v>0?'+':'')+(100*v).toFixed(1)+' pp'
const usd=v=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(v)
const names={boost:'Boosted trees',logistic:'Logistic regression',periodic:'Same time on prior days',reversal:'Recent losers',momentum:'Recent winners'}
const mode={guarded:'Score + cost filter',confidence:'Score only',all:'All top picks'}
const time=new Intl.DateTimeFormat('en-US',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'America/New_York'})
const price=v=>Number.isFinite(v)?v.toFixed(4):'—'
function comparison(label,s){
  return `<tr><td>${label}</td><td>${s.hits} / ${s.n}</td><td>${pct(s.rate)}</td><td>${pct(s.base)}</td><td>${pp(s.lift)}</td></tr>`
}
export function forecastReport(){
  if(!fs.existsSync(new URL('final.json',folder)))return ''
  const fit=get('model'),v=get('validation'),f=get('final'),s=f.result
  if(f.name!==fit.name||v.name!==f.name)throw Error('Mismatched forecast report')
  const known=f.ranking.filter(t=>t.pick.up!==null)
  if(known.length!==s.n||known.filter(t=>t.pick.up).length!==s.hits)throw Error('Inconsistent predictions')
  const best=known.reduce((a,b)=>a.pick.change>b.pick.change?a:b).pick
  const exBest=(s.n*s.meanReturn-best.change)/(s.n-1)
  const header='<thead><tr><th>Sample</th><th>Risers</th><th>Hit rate</th><th>Random</th><th>Difference</th></tr></thead>'
  const [guarded,conf,all]=f.simulations
  for(const run of f.simulations){
    if(Math.abs(run.trades.reduce((a,t)=>a+t.pnl,0)-run.net)>.001)throw Error('Unreconciled forecast trades')
  }
  return `<section id="prediction">
  <div class="head"><h2>Penny stocks · 30-minute forecast</h2><b class="${f.evidence?'gain':'loss'}">${f.evidence?'Passed':'No reliable edge'}</b></div>
  <p>${f.info.from} to ${f.info.to} · ${f.info.sessions} sessions · US$0.10 to under US$5 at signal time</p>
  <div class="stats"><div>Top pick rose<strong>${pct(s.rate)}</strong></div><div>Random choice<strong>${pct(s.base)}</strong></div><div>Difference<strong>${pp(s.lift)}</strong></div><div>Correct picks<strong>${s.hits} / ${s.n}</strong></div></div>
  <p>Of ${f.info.files} fresh listings, ${f.info.symbols} qualified at least once and ${s.picks} were top picks with measured returns. ${s.skipped} windows were unscored. Missing prices never trigger a replacement pick.</p>
  <div class="scroll"><table>${header}<tbody>
    ${comparison('Model selection',fit.scores[0])}${comparison('Validation',v.result)}${comparison('New stocks · days 1–10',f.split[0])}${comparison('New stocks · days 11–20',f.split[1])}${comparison('Full unseen test',s)}
  </tbody></table></div>
  <p>Random choice is the fraction of eligible stocks rising in each scored window, averaged over those windows. Differences are percentage points (pp). An approximate 95% range for the final difference is ${pp(s.low)} to ${pp(s.high)}, resampling whole days. Twenty days give limited precision.</p>
  <p>The average top pick moved ${pct(s.meanReturn,3)} before costs versus ${pct(s.baseReturn,3)} for a random choice. Removing the largest move (${best.symbol}, ${pct(best.change)}) reduces the average to ${pct(exBest,3)}.</p>
  <h3>Would the forecast have paid?</h3>
  <p>The cost filter skipped ${guarded.blocked} of ${guarded.eligible} higher-scoring signals. The estimated gain of ${pct(f.band.estimate,3)} came from just ${f.band.n} comparable validation picks, with extreme moves capped at ±3%. Staying in cash earned nothing.</p>
  <div class="scroll"><table><thead><tr><th>Paper strategy</th><th>Fills</th><th>Winners</th><th>Before costs</th><th>After costs</th></tr></thead><tbody>
    ${f.simulations.map(r=>`<tr><td>${mode[r.mode]}</td><td>${r.trades.length}</td><td>${r.wins}</td><td>${usd(r.gross)}</td><td>${usd(r.net)}</td></tr>`).join('')}
  </tbody></table></div>
  <p>Each account started with US$10,000. One position at a time for 30 minutes, up to 10% of the updated balance. Scores of 0.50 or more qualified for the selective runs. Scores are rankings, not calibrated probabilities. Overlapping positions, missing entries and orders beyond the 0.5% buy limit are skipped. Costs include estimated commissions, sale fees and adverse fills. No real orders.</p>
  <details><summary>How the model was chosen</summary>
  <p>${fit.train.observations-fit.train.missing} complete examples from ${fit.train.from} to ${fit.train.to} trained the models. The next ten sessions selected a method by its advantage over random picks. Another ten sessions tested it on different stocks before setting the cost filter. The final 20 sessions used a separate, previously untouched group. No ticker identity was an input. Earlier bars of each test stock provided context without refitting the model.</p>
  <div class="scroll"><table>${header}<tbody>${fit.scores.map(r=>comparison(names[r.name],r)).join('')}</tbody></table></div>
  <p>Each decision uses six consecutive five-minute bars with at least $100,000 combined turnover, at least $10,000 in the last bar and at least three candidates. Five minutes separate the last input from the forecast window. Prices come from Yahoo Finance and can reflect later corrections. Current listings can omit firms that failed or delisted.</p>
  <p>The time-of-day and reversal rules draw on <a href="https://onlinelibrary.wiley.com/doi/10.1111/j.1540-6261.2010.01573.x">Heston, Korajczyk and Sadka</a>. The nonlinear model combines momentum, volatility and liquidity following <a href="https://academic.oup.com/rfs/article/33/5/2223/5758276">Gu, Kelly and Xiu</a>. Both are adaptations to a different sample and forecast horizon.</p></details>
  <details><summary>Inspect all ${f.ranking.length} forecasts</summary><p>Times are Eastern. An unchanged price counts as no rise. A dash means the required observed price is missing.</p>
  <div class="scroll"><table><thead><tr><th>Window start</th><th>Top pick</th><th>Score</th><th>Open</th><th>30 min later</th><th>Move</th></tr></thead>
  <tbody>${f.ranking.map(({date,ts,pick,score})=>`<tr><td>${date} ${time.format(ts)}</td><td>${pick.symbol}</td><td>${score.toFixed(3)}</td><td>${price(pick.entry)}</td><td>${price(pick.exit)}</td><td>${pct(pick.change,2)}</td></tr>`).join('')}</tbody></table></div></details></section>`
}
