// Confidence gate: decides which candidates are worth trading, and lets the system stay flat.
// Modes:
//   all        – trade every candidate (benchmark for the gate itself)
//   heuristic  – strategy's transparent rule score ≥ threshold
//   model      – out-of-sample-trained probability of a profitable net outcome ≥ threshold
// Plus an optional regime table {strategy: [allowed regimes]} learned on TRAINING days only, and an
// anomaly screen rejecting candidates whose features are far outside the training distribution.
export class Gate {
  constructor({ mode = 'all', threshold = 0.5, model = null, regimeTable = null, anomaly = null, anomalyMax = 8 } = {}) {
    if (!['all', 'heuristic', 'model'].includes(mode)) throw new Error('Unknown gate mode')
    if (mode === 'model' && !model) throw new Error('Model gate requires a trained model')
    Object.assign(this, { mode, threshold, model, regimeTable, anomaly, anomalyMax })
  }
  decide(c, x) {
    if (this.regimeTable && !(this.regimeTable[c.strategy] || []).includes(c.regime)) return { accept: false, confidence: 0, reason: `strategy disabled in ${c.regime} regime` }
    if (this.anomaly) {
      const a = this.anomaly.score(x)
      if (a > this.anomalyMax) return { accept: false, confidence: 0, reason: `feature anomaly score ${a.toFixed(1)}` }
    }
    if (this.mode === 'all') return { accept: true, confidence: c.score, reason: 'ungated' }
    const conf = this.mode === 'heuristic' ? c.score : this.model.predict(x)
    return conf >= this.threshold
      ? { accept: true, confidence: conf, reason: `confidence ${conf.toFixed(2)} ≥ ${this.threshold}` }
      : { accept: false, confidence: conf, reason: `confidence ${conf.toFixed(2)} < ${this.threshold}` }
  }
}

// Date-scheduled gate for walk-forward portfolio runs: each test window uses the gate trained on
// strictly earlier days. Days without an entry are traded with `fallback` (default: stay flat).
export class ScheduledGate {
  constructor(byDay, fallback = { decide: () => ({ accept: false, confidence: 0, reason: 'no trained gate for this day' }) }) { this.byDay = byDay; this.fallback = fallback }
  decide(c, x) { return (this.byDay.get(c.day) || this.fallback).decide(c, x) }
}
