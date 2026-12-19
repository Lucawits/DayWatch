// Append-only NDJSON journal (never overwrites), with bounded write backlog. Fail-safe: a write
// error is surfaced to the caller, which halts trading rather than continuing unrecorded.
import { mkdir, open, writeFile, rename } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

export async function createRecorder(path) {
  const filePath = resolve(path)
  await mkdir(dirname(filePath), { recursive: true })
  const handle = await open(filePath, 'wx')
  let error, chain = Promise.resolve(), queued = 0, closed = false
  function append(row) {
    if (closed || error) throw new Error('Recording is unavailable')
    if (++queued > 5000) { error = new Error('Recording backpressure exceeded'); throw error }
    const line = JSON.stringify(row) + '\n'
    chain = chain.then(() => handle.appendFile(line, 'utf8')).catch(e => { error = e }).finally(() => { queued-- })
  }
  async function finish() {
    closed = true
    try { await chain; await handle.sync(); if (error) throw new Error('Recording failed') } finally { await handle.close() }
  }
  return { append, finish, get error() { return error }, path: filePath }
}

// Atomic JSON state write (write temp + rename) so the dashboard never reads a torn file.
export async function writeJsonAtomic(path, value) {
  const p = resolve(path)
  await mkdir(dirname(p), { recursive: true })
  const tmp = p + '.' + process.pid + '.tmp'
  await writeFile(tmp, JSON.stringify(value))
  await rename(tmp, p)
}
