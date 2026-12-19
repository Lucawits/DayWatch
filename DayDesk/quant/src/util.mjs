// Small numeric helpers shared by the simulator and research code. No dependencies.

export const MINUTE = 60_000
export const money = n => Math.round((n + Number.EPSILON) * 100) / 100
export const priceUp = n => Math.ceil(n * 10_000 - 1e-7) / 10_000
export const priceDown = n => Math.floor(n * 10_000 + 1e-7) / 10_000
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))

export function mean(a) { if (!a.length) return NaN; let s = 0; for (const x of a) s += x; return s / a.length }
export function variance(a) {
  if (a.length < 2) return NaN
  const m = mean(a); let s = 0
  for (const x of a) s += (x - m) ** 2
  return s / (a.length - 1)
}
export const std = a => Math.sqrt(variance(a))
export function quantile(sorted, q) {
  if (!sorted.length) return NaN
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}
export function median(a) { return quantile([...a].sort((x, y) => x - y), 0.5) }
export function skewness(a) {
  const m = mean(a), s = std(a); if (!(s > 0)) return 0
  let t = 0; for (const x of a) t += ((x - m) / s) ** 3
  return t / a.length
}
export function kurtosis(a) { // non-excess (normal = 3)
  const m = mean(a), s = std(a); if (!(s > 0)) return 3
  let t = 0; for (const x of a) t += ((x - m) / s) ** 4
  return t / a.length
}
export function correlation(a, b) {
  const n = Math.min(a.length, b.length); if (n < 3) return NaN
  let sa = 0, sb = 0; for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i] }
  const ma = sa / n, mb = sb / n
  let c = 0, va = 0, vb = 0
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; c += x * y; va += x * x; vb += y * y }
  return va > 0 && vb > 0 ? c / Math.sqrt(va * vb) : NaN
}

// Deterministic PRNG (mulberry32) so every experiment is reproducible from its seed.
export function rng(seed = 1) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  let spare = null
  next.normal = () => {
    if (spare !== null) { const s = spare; spare = null; return s }
    let u = 0, v = 0
    while (u === 0) u = next()
    v = next()
    const r = Math.sqrt(-2 * Math.log(u))
    spare = r * Math.sin(2 * Math.PI * v)
    return r * Math.cos(2 * Math.PI * v)
  }
  next.int = n => Math.floor(next() * n)
  return next
}

// Standard normal CDF and inverse (Acklam), used by PSR/DSR.
export function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x))
  const d = 0.3989422804014327 * Math.exp(-x * x / 2)
  const p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return x >= 0 ? 1 - p : p
}
export function normInv(p) {
  if (!(p > 0 && p < 1)) throw new RangeError('p must be in (0,1)')
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.3577518672690, -30.66479806614716, 2.506628277459239]
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572]
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416]
  const pl = 0.02425
  if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1) }
  if (p > 1 - pl) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1) }
  const q = p - 0.5, r = q * q
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
}

// Fixed-capacity numeric ring buffer: O(1) push, no allocation on the hot path.
export class Ring {
  constructor(capacity) { this.buf = new Float64Array(capacity); this.cap = capacity; this.n = 0; this.head = 0 }
  push(x) { this.buf[this.head] = x; this.head = (this.head + 1) % this.cap; if (this.n < this.cap) this.n++ }
  get length() { return this.n }
  // i = 0 is the oldest retained value
  at(i) { return this.buf[(this.head - this.n + i + this.cap * 2) % this.cap] }
  last(k = 0) { return this.at(this.n - 1 - k) }
  toArray() { const out = new Array(this.n); for (let i = 0; i < this.n; i++) out[i] = this.at(i); return out }
  sum() { let s = 0; for (let i = 0; i < this.n; i++) s += this.buf[i]; return s }
  min() { let m = Infinity; for (let i = 0; i < this.n; i++) m = Math.min(m, this.at(i)); return m }
  max() { let m = -Infinity; for (let i = 0; i < this.n; i++) m = Math.max(m, this.at(i)); return m }
}

export function percentiles(values, ps = [0.5, 0.95, 0.99]) {
  const s = Float64Array.from(values).sort()
  const out = {}
  for (const p of ps) out['p' + Math.round(p * 100)] = s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * p) - 1)] : null
  return out
}
