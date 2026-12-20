import fs from 'node:fs'
const usd=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n)
const pct=v=>(100*v).toFixed(1)+'%'
const names={breakout:'Buy breakout',bounce:'Buy rebound',fade:'Short reversal'}
function group(rows,patient){
  const trades=rows.flatMap(r=>r.trades)
  const wins=trades.filter(t=>t.pnl>0),losses=trades.filter(t=>t.pnl<0)
  const avg=(a,k)=>a.reduce((s,t)=>s+t[k],0)/a.length
  const win=avg(wins,'pnl'),loss=-avg(losses,'pnl')
  for(const r of rows){
    if(r.trades.some(t=>t.price<.1||t.price>=5)||Math.abs(r.summary.net-r.trades.reduce((s,t)=>s+t.pnl,0))>.001)throw Error('Check penny ledger')
  }
  return `<h3>${patient?'Patient entries · one trade per day at most':'Active entries · one position at a time'}</h3>
    <p>${patient?'Wait for a 0.5% better entry on signals at $2 or higher. Limit exposure to 6% of the account and set a 0.5% stop.':'Enter at the next five-minute opening price with modeled slippage. Limit exposure to 10% of the account and set a 0.8% stop.'}</p>
    <div class="stats"><div>Win rate<strong>${pct(wins.length/trades.length)}</strong></div>
    <div>Break-even rate<strong>${pct(loss/(win+loss))}</strong></div><div>Average win<strong>${usd(win)}</strong></div><div>Average loss<strong>${usd(-loss)}</strong></div></div>
    <p>${trades.length} simulated trades on ${new Set(trades.map(t=>t.k)).size} stocks across 12 runs. The same signals may repeat under different targets. Break-even uses the observed average win and loss.</p>
    <p>Per trade, the price move averaged ${usd(avg(trades,'priceMove'))} before costs. Worse fills cost ${usd(avg(trades,'friction'))} and fees including short charges cost ${usd(avg(trades,'fee'))}. Average result <b>${usd(avg(trades,'pnl'))}</b>. This holds the trades and exit decisions fixed.</p>
    <details><summary>Compare all 12 runs and fixed position sizes</summary><div class="scroll"><table><thead><tr><th>Group / signal</th><th>Target</th><th>Days</th><th>Wins / trades</th><th>Compounded net</th><th>Fixed budget net</th><th>Ending cash</th></tr></thead><tbody>
    ${rows.map(({group,summary:s,fixed})=>`<tr><td>${group} · ${names[s.rule]}</td><td>${pct(s.goal)}</td><td>${s.days}</td><td>${s.wins} / ${s.trades}</td><td>${usd(s.net)}</td><td>${usd(fixed.net)}</td><td>${usd(s.cash)}</td></tr>`).join('')}
    </tbody></table></div></details>`
}
export function pennyReport(){
  const files=['penny','patient'].map(s=>new URL('../.automation/'+s+'/outcome.json',import.meta.url))
  if(!files.every(f=>fs.existsSync(f)))return ''
  const [active,patient]=files.map(f=>JSON.parse(fs.readFileSync(f)))
  const all=[...active,...patient]
  return `<section id="penny"><h2>Penny stocks · small gains and compounding</h2>
  <p>${all.filter(r=>r.summary.net>0).length} of ${all.length} runs finished ahead after costs. Each started with US$10,000 and used a percentage of its updated balance. The targets were 0.2% or 0.5% of the position after estimated costs. These experiments use separate stocks from the earlier studies.</p>
  ${group(patient,true)}${group(active,false)}
  <details><summary>Data, fills and limits</summary><p>Five-minute Yahoo prices, September 25 through December 18, 2026. US$0.10 to below US$5 at entry. The active and patient tests used different ticker groups, so their results do not isolate the effect of trading frequency. These are simulations, and short availability is unverified.</p>
  <p>Up to 20 minutes per trade. A stop takes priority if both thresholds are reached in one bar. A resting entry cannot earn its target in the same bar. Stop new trades at a 1% daily loss or 5% decline from peak realized equity. Price changes, fees and worse fills are rounded separately.</p></details></section>`
}
