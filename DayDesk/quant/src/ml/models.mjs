// Small, dependency-free learners. Each exposes fit(X, y) -> model with predict(x) in [0,1].
// They are CHALLENGERS: research only adopts one when it beats simpler baselines out-of-sample.

export class Standardizer {
  fit(X) {
    const d = X[0].length, n = X.length
    this.mu = new Float64Array(d); this.sd = new Float64Array(d)
    for (const x of X) for (let j = 0; j < d; j++) this.mu[j] += x[j] / n
    for (const x of X) for (let j = 0; j < d; j++) this.sd[j] += (x[j] - this.mu[j]) ** 2 / n
    for (let j = 0; j < d; j++) this.sd[j] = Math.sqrt(this.sd[j]) || 1
    return this
  }
  apply(x) { const z = new Float64Array(x.length); for (let j = 0; j < x.length; j++) z[j] = (x[j] - this.mu[j]) / this.sd[j]; return z }
}
const sigmoid = z => 1 / (1 + Math.exp(-Math.max(-35, Math.min(35, z))))
// Score with a model saved by toJSON().
export function scoreLogistic(m, x) { let z = m.b; for (let j = 0; j < x.length; j++) z += m.w[j] * (x[j] - m.mu[j]) / m.sd[j]; return sigmoid(z) }

// L2-regularised logistic regression, full-batch gradient descent (deterministic).
export function fitLogistic(X, y, { l2 = 1.0, iters = 300, lr = 0.1 } = {}) {
  const s = new Standardizer().fit(X), Z = X.map(x => s.apply(x)), d = Z[0].length, n = Z.length
  const w = new Float64Array(d); let b = 0
  const p0 = y.reduce((a, v) => a + v, 0) / n
  b = Math.log((p0 + 1e-6) / (1 - p0 + 1e-6))
  for (let it = 0; it < iters; it++) {
    const g = new Float64Array(d); let gb = 0
    for (let i = 0; i < n; i++) {
      let z = b; for (let j = 0; j < d; j++) z += w[j] * Z[i][j]
      const e = sigmoid(z) - y[i]
      gb += e; for (let j = 0; j < d; j++) g[j] += e * Z[i][j]
    }
    for (let j = 0; j < d; j++) w[j] -= lr * (g[j] / n + l2 * w[j] / n)
    b -= lr * gb / n
  }
  return { kind: 'logistic', w, b, predict(x) { const z0 = s.apply(x); let z = b; for (let j = 0; j < d; j++) z += w[j] * z0[j]; return sigmoid(z) },
    importance: () => Array.from(w, v => Math.abs(v)),
    // plain numbers, so a frozen model can be saved and scored later without refitting
    toJSON: () => ({ kind: 'logistic', mu: Array.from(s.mu), sd: Array.from(s.sd), w: Array.from(w), b }) }
}

