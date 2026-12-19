#!/usr/bin/env node
// DayWatch Quant v2 command line. PAPER ONLY: there is no order-routing code in this project.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { syntheticDataset, recordingDataset } from './src/data/datasets.mjs'
import { research } from './src/research/pipeline.mjs'
import { researchMarkdown } from './src/research/report.mjs'
import { runBacktest } from './src/backtest.mjs'
import { benchmark } from './src/bench.mjs'
import { bookView, dashboardState } from './src/state.mjs'
import { writeJsonAtomic } from './src/journal.mjs'
import { loadRegistry, saveRegistry, approve, recordResearch } from './src/registry.mjs'
import { summarizeRuntime } from './src/research/pipeline.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const HELP = `DayWatch Quant v2 — PAPER ONLY (no brokerage order endpoints exist)

  node daywatch.mjs research  (--synthetic [--edge orb] [--seed N] [--from D --to D] | --recordings DIR) [--final-holdout] [--no-sensitivity]
                              [--warmup-days 10] [--train-days 60] [--test-days 20]
  node daywatch.mjs fetch-yahoo [--symbols AAPL,MSFT,...] [--dir recordings/yahoo]   (≈30 days of 1-min bars; low fidelity)
  node daywatch.mjs backtest  (--synthetic ... | --recordings DIR) [--strategies a,b] [--from D --to D]
  node daywatch.mjs bench     [--symbols N] [--days N]
  node daywatch.mjs dashboard [--port 8770]
  node daywatch.mjs paper     [--symbols AAPL,MSFT,...]      (live data, simulated fills; needs DAYWATCH_DATA_KEY/SECRET)
  node daywatch.mjs registry
  node daywatch.mjs approve <strategy> --by NAME --note TEXT

