// Markdown rendering of research and daily reports. Every number comes from the JSON report.
const f = (x, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? 'n/a' : x.toFixed(d))
const pct = (x, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? 'n/a' : (x * 100).toFixed(d) + '%')

export function researchMarkdown(r) {
  const L = []
  L.push(`# DayWatch Quant research report`, '', `Generated ${r.generatedAt}. **Paper research only — no real orders.**`, '')
  L.push(`**Data:** ${r.dataset.source}${r.dataset.edge ? ` (planted effect: ${JSON.stringify(r.dataset.edge)})` : ''} · fidelity ${r.dataset.fidelity} · survivorship controlled: ${r.dataset.survivorshipControlled}`)
  if (r.dataset.warning) L.push('', `> ⚠️ ${r.dataset.warning}`)
  L.push('', `**Split:** development ${r.split.dev[0]} → ${r.split.dev[1]} (${r.split.dev[2]} days, ${r.split.warmupDays} warm-up days excluded) · lockbox ${r.split.lockbox.dates[0]} → ${r.split.lockbox.dates[1]} (${r.split.lockbox.count} days, sha256 ${r.split.lockbox.sha256.slice(0, 12)}…)`)
  L.push(`**Walk-forward:** ${r.walkForward.folds} expanding folds, initial train ${r.walkForward.trainDaysInitial} days, test ${r.walkForward.testDays} days, ${r.walkForward.oosDays} out-of-sample days. Trials counted for deflation: ${r.trials}.`)
  L.push('', `## Verdict`, '', `**${r.recommendation}**`, '')
  L.push('| Strategy | OOS trades | Net bps/trade | 95% CI | Win | PF | DSR | Sensitivity + | Verdict |', '|---|---:|---:|---|---:|---:|---:|---:|---|')
  for (const [id, s] of Object.entries(r.strategies)) {
    const sp = s.sensitivity.filter(x => x.trades >= 20)
    L.push(`| ${s.name} (\`${id}\`) | ${s.oos.trades} | ${f(s.oos.meanNetBps)} | [${f(s.oos.ci95NetBps[0])}, ${f(s.oos.ci95NetBps[1])}] | ${pct(s.oos.winRate)} | ${f(s.oos.profitFactor)} | ${f(s.dsr, 3)} | ${sp.length ? sp.filter(x => x.meanNetBps > 0).length + '/' + sp.length : 'n/a'} | **${s.verdict.status}** |`)
  }
  L.push('', 'Reasons:', '')
  for (const [id, s] of Object.entries(r.strategies)) if (s.verdict.reasons.length) L.push(`- \`${id}\`: ${s.verdict.reasons.join('; ')}`)
  L.push('', '## Performance by regime (out-of-sample, net bps/trade)', '', '| Strategy | trend-up | trend-down | range | volatile |', '|---|---:|---:|---:|---:|')
  for (const [id, s] of Object.entries(r.strategies)) L.push(`| \`${id}\` | ${['trend-up', 'trend-down', 'range', 'volatile'].map(k => s.regimes[k] ? `${f(s.regimes[k].meanNetBps, 1)} (${s.regimes[k].trades})` : '–').join(' | ')} |`)
  L.push('', '## Confidence gates and models (pooled real strategies, out-of-sample)', '', 'A gate is only useful if it raises net expectancy per trade; trading less is not an improvement by itself.', '',
    '| Gate | Trades | Net bps/trade | 95% CI | Δ daily P&L vs ungated (95% CI) | AUC | Brier |', '|---|---:|---:|---|---|---:|---:|')
  for (const [n, g] of Object.entries(r.gates)) L.push(`| ${n} | ${g.trades ?? 'n/a'} | ${f(g.meanNetBps)} | [${f(g.ci95NetBps?.[0])}, ${f(g.ci95NetBps?.[1])}] | ${f(g.deltaDailyPnlVsUngated?.mean, 0)} [${f(g.deltaDailyPnlVsUngated?.ci95?.[0], 0)}, ${f(g.deltaDailyPnlVsUngated?.ci95?.[1], 0)}] | ${f(g.oosAuc, 3)} | ${f(g.oosBrier, 3)} |`)
  L.push('', 'AUC measures ranking of win/loss, not profitability: stop/target geometry alone predicts win probability. Only net expectancy decides.')
  if (r.featureImportance) {
    L.push('', '## Feature importance (GBDT, last fold)', '', '| Feature | Gain | | Feature | Permutation ΔAUC (OOS) |', '|---|---:|---|---|---:|')
    for (let i = 0; i < 10; i++) { const a = r.featureImportance.gbdtGain[i], b = r.featureImportance.permutationLastFold[i]; if (a || b) L.push(`| ${a?.feature ?? ''} | ${f(a?.gain, 1)} | | ${b?.feature ?? ''} | ${f(b?.aucDrop, 4)} |`) }
  }
  L.push('', '## Walk-forward portfolio simulation (capital, risk limits, overlapping positions)', '')
  for (const [n, p] of Object.entries(r.portfolio)) {
    L.push(`**${n}${p.gate ? ` (gate: ${p.gate})` : ''}:** ${p.trades} trades over ${p.days} days · net P&L $${f(p.netPnl)} · expectancy $${f(p.expectancyPerTrade)}/trade · win ${pct(p.winRate)} · PF ${f(p.profitFactor)} · Sharpe ${f(p.sharpe)} · max DD ${pct(p.maxDrawdown)} · Monte Carlo P(loss) ${pct(p.monteCarlo?.probLoss)} · 95th pct DD ${pct(p.monteCarlo?.maxDrawdownP95)} · unresolved at close ${p.unresolvedAtClose}`, '')
    L.push(`Risk rejections: ${Object.entries(p.riskRejections || {}).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`, '')
  }
  L.push('## Lockbox holdout', '', `Status: **${r.holdout.status}**. ${r.holdout.reason ?? ''}`)
  if (r.holdout.perStrategy) for (const [s, h] of Object.entries(r.holdout.perStrategy)) L.push(`- \`${s}\`: ${h.trades} trades, ${f(h.meanNetBps)} bps/trade, CI [${f(h.ci95NetBps[0])}, ${f(h.ci95NetBps[1])}] → ${h.confirmed ? '**confirmed**' : '**not confirmed**'}`)
  if (r.holdout.portfolio) L.push(`- Portfolio on holdout: ${r.holdout.portfolio.trades} trades, net $${f(r.holdout.portfolio.netPnl)}, Sharpe ${f(r.holdout.portfolio.sharpe)}, max DD ${pct(r.holdout.portfolio.maxDrawdown)}`)
  L.push('', '## Computation', '', `Candidate pass: ${f(r.timing.candidatePassSec, 1)} s for ${r.timing.events.toLocaleString('en-US')} events. Local decision latency per event: p50 ${f(r.timing.latency.p50 * 1000, 2)} µs, p95 ${f(r.timing.latency.p95 * 1000, 2)} µs, p99 ${f(r.timing.latency.p99 * 1000, 2)} µs (computation only; excludes network, broker and exchange latency).`)
  L.push('', '## Pass criteria', '', '```json', JSON.stringify(r.criteria, null, 2), '```')
  return L.join('\n') + '\n'
}

