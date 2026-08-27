import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LockManager } from '../../src/persistence/LockManager';

describe('LockManager — single-writer lock (19 §2)', () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-lock-')); });
  afterEach(() => {
    try { new LockManager(root).release(); } catch {}
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  });

  it('acquires atomically and holds heartbeat', () => {
    const m = new LockManager(root);
    const r = m.acquire();
    expect(r.acquired).toBe(true);
    expect(m.isHeld()).toBe(true);
    expect(m.isHeldByCurrentProcess()).toBe(true);
    const held = m.readLock();
    expect(held?.pid).toBe(process.pid);
    expect(held?.heartbeat_at).toBeDefined();
    m.release();
    expect(m.isHeld()).toBe(false);
  });

  it('second process is refused read-only per 19 §2, not silently stolen', () => {
    const m1 = new LockManager(root);
    expect(m1.acquire().acquired).toBe(true);
    const m2 = new LockManager(root);
    const r2 = m2.acquire();
    expect(r2.acquired).toBe(false);
    expect(r2.stale).toBe(false);
    expect(r2.holder?.pid).toBe(process.pid);
    // Writer refused; reader still allowed (doctor) — lock file still exists
    expect(m2.isHeld()).toBe(true);
    m1.release();
  });

  it('stale (>60s heartbeat) is detected and can be force-stolen per 19 §2', () => {
    const m1 = new LockManager(root);
    m1.acquire();
    // Fake stale by backdating heartbeat
    const lockPath = path.join(root, '.team-a', 'lock');
    const holder = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    holder.heartbeat_at = new Date(Date.now() - 70_000).toISOString();
    fs.writeFileSync(lockPath, JSON.stringify(holder, null, 2));
    const m2 = new LockManager(root);
    const r2 = m2.acquire();
    expect(r2.acquired).toBe(false);
    expect(r2.stale).toBe(true);
    const r3 = m2.acquire({ force: true });
    expect(r3.acquired).toBe(true);
    expect(r3.stale).toBe(true);
    expect(m2.isHeldByCurrentProcess()).toBe(true);
    m2.release();
  });

  it('heartbeat updates heartbeat_at within 15s interval', async () => {
    const m = new LockManager(root);
    m.acquire();
    const before = JSON.parse(fs.readFileSync(path.join(root, '.team-a', 'lock'), 'utf8')).heartbeat_at;
    await new Promise(r => setTimeout(r, 50));
    m.heartbeat();
    const after = JSON.parse(fs.readFileSync(path.join(root, '.team-a', 'lock'), 'utf8')).heartbeat_at;
    expect(new Date(after).getTime()).toBeGreaterThan(new Date(before).getTime());
    m.release();
  });

  it('release is idempotent and only holder can release', () => {
    const m1 = new LockManager(root);
    m1.acquire();
    const m2 = new LockManager(root);
    m2.release(); // not holder — should not delete
    expect(m1.isHeld()).toBe(true);
    m1.release();
    expect(m1.isHeld()).toBe(false);
    m1.release(); // idempotent
    expect(m1.isHeld()).toBe(false);
  });

  // AUDIT-F02: TOCTOU race — release() must not delete lock held by different host/pid
  it('release refuses to delete lock held by different host (AUDIT-F02 TOCTOU)', () => {
    const m1 = new LockManager(root);
    m1.acquire();
    const lockPath = path.join(root, '.team-a', 'lock');
    // Simulate another host took over the lock — LockManager format is {pid, host, ...}
    const holder = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    holder.host = 'remote-host-abc';
    holder.pid = 99999;
    fs.writeFileSync(lockPath, JSON.stringify(holder, null, 2));
    // m1.release() should NOT delete the lock because host changed
    m1.release();
    expect(m1.isHeld()).toBe(true); // lock still present, belongs to remote host
    // Cleanup: restore and release
    holder.host = os.hostname();
    holder.pid = process.pid;
    fs.writeFileSync(lockPath, JSON.stringify(holder, null, 2));
    m1.release();
  });
});
