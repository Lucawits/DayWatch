// NYSE regular-session calendar used for offline backtests.
// ASSUMPTION: the tables below were transcribed from NYSE published holiday/early-close
// schedules for 2024–2027 and must be re-verified against https://www.nyse.com/trade/hours-calendars
// before use. Dates outside the table throw: never silently guess a session. Live mode uses the
// broker calendar endpoint instead (feed.mjs).
import { easternTime } from '../feed.mjs'

const HOLIDAYS = new Set([
  // 2024
  '2024-01-01', '2024-01-15', '2024-02-19', '2024-03-29', '2024-05-27', '2024-06-19', '2024-07-04', '2024-09-02', '2024-11-28', '2024-12-25',
  // 2025 (2025-01-09: national day of mourning for President Carter)
  '2025-01-01', '2025-01-09', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26', '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  // 2026
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  // 2027 (NYSE published schedule)
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24'
])
// 13:00 ET early closes
const EARLY = new Set(['2024-07-03', '2024-11-29', '2024-12-24', '2025-07-03', '2025-11-28', '2025-12-24', '2026-11-27', '2026-12-24', '2027-11-26'])
const FIRST = '2024-01-01', LAST = '2027-12-31'

export function isCovered(date) { return date >= FIRST && date <= LAST }

export function sessionFor(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid date')
  if (!isCovered(date)) throw new Error(`No verified exchange calendar for ${date}; supply sessions explicitly`)
  const dow = new Date(date + 'T12:00:00Z').getUTCDay()
  if (dow === 0 || dow === 6 || HOLIDAYS.has(date)) return null
  return { date, open: easternTime(date, '09:30'), close: easternTime(date, EARLY.has(date) ? '13:00' : '16:00'), early: EARLY.has(date) }
}

export function tradingDays(from, to) {
  const out = []
  for (let t = Date.parse(from + 'T12:00:00Z'); t <= Date.parse(to + 'T12:00:00Z'); t += 86_400_000) {
    const d = new Date(t).toISOString().slice(0, 10)
    const s = sessionFor(d)
    if (s) out.push(s)
  }
  return out
}
