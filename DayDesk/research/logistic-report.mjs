import fs from 'node:fs'
import {exits} from './logistic-fill.mjs'
const root=new URL('../.automation/all-penny/',import.meta.url)
const get=f=>JSON.parse(fs.readFileSync(new URL(f+'.json',root)))
const sum=(a,fn)=>a.reduce((s,v)=>s+fn(v),0)
const usd=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n)
const pct=n=>(n*100).toFixed(2)+'%'
const amount=n=>`<b class="${n<0?'loss':'gain'}">${usd(n)}</b>`
const group=i=>'ABCD'[i]
const label={original:'Direction',profit:'Profit after fees',magnitude:'Size of gain or loss'}
const entry={wide:'5% cap',tight:'0.5% cap',confirm:'Confirmation'}
const describe=s=>label[s.model]+' · '+entry[s.entry]+' · '+exits[s.index].bars*5+' min'
function link(file,values,text){
  const csv=values.map(r=>r.join(',')).join('\r\n')
  fs.writeFileSync(new URL(file,root),csv)
  return `<a download="${file}" href="data:text/csv;base64,${Buffer.from(csv).toString('base64')}">${text}</a>`
}
export function timingReport(){
  if(!fs.existsSync(new URL('logistic-long.json',root)))return ''
  const audit=get('logistic-audit')
  const tests=[0,1,2,3].map(i=>get('timing-test-'+i))
  const history=get('logistic-long')
  const chosen=tests.map(t=>t.result.find(r=>r.chosenRule))
  const best=tests.map(t=>t.result.find(r=>r.highlight))
  const n=tests[0].result.length
  const winners=tests[0].result.map((_,i)=>tests.filter(t=>t.result[i].stats.net>0).length)
  const repeat=tests[0].result.filter((_,i)=>tests.every(t=>t.result[i].pass)).length
  const {counts:c,all,delayed,winners:positive,losers:negative,grossWinners}=audit
  const ledger=[['Study','Group','Symbol','Date','Entry time UTC','Exit bar or boundary UTC','Quantity','Entry USD','Exit USD','Before costs USD','Fees USD','Net USD','Exit reason']]
  const csv=[['Group','Config','Logistic target','Entry','Maximum minutes','Exit rule','Liquidity guard','Top scores only','Validation qualified','Validation choice','Trades','Wins','Gross USD','Fees USD','Net USD','Worst decline pct','Without best trade USD','First ten days USD','Second ten days USD','Status']]
  function append(trades,s,i,net){
    if(Math.abs(sum(trades,t=>t.pnl)-net)>.001)throw Error('Unexpected trade total')
    for(const t of trades)ledger.push([s,group(i),t.k,t.date,new Date(t.at).toISOString(),new Date(t.end).toISOString(),t.qty,t.buy,t.sell,t.gross,t.fee,t.pnl,t.why])
  }
  tests.forEach(({result,details},i)=>{
    for(const [j,{spec:s,stats:r,qualified,chosenRule}] of result.entries()){
      csv.push([group(i),j+1,s.model,s.entry,exits[s.index].bars*5,exits[s.index].kind,s.guard,s.selective,qualified,chosenRule,r.n,r.winners,r.gross,r.fees,r.net,(r.dd*100).toFixed(3),r.withoutBest,r.first,r.second,r.halt||'Complete'])
    }
    for(const d of details){
      const key=d.chosenRule?'chosenRule':d.base?'base':'highlight'
      append(d.trades,key,i,result.find(t=>t[key]).stats.net)
    }
    const h=history.results[i]
    append(h.trades,'hourly',i,h.stats.net)
  })
  function table(data){
    return `<div class="scroll"><table><thead><tr><th>Group</th><th>Wins / trades</th><th>Net</th><th>Random net</th><th>Higher costs</th><th>Without best</th><th>Outcome</th></tr></thead><tbody>
    ${data.map(({stats:s,stress},i)=>`<tr><td>${group(i)}</td><td>${s.winners} / ${s.n}</td><td>${amount(s.net)}</td><td>${usd(s.randomNet)}</td><td>${amount(stress.net)}</td><td>${usd(s.withoutBest)}</td><td>${s.halt||'Complete'}</td></tr>`).join('')}</tbody></table></div>`
  }
  return `<section id="logistic">
  <div class="head"><h2>Logistic regression · entry and exit tests</h2><b class="loss">${repeat} of ${n} passed</b></div>
  <p>Each US$10,000 paper account held only one penny stock at a time. Every ticker was excluded from its model’s fitting and validation. These follow-up studies reuse historical data from earlier experiments.</p>
  <h3>Why a correct prediction can lose money</h3>
  <p>The original model ranked stocks by the chance of a price increase. It gave a one-cent rise the same credit as a large rally. The 52.7% hit rate included picks that the account never traded.</p>
  <div class="stats"><div>Filled trades<strong>${all.n}</strong></div><div>Net winners<strong>${positive.n}</strong></div><div>Average win<strong>${usd(positive.pnl/positive.n)}</strong></div><div>Average loss<strong>${usd(negative.pnl/negative.n)}</strong></div></div>
  <p>Of ${c.missed.count} orders left unfilled, ${c.missed.measured} had observed outcomes averaging ${pct(c.missed.mean)}. The ${c.filled.measured} fills with on-time exits averaged ${pct(c.filled.mean)} before costs. The ${delayed.n} delayed exits lost ${usd(-delayed.pnl)} after costs. The missed-order comparison is descriptive. Chasing those moves would change the price paid.</p>
  <p>Across four accounts, trades lost ${usd(-all.gross)} before costs. Worse fills and rounding cost ${usd(all.gross-all.pnl-all.fees)}, plus ${usd(all.fees)} in fees. ${grossWinners.n-positive.n} of ${grossWinners.n} gross winners failed to make money after costs. The mean account result was ${amount(all.pnl/4)}.</p>
  <h3>Rules picked before the timing replay</h3>
  <p>Thirty sessions for fitting, ten to choose a rule and twenty for evaluation from November 20 to December 18, 2026. Each group used the best qualifying validation rule from the other three groups. The average change was ${amount(sum(chosen,t=>Math.round(100*t.stats.net))/400)}.</p>
  ${table(chosen)}
  <p>${chosen.map((r,i)=>group(i)+' · '+describe(r.spec)).join('<br>')}</p>
  <h3>Promising in hindsight</h3>
  <p>${winners.filter(w=>w===3).length} configurations finished ahead in three groups and ${winners.filter(w=>w===4).length} in all four. The strongest three-group example is shown below. It was identified after reviewing results and was not selected in advance.</p>
  <p>Estimate the chance of a profit after fees. Require a signal price of at least $1 and below $5, at least $250,000 traded in the last half-hour and a price range no wider than 10%. Keep high scores, allow a buy up to 5% above the signal price while staying below $5, then sell after an hour.</p>
  ${table(best)}
  <h3>Earlier dates · hourly adaptation</h3>
  <p>${history.files.toLocaleString('en-US')} listings screened, ${history.eligible} eligible. The model learned from January–September 2025 and used October–December 2025 to set its cutoff. Testing ran from January 2 through September 24, 2026 or until the account hit its loss limit. This model used hourly features, a full hour of delay and an hourly liquidity screen. It tests the same idea on a different timescale.</p>
  ${table(history.results)}
  <details><summary>Execution, selection and limitations</summary>
  <p>The experiment uses logistic regression for direction, profit after costs, or profit weighted by the magnitude of returns capped at 10% for training only. Rank candidates within a time slot. Test a 0.5% or 5% buy cap, or wait for a confirming five-minute bar before ordering. Skip orders above their limit. Try holding 10, 30 or 60 minutes, a 1.25% stop with a 2.5% target, or a trailing 2% stop. A stop has priority inside an ambiguous bar. Missing exits defer to the next observed price. A stop cannot guarantee its trigger price.</p>
  <p>Buy up to 10% of current capital and 0.1% of observed volume. A 5% decline from peak realized equity ends a run. Fees and slippage use the market-wide study’s assumptions. Higher costs triple the adverse price allowance. Random net averages a uniform pick at the same decisions using identical order rules. Unfilled buys earn zero.</p>
  <p>Validation needs 12 trades and a profit without the biggest winner. Selection favors net gains without the biggest winner and penalizes drawdown. A test pass also requires at least 15 trades, a profit in each half, better results than random, positive results at higher costs, and no early stop. Picking a rule by comparing all final outcomes can overstate performance.</p></details>
  <p>${link('logistic-configurations.csv',csv,'All configurations (CSV)')} · ${link('logistic-ledgers.csv',ledger,'Featured trades (CSV)')}</p>
  </section>`
}
