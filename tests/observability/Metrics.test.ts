import { Metrics } from '../../src/observability/Metrics';

describe('Metrics — 15 §3 minimal', () => {
  it('inc and observe and snapshot p95', () => {
    const m = new Metrics();
    m.inc('events_appended_total');
    m.inc('events_appended_total', 2);
    expect(m.getCounter('events_appended_total')).toBe(3);
    m.observe('event_append_ms', 10);
    m.observe('event_append_ms', 20);
    m.observe('event_append_ms', 30);
    const snap = m.snapshot();
    expect(snap['events_appended_total']).toBe(3);
    expect(snap['event_append_ms_p95']).toBeDefined();
  });
});

describe('Metrics — bug-fix regressions', () => {
  describe('BUG-4: bounded reservoir for histograms', () => {
    it('trims histogram to MAX_SAMPLES (1000) to prevent unbounded memory growth', () => {
      const m = new Metrics();
      // Push 1500 observations
      for (let i = 0; i < 1500; i++) {
        m.observe('event_append_ms', i);
      }
      const hist = m.getHistogram('event_append_ms');
      // Should be capped at 1000 (keeps most recent)
      expect(hist.length).toBe(1000);
      // The kept values should be the last 1000 (500..1499)
      expect(hist[0]).toBe(500);
      expect(hist[hist.length - 1]).toBe(1499);
    });

    it('bounded reservoir keeps p95 correct for large datasets', () => {
      const m = new Metrics();
      // Push 2000 values: 0..1999
      for (let i = 0; i < 2000; i++) {
        m.observe('latency', i);
      }
      const snap = m.snapshot();
      // After trimming, only 1000..1999 remain
      // p95 of [1000..1999] = sorted[floor(1000*0.95)] = sorted[950] = 1950
      expect(snap['latency_count']).toBe(1000);
      expect(snap['latency_p95']).toBe(1950);
    });

    it('does not trim when under MAX_SAMPLES', () => {
      const m = new Metrics();
      for (let i = 0; i < 500; i++) {
        m.observe('small', i);
      }
      expect(m.getHistogram('small').length).toBe(500);
    });

    it('trims correctly at exactly MAX_SAMPLES boundary', () => {
      const m = new Metrics();
      // Push exactly 1000 — should NOT trim
      for (let i = 0; i < 1000; i++) {
        m.observe('boundary', i);
      }
      expect(m.getHistogram('boundary').length).toBe(1000);
      // Push one more — should trim to 1000
      m.observe('boundary', 9999);
      const h = m.getHistogram('boundary');
      expect(h.length).toBe(1000);
      expect(h[0]).toBe(1); // oldest (0) was dropped
      expect(h[h.length - 1]).toBe(9999);
    });
  });

  describe('BUG-4b: getHistogram returns defensive copy', () => {
    it('returned array does not mutate internal state', () => {
      const m = new Metrics();
      m.observe('test_metric', 10);
      m.observe('test_metric', 20);
      m.observe('test_metric', 30);

      const h1 = m.getHistogram('test_metric');
      expect(h1).toEqual([10, 20, 30]);

      // Mutate the returned array
      h1.push(999);
      h1[0] = 9999;

      // Internal state must be unaffected
      const h2 = m.getHistogram('test_metric');
      expect(h2).toEqual([10, 20, 30]);
      expect(h2.length).toBe(3);
    });

    it('returns empty array for non-existent key (not undefined or shared ref)', () => {
      const m = new Metrics();
      const h1 = m.getHistogram('nonexistent');
      const h2 = m.getHistogram('nonexistent');
      expect(h1).toEqual([]);
      expect(h2).toEqual([]);
      // Ensure they are different array instances
      expect(h1).not.toBe(h2);
    });

    it('each call returns a new copy', () => {
      const m = new Metrics();
      m.observe('key', 42);
      const copy1 = m.getHistogram('key');
      const copy2 = m.getHistogram('key');
      expect(copy1).toEqual(copy2);
      expect(copy1).not.toBe(copy2); // different objects
    });
  });
});