export function dailyMarkdown(d) {
  const L = [`# DayWatch daily paper report — ${d.date}`, '', `Feed ${d.feed} · ${d.mode}. **Simulated only.**`, '']
  for (const b of d.books) {
    L.push(`## ${b.name} (${b.role})`, '', `Strategies: ${b.strategies.join(', ') || 'none (inactive)'} · P&L $${f(b.day.pnl)} · trades ${b.day.trades} · unresolved ${b.day.unresolved.length} · halt ${b.day.haltReason ?? 'none'}`, '')
    if (b.trades.length) {
      L.push('| Time (UTC) | Strategy | Symbol | Side | Qty | Entry | Exit | Net $ | Exit reason | Why |', '|---|---|---|---|---:|---:|---:|---:|---|---|')
      for (const t of b.trades) L.push(`| ${new Date(t.openedAt).toISOString().slice(11, 19)} | ${t.strategy} | ${t.symbol} | ${t.side} | ${t.qty} | ${t.entry} | ${t.exit} | ${f(t.pnl)} | ${t.reason} | ${t.why} |`)
      L.push('')
    }
    L.push(`Candidates ${b.candidates.total}, accepted ${b.candidates.accepted}; rejections: ${Object.entries(b.candidates.reasons).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`, '')
  }
  L.push(`Latency (computation only): ${JSON.stringify(d.latency)}`, '')
  return L.join('\n') + '\n'
}
