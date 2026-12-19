// Live PAPER session runner (v2 runtime). Read-only market data in, simulated fills out.
// Champion book: approved strategies only (none by default -> the system stays flat).
// Challenger books: every experimental/shadow strategy, paper-only shadow testing on the same stream.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Runtime } from './runtime.mjs'
import { ContextBuilder } from './data/context.mjs'
import { STRATEGIES } from './strategies/index.mjs'
import { easternDate, fetchCalendar, streamMarket, fetchHistoricalBars } from '../feed.mjs'
import { tradingDays } from './calendar.mjs'
import { createRecorder, writeJsonAtomic } from './journal.mjs'
import { bookView, dashboardState } from './state.mjs'
import { loadRegistry, saveRegistry, statusOf, recordShadowSession } from './registry.mjs'
import { dailyMarkdown } from './research/report.mjs'
import { writeFile, mkdir } from 'node:fs/promises'

export const EXAMPLE_UNIVERSE = ['AAPL', 'MSFT', 'AMZN', 'GOOGL', 'META', 'NVDA', 'AMD', 'JPM', 'XOM', 'WMT', 'KO', 'UNH']
export const EXAMPLE_SECTORS = { AAPL: 'XLK', MSFT: 'XLK', NVDA: 'XLK', AMD: 'XLK', GOOGL: 'XLC', META: 'XLC', AMZN: 'XLY', JPM: 'XLF', XOM: 'XLE', WMT: 'XLP', KO: 'XLP', UNH: 'XLV' }

