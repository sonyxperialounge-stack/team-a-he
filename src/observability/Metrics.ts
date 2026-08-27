/**
 * Minimal metrics per 15 §3 — counters/gauges, no external backend.
 * v1 minimum: events_appended_total, event_append_ms, adapter_calls_total, adapter_call_ms,
 * tokens_prompt/output, tasks_by_status, lock_acquire_total, stale_lock_total, redactions_total, approvals_pending
 * `team-a status --json` would include snapshot; here we expose snapshot() for tests/perf suite.
 *
 * Per-key histogram is bounded to MAX_SAMPLES (default 1000) to prevent unbounded memory growth
 * on long-running processes.  Keeps the most recent samples (reservoir-style).
 */
export class Metrics {
  private static readonly MAX_SAMPLES = 1000;

  private counters = new Map<string, number>();
  private histograms = new Map<string, number[]>();

  inc(name: string, value = 1, labels: Record<string, string> = {}): void {
    const key = this.key(name, labels);
    this.counters.set(key, (this.counters.get(key) || 0) + value);
  }

  observe(name: string, value: number, labels: Record<string, string> = {}): void {
    const key = this.key(name, labels);
    const arr = this.histograms.get(key) || [];
    arr.push(value);
    // Bounded reservoir: if over limit, trim oldest entries to keep last MAX_SAMPLES
    if (arr.length > Metrics.MAX_SAMPLES) {
      arr.splice(0, arr.length - Metrics.MAX_SAMPLES);
    }
    this.histograms.set(key, arr);
  }

  getCounter(name: string, labels: Record<string, string> = {}): number {
    return this.counters.get(this.key(name, labels)) || 0;
  }

  /** Returns a defensive copy of the histogram array (callers must not mutate internal state) */
  getHistogram(name: string, labels: Record<string, string> = {}): number[] {
    const arr = this.histograms.get(this.key(name, labels));
    return arr ? [...arr] : [];
  }

  snapshot(): Record<string, any> {
    const out: Record<string, any> = {};
    for (const [k, v] of this.counters.entries()) out[k] = v;
    for (const [k, arr] of this.histograms.entries()) {
      if (arr.length) {
        const sorted = [...arr].sort((a, b) => a - b);
        out[`${k}_p95`] = sorted[Math.floor(sorted.length * 0.95)];
        out[`${k}_count`] = arr.length;
      }
    }
    return out;
  }

  private key(name: string, labels: Record<string, string>): string {
    const lbl = Object.entries(labels).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}="${v}"`).join(',');
    return lbl ? `${name}{${lbl}}` : name;
  }
}

export const globalMetrics = new Metrics();