Reports go to reports/, dashboard state to state/latest.json, recordings to recordings/.
Create a file named KILL in this folder to halt all paper books immediately.`

function parse(argv) {
  const o = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { o._.push(a); continue }
    const k = a.slice(2), next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) o[k] = true; else { o[k] = next; i++ }
  }
  return o
}

async function dataset(o) {
  if (o.recordings) return recordingDataset(o.recordings)
  if (!o.synthetic) throw new Error('Choose --synthetic or --recordings DIR')
  const edge = o.edge === 'orb' ? { type: 'orb', bpsPerMin: Number(o['edge-bps'] ?? 0.5), minutes: 30 } : o.edge ? (() => { throw new Error('Supported planted edge: orb') })() : null
  return syntheticDataset({ from: o.from ?? '2024-01-02', to: o.to ?? '2024-12-31', seed: Number(o.seed ?? 7), edge })
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)

async function main() {
  const o = parse(process.argv.slice(2)), cmd = o._[0]
  if (!cmd || o.help) return console.log(HELP)
  if (cmd === 'research') {
    const ds = await dataset(o)
    const t0 = Date.now()
    const ledgerPath = join(HERE, 'reports', 'lockbox-ledger.json')
    let lockboxLedger = { entries: [] }
    try { lockboxLedger = JSON.parse(await readFile(ledgerPath, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw e }
    const r = await research({ dataset: ds, finalHoldout: !!o['final-holdout'], lockboxLedger, allowLockboxReuse: !!o['allow-lockbox-reuse'], sensitivity: !o['no-sensitivity'], trainDays: Number(o['train-days'] ?? 60), testDays: Number(o['test-days'] ?? 20), warmupDays: Number(o['warmup-days'] ?? 10),
      log: m => console.error(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`) })
    await mkdir(join(HERE, 'reports'), { recursive: true })
    const base = join(HERE, 'reports', `research-${ds.meta.source}${ds.meta.edge ? '-planted-' + ds.meta.edge.type : ''}-${stamp()}`)
    await writeFile(base + '.json', JSON.stringify(r, null, 2)); await writeFile(base + '.md', researchMarkdown(r))
    await writeJsonAtomic(ledgerPath, lockboxLedger)
    await writeJsonAtomic(join(HERE, 'state', 'research.json'), r)
    const reg = recordResearch(await loadRegistry(join(HERE, 'registry.json')), r); await saveRegistry(join(HERE, 'registry.json'), reg)
    console.log(researchMarkdown(r).split('## Performance by regime')[0])
    console.error(`Report: ${base}.md`)
  } else if (cmd === 'backtest') {
    const ds = await dataset(o)
    const rt = await runBacktest({ dataset: ds, runtime: { strategies: o.strategies ? String(o.strategies).split(',') : undefined, gate: { mode: 'all' } } })
    const state = dashboardState({ mode: 'backtest', source: ds.meta.source, warnings: [ds.meta.warning].filter(Boolean), books: [bookView(rt, { name: 'backtest', role: 'all selected strategies, ungated' })] })
    await writeJsonAtomic(join(HERE, 'state', 'latest.json'), state)
    console.log(JSON.stringify({ warning: ds.meta.warning, ...summarizeRuntime(rt) }, null, 2))
  } else if (cmd === 'bench') {
    console.log(JSON.stringify(benchmark({ symbols: Number(o.symbols ?? 16), days: Number(o.days ?? 3) }), null, 2))
  } else if (cmd === 'dashboard') {
    const { serveDashboard } = await import('./dashboard/server.mjs')
    const port = Number(o.port ?? 8770)
    await serveDashboard({ port, dir: HERE })
    console.error(`DayWatch dashboard (read-only): http://127.0.0.1:${port}/`)
  } else if (cmd === 'paper') {
    const key = process.env.DAYWATCH_DATA_KEY, secret = process.env.DAYWATCH_DATA_SECRET
    if (!key || !secret) throw new Error('Set DAYWATCH_DATA_KEY and DAYWATCH_DATA_SECRET (market-data credentials) in the environment')
    const feed = process.env.DAYWATCH_FEED || 'iex'
    if (!['iex', 'sip'].includes(feed)) throw new Error('DAYWATCH_FEED must be iex or sip')
    const { runPaperSession, EXAMPLE_UNIVERSE } = await import('./src/paper.mjs')
    const symbols = o.symbols ? String(o.symbols).split(',').map(s => s.trim().toUpperCase()) : EXAMPLE_UNIVERSE
    const r = await runPaperSession({ key, secret, feed, symbols, dir: HERE })
    console.log(JSON.stringify(r, null, 2))
    if (r.status === 'FAILED') process.exitCode = 1
  } else if (cmd === 'fetch-yahoo') {
    const { writeYahooRecordings, YAHOO_SAMPLE_SECTORS: SECT } = await import('./src/data/yahoo.mjs')
    const symbols = o.symbols ? String(o.symbols).split(',').map(s => s.trim().toUpperCase()) : Object.keys(SECT)
    const sectors = Object.fromEntries(symbols.filter(s => SECT[s]).map(s => [s, SECT[s]]))
    const all = [...new Set([...symbols, 'SPY', ...Object.values(sectors)])]
    const w = await writeYahooRecordings({ symbols: all, sectors, dir: o.dir ?? join(HERE, 'recordings', 'yahoo'), log: m => console.error(m) })
    console.log(`Wrote ${w.length} session recordings. Node's fetch ignores HTTPS_PROXY unless NODE_USE_ENV_PROXY=1.`)
  } else if (cmd === 'registry') {
    console.log(JSON.stringify(await loadRegistry(join(HERE, 'registry.json')), null, 2))
  } else if (cmd === 'approve') {
    const reg = approve(await loadRegistry(join(HERE, 'registry.json')), o._[1], { by: o.by, note: o.note })
    await saveRegistry(join(HERE, 'registry.json'), reg); console.log(`Approved ${o._[1]} for the paper champion book.`)
  } else throw new Error(`Unknown command ${cmd}\n\n${HELP}`)
}
main().catch(e => { console.error(`DayWatch: ${e.message}`); process.exitCode = 1 })