export async function runPaperSession({ key, secret, feed = 'iex', symbols = EXAMPLE_UNIVERSE, sectors = EXAMPLE_SECTORS, dir = process.cwd(),
  startingCash = 100_000, risk = {}, log = console.error, nowFn = Date.now }) {
  const date = easternDate(nowFn())
  const session = await fetchCalendar({ key, secret, date })
  if (!session) return { status: 'NO REGULAR SESSION', date }
  if (nowFn() >= session.close) return { status: 'REGULAR SESSION ENDED', date }
  const sectorMap = Object.fromEntries(symbols.filter(s => sectors[s]).map(s => [s, sectors[s]]))
  const all = [...new Set([...symbols, 'SPY', ...Object.values(sectorMap)])]
  if (feed === 'iex' && all.length > 30) throw new Error('IEX mode supports at most 30 symbols including SPY and sector ETFs')
  // point-in-time context from the previous 25 sessions of split-adjusted minute bars
  const ctx = new ContextBuilder('SPY')
  const prior = tradingDays(new Date(session.open - 45 * 86_400_000).toISOString().slice(0, 10), new Date(session.open - 86_400_000).toISOString().slice(0, 10)).slice(-25)
  if (prior.length) {
    log(`Loading ${prior.length} prior sessions of minute bars for context…`)
    const hist = await fetchHistoricalBars({ key, secret, symbols: all, start: new Date(prior[0].open).toISOString(), end: new Date(prior.at(-1).close).toISOString(), feed })
    for (const p of prior) {
      const m = new Map()
      for (const s of all) m.set(s, hist[s].filter(b => b.ts >= p.open && b.ts < p.close).map(b => ({ ...b, minuteIndex: Math.round((b.ts - p.open) / 60_000) })))
      ctx.addSession(p.date, m, !p.early)
    }
  }
  const contexts = ctx.contextFor(all)
  const registryPath = join(dir, 'registry.json')
  const registry = await loadRegistry(registryPath)
  const real = Object.keys(STRATEGIES).filter(id => !STRATEGIES[id].benchmark)
  const approved = real.filter(id => statusOf(registry, id) === 'approved')
  const mk = (strategies, name) => {
    const rt = new Runtime({ symbols, benchmark: 'SPY', sectors: sectorMap, strategies, gate: { mode: 'all' }, risk, startingCash, mode: 'quotes' })
    rt.startDay({ date, ...session }, contexts); rt.label = name; return rt
  }
  const champion = mk(approved, 'champion')
  const challengers = real.filter(id => !approved.includes(id)).map(id => mk([id], `shadow:${id}`))
  const runtimes = [champion, ...challengers]
  const journal = await createRecorder(join(dir, 'recordings', `daywatch-v2-${date}-${nowFn()}.ndjson`))
  journal.append({ kind: 'session', version: 2, date, session, symbols: all, sectors: sectorMap, feed, fidelity: 'quotes+trades+bars' })
  const stop = new AbortController()
  let failure = null
  const statePath = join(dir, 'state', 'latest.json'), killFile = join(dir, 'KILL')
  const view = () => dashboardState({ mode: 'live-paper', source: feed, warnings: approved.length ? [] : ['No approved strategy: champion book is intentionally inactive. Challengers run in shadow mode.'],
    books: runtimes.map(rt => bookView(rt, { name: rt.label, role: rt === champion ? 'champion (approved strategies)' : 'shadow challenger' })) })
  const halt = (reason) => { for (const rt of runtimes) rt.risk.kill(reason); try { journal.append({ kind: 'halt', receivedAt: nowFn(), reason }) } catch {} }
  // First Ctrl+C: stop entries and keep streaming up to 60 s so simulated exits can fill on real
  // quotes. Second Ctrl+C (or the deadline): stop now; anything still open is reported as unresolved.
  let flattenDeadline = null
  const onSignal = () => {
    if (flattenDeadline !== null) return stop.abort()
    halt('operator-stop'); flattenDeadline = nowFn() + 60_000; log('Stopping: no new entries, exiting simulated positions (Ctrl+C again to stop now).')
  }
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal)
  let writing = false
  const heartbeat = setInterval(() => {
    const now = nowFn()
    try {
      if (journal.error) throw new Error('journal failure')
      if (existsSync(killFile)) halt('operator-kill-file')
      for (const rt of runtimes) rt.clock(now)
      journal.append({ kind: 'clock', receivedAt: now })
      if (now >= session.close + 60_000) stop.abort()
      if (flattenDeadline !== null && (now >= flattenDeadline || runtimes.every(rt => rt.book.positions.size === 0))) stop.abort()
      if (!writing) { writing = true; writeJsonAtomic(statePath, view()).catch(() => {}).finally(() => { writing = false }) }
    } catch (e) { failure = e.message; halt('journal-or-clock-failure'); stop.abort() }
  }, 1000)
  try {
    await streamMarket({ key, secret, feed, symbols: all, signal: stop.signal, trades: true, statuses: feed === 'sip',
      onReady: () => log(`Subscribed (${feed}); champion strategies: ${approved.join(', ') || 'none'}; ${challengers.length} shadow challengers.`),
      onEvent: (event, receivedAt) => { journal.append({ kind: 'event', event, receivedAt }); for (const rt of runtimes) rt.process(event, receivedAt) } })
  } catch (e) { failure = failure || 'market-stream-failure'; halt('market-stream-failure') }
  finally { clearInterval(heartbeat); process.removeListener('SIGINT', onSignal); process.removeListener('SIGTERM', onSignal) }
  const days = runtimes.map(rt => rt.endDay())
  for (const [i, rt] of runtimes.entries()) if (rt !== champion) recordShadowSession(registry, rt.strategies[0]?.id, { date, trades: days[i].trades, pnl: days[i].pnl })
  await saveRegistry(registryPath, registry)
  try { await journal.finish() } catch { failure = failure || 'recording-failure' }
  await writeJsonAtomic(statePath, view())
  const daily = { date, feed, mode: 'live paper', latency: champion.latency(), books: runtimes.map((rt, i) => ({ name: rt.label, role: rt === champion ? 'champion' : 'shadow',
    strategies: rt.strategies.map(s => s.id), day: days[i], trades: rt.book.trades,
    candidates: { total: rt.candidates.length, accepted: rt.candidates.filter(c => c.accepted).length, reasons: countReasons(rt.candidates) } })) }
  await mkdir(join(dir, 'reports'), { recursive: true })
  await writeFile(join(dir, 'reports', `daily-${date}.md`), dailyMarkdown(daily))
  return { status: failure ? 'FAILED' : 'COMPLETED', failure, date, champion: days[0], journal: journal.path }
}

export function countReasons(cands) { const m = {}; for (const c of cands) if (!c.accepted) { const k = String(c.decision).replace(/-?\d+(\.\d+)?/g, '#'); m[k] = (m[k] || 0) + 1 } return m }