// Gradient-boosted decision trees with histogram splits and logistic loss.
export function fitGBDT(X, y, { trees = 150, depth = 3, lr = 0.05, minLeaf = 30, lambda = 1, bins = 32, subsample = 0.8, seed = 1 } = {}) {
  const n = X.length, d = X[0].length
  // quantile bin edges per feature (from training data only)
  const edges = []
  for (let j = 0; j < d; j++) {
    const v = X.map(x => x[j]).sort((a, b) => a - b), e = []
    for (let k = 1; k < bins; k++) { const q = v[Math.floor(k * (n - 1) / bins)]; if (!e.length || q > e.at(-1)) e.push(q) }
    edges.push(e)
  }
  const binOf = (j, v) => { const e = edges[j]; let lo = 0, hi = e.length; while (lo < hi) { const m = (lo + hi) >> 1; if (v > e[m]) lo = m + 1; else hi = m } return lo }
  const B = X.map(x => Uint8Array.from(x, (v, j) => binOf(j, v)))
  const p0 = Math.min(0.99, Math.max(0.01, y.reduce((a, v) => a + v, 0) / n))
  const base = Math.log(p0 / (1 - p0))
  const F = new Float64Array(n).fill(base)
  const forest = [], gainImp = new Float64Array(d)
  let state = seed >>> 0
  const rand = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296 }
  for (let t = 0; t < trees; t++) {
    const g = new Float64Array(n), h = new Float64Array(n)
    for (let i = 0; i < n; i++) { const p = sigmoid(F[i]); g[i] = p - y[i]; h[i] = Math.max(1e-6, p * (1 - p)) }
    const idx = []; for (let i = 0; i < n; i++) if (rand() < subsample) idx.push(i)
    const tree = grow(idx, 0)
    forest.push(tree)
    for (let i = 0; i < n; i++) F[i] += lr * leafValueBinned(tree, B[i])
    function grow(rows, level) {
      let G = 0, H = 0; for (const i of rows) { G += g[i]; H += h[i] }
      const leaf = { value: -G / (H + lambda) }
      if (level >= depth || rows.length < 2 * minLeaf) return leaf
      let best = null
      for (let j = 0; j < d; j++) {
        const nb = edges[j].length + 1, gs = new Float64Array(nb), hs = new Float64Array(nb), cs = new Uint32Array(nb)
        for (const i of rows) { const b = B[i][j]; gs[b] += g[i]; hs[b] += h[i]; cs[b]++ }
        let gl = 0, hl = 0, cl = 0
        for (let b = 0; b < nb - 1; b++) {
          gl += gs[b]; hl += hs[b]; cl += cs[b]
          const cr = rows.length - cl
          if (cl < minLeaf || cr < minLeaf) continue
          const gr = G - gl, hr = H - hl
          const gain = gl * gl / (hl + lambda) + gr * gr / (hr + lambda) - G * G / (H + lambda)
          if (gain > 1e-9 && (!best || gain > best.gain)) best = { j, b, gain }
        }
      }
      if (!best) return leaf
      gainImp[best.j] += best.gain
      const L = [], R = []
      for (const i of rows) (B[i][best.j] <= best.b ? L : R).push(i)
      return { j: best.j, bin: best.b, threshold: edges[best.j][best.b], left: grow(L, level + 1), right: grow(R, level + 1) }
    }
  }
  function leafValueBinned(node, b) { while (node.left) node = b[node.j] <= node.bin ? node.left : node.right; return node.value }
  function leafValue(node, x) { while (node.left) node = x[node.j] <= node.threshold ? node.left : node.right; return node.value }
  return { kind: 'gbdt', predict(x) { let z = base; for (const tr of forest) z += lr * leafValue(tr, x); return sigmoid(z) }, importance: () => Array.from(gainImp) }
}

// Robust anomaly score: max |x - median| / (1.4826·MAD) across features, from training data.
export function fitAnomaly(X) {
  const d = X[0].length, med = [], mad = []
  for (let j = 0; j < d; j++) {
    const v = X.map(x => x[j]).sort((a, b) => a - b), m = v[v.length >> 1]
    const dev = v.map(x => Math.abs(x - m)).sort((a, b) => a - b)
    med.push(m); mad.push(1.4826 * dev[dev.length >> 1] || 0)
  }
  return { score(x) { let s = 0; for (let j = 0; j < d; j++) if (mad[j] > 0) s = Math.max(s, Math.abs(x[j] - med[j]) / mad[j]); return s } }
}

export function auc(scores, labels) {
  const pairs = scores.map((s, i) => [s, labels[i]]).sort((a, b) => a[0] - b[0])
  let rank = 0, sumPos = 0, pos = 0
  for (let i = 0; i < pairs.length;) {
    let j = i; while (j < pairs.length && pairs[j][0] === pairs[i][0]) j++
    const r = (i + j + 1) / 2
    for (let k = i; k < j; k++) if (pairs[k][1]) { sumPos += r; pos++ }
    rank = j; i = j
  }
  const neg = pairs.length - pos
  return pos && neg ? (sumPos - pos * (pos + 1) / 2) / (pos * neg) : NaN
}
export function brier(p, y) { let s = 0; for (let i = 0; i < p.length; i++) s += (p[i] - y[i]) ** 2; return s / p.length }

// Permutation importance on a held-out set: drop in AUC when one feature is shuffled.
export function permutationImportance(model, X, y, names, seed = 1) {
  let st = seed >>> 0; const rand = () => { st = (st * 1664525 + 1013904223) >>> 0; return st / 4294967296 }
  const baseAuc = auc(X.map(x => model.predict(x)), y)
  return names.map((name, j) => {
    const col = X.map(x => x[j]); for (let i = col.length - 1; i > 0; i--) { const k = Math.floor(rand() * (i + 1)); [col[i], col[k]] = [col[k], col[i]] }
    const Xp = X.map((x, i) => { const z = Array.from(x); z[j] = col[i]; return z })
    return { feature: name, aucDrop: baseAuc - auc(Xp.map(x => model.predict(x)), y) }
  }).sort((a, b) => b.aucDrop - a.aucDrop)
}
