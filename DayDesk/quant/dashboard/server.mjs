// Read-only local monitoring server. It only reads state files written by the paper/backtest runners;
// it has no access to the runtime and no endpoint can change trading state.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export function serveDashboard({ port = 8770, dir }) {
  const html = join(dir, 'dashboard', 'index.html')
  const read = async (f) => { try { return await readFile(join(dir, 'state', f), 'utf8') } catch { return 'null' } }
  const server = createServer(async (req, res) => {
    if (req.headers.host !== `127.0.0.1:${port}` || req.method !== 'GET') return res.writeHead(403).end()
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'" }
    if (req.url === '/') { res.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8' }); return res.end(await readFile(html)) }
    if (req.url === '/state') { res.writeHead(200, { ...headers, 'Content-Type': 'application/json' }); return res.end(await read('latest.json')) }
    if (req.url === '/research') { res.writeHead(200, { ...headers, 'Content-Type': 'application/json' }); return res.end(await read('research.json')) }
    if (req.url === '/events') {
      res.writeHead(200, { ...headers, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' })
      let last = ''
      const tick = async () => { const s = await read('latest.json'); if (s !== last) { last = s; res.write(`data: ${s}\n\n`) } else res.write(': ping\n\n') }
      const t = setInterval(tick, 1000); tick()
      req.on('close', () => clearInterval(t)); return
    }
    res.writeHead(404).end()
  })
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve(server)) })
}
