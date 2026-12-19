// Yahoo Finance one-minute bars -> DayWatch v2 session recordings (fidelity: bars).
// Yahoo keeps ~30 days of 1-minute history, served in ≤ 7-day windows. Unofficial, may be delayed,
// incomplete or revised, and subject to Yahoo's terms: use for personal research only, and treat
// results as LOW-FIDELITY (bars only, no quotes; consolidated volume; survivorship-biased universe).
import { mkdir, writeFile, access } from 'node:fs/promises'
import { join } from 'node:path'
import { sessionFor } from '../calendar.mjs'

// Universe of the committed real-data sample (docs/research/yahoo-real-sample.md). Chosen as today's
// large caps, so it is survivorship-biased by construction.
export const YAHOO_SAMPLE_SECTORS = { AAPL: 'XLK', MSFT: 'XLK', NVDA: 'XLK', AMD: 'XLK', AVGO: 'XLK', GOOGL: 'XLC', META: 'XLC',
  AMZN: 'XLY', TSLA: 'XLY', HD: 'XLY', JPM: 'XLF', BAC: 'XLF', GS: 'XLF', XOM: 'XLE', CVX: 'XLE', WMT: 'XLP', KO: 'XLP', PG: 'XLP',
  UNH: 'XLV', LLY: 'XLV', JNJ: 'XLV', CAT: 'XLI', BA: 'XLI' }

export async function fetchYahooMinuteBars(symbol, { days = 29, fetchImpl = fetch, now = Date.now() } = {}) {
  const out = new Map()
  for (let end = Math.floor(now / 1000), start; end > now / 1000 - days * 86400; end = start) {
    start = Math.max(Math.floor(now / 1000 - days * 86400), end - 7 * 86400 + 60)
    const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`)
    for (const [k, v] of Object.entries({ interval: '1m', period1: start, period2: end, includePrePost: 'false' })) url.searchParams.set(k, v)
    const r = await fetchImpl(url, { headers: { 'User-Agent': 'Mozilla/5.0 (research client)' }, signal: AbortSignal.timeout(20000), redirect: 'error' })
    if (!r.ok) throw new Error(`Yahoo ${symbol} request failed (${r.status})`)
    const a = (await r.json()).chart?.result?.[0]
    if (!a || a.meta?.symbol !== symbol || a.meta?.currency !== 'USD') throw new Error(`Unexpected Yahoo response for ${symbol}`)
    const q = a.indicators?.quote?.[0] || {}
    for (let i = 0; i < (a.timestamp || []).length; i++) {
      const ts = a.timestamp[i] * 1000, bar = { type: 'bar', symbol, ts, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] ?? 0 }
      if (![bar.open, bar.high, bar.low, bar.close].every(x => Number.isFinite(x) && x > 0) || ts % 60_000) continue
      for (const k of ['open', 'high', 'low', 'close']) bar[k] = +bar[k].toFixed(4)
      bar.high = Math.max(bar.high, bar.open, bar.close); bar.low = Math.min(bar.low, bar.open, bar.close)
      out.set(ts, bar)
    }
    await new Promise(r => setTimeout(r, 300))
  }
  return [...out.values()].sort((x, y) => x.ts - y.ts)
}

// Writes one recording per complete regular session (early-close days are skipped as incomplete).
// A bar is "received" 2 s after its minute closes, so nothing is known before it could have been.
export async function writeYahooRecordings({ symbols, sectors = {}, dir, fetchImpl, now = Date.now(), log = () => {} }) {
  await mkdir(dir, { recursive: true })
  const bySymbol = {}
  for (const s of symbols) { log(`Yahoo 1m: ${s}`); bySymbol[s] = await fetchYahooMinuteBars(s, { fetchImpl, now }) }
  const dates = new Set()
  for (const bars of Object.values(bySymbol)) for (const b of bars) dates.add(new Date(b.ts - 5 * 3600_000).toISOString().slice(0, 10))
  const written = []
  for (const date of [...dates].sort()) {
    const session = sessionFor(date); if (!session || session.close > now) continue
    const file = join(dir, `yahoo-${date}.ndjson`)
    try { await access(file); continue } catch {}
    const events = []
    for (const s of symbols) for (const b of bySymbol[s]) if (b.ts >= session.open && b.ts < session.close) events.push({ kind: 'event', event: b, receivedAt: b.ts + 62_000 })
    if (events.length < symbols.length * 300) { log(`skip ${date}: incomplete`); continue }
    events.sort((a, b) => a.receivedAt - b.receivedAt || a.event.symbol.localeCompare(b.event.symbol))
    const header = { kind: 'session', version: 2, date, session: { open: session.open, close: session.close }, symbols, sectors, feed: 'yahoo-1m', fidelity: 'bars' }
    await writeFile(file, [header, ...events].map(r => JSON.stringify(r)).join('\n') + '\n', { flag: 'wx' })
    written.push(date)
  }
  return written
}
