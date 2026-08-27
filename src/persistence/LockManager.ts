import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

export interface LockInfo {
  pid: number;
  host: string;
  started_at: string;
  heartbeat_at: string;
}

/**
 * Single-writer lock per 19 §2.
 * - Atomic acquire via O_EXCL (fs.open 'wx')
 * - Holds SQLite write lock implicitly via file lock (WAL allows concurrent readers)
 * - Heartbeat every 15s, stale if heartbeat >60s or holder pid gone
 * - Never silently stolen — caller must explicitly handle stale via acquire({force}) or user confirm
 * - Second process always allowed read-only (status/logs/export/doctor) — this class does not block reads
 */
export class LockManager {
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private lockPath: string;
  private ownsLock = false;
  private dbHandle: any = null; // SQLite write lock handle per 19 §2

  constructor(private projectRoot: string) {
    this.lockPath = path.join(projectRoot, '.team-a', 'lock');
  }

  /**
   * Try to acquire the lock atomically.
   * @param opts.force — if true and lock is stale, steal it (19 §2: stale never silently stolen without user confirm; caller decides)
   * @returns {acquired, stale, holder} — acquired true if we now hold it
   */
  acquire(opts: { force?: boolean } = {}): { acquired: boolean; stale: boolean; holder?: LockInfo } {
    const now = new Date().toISOString();
    const info: LockInfo = { pid: process.pid, host: os.hostname(), started_at: now, heartbeat_at: now };

    // Ensure .team-a exists
    const dir = path.dirname(this.lockPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    try {
      const fd = fs.openSync(this.lockPath, 'wx');
      fs.writeSync(fd, JSON.stringify(info, null, 2));
      fs.closeSync(fd);
      this.ownsLock = true;
      this.acquireSqliteWriteLock();
      this.startHeartbeat();
      return { acquired: true, stale: false };
    } catch (e: any) {
      if (e.code !== 'EEXIST') throw e;
      // Lock exists — check if stale
      const holder = this.readLock();
      const stale = holder ? this.isStale(holder) : false;
      if (stale && opts.force) {
        // Steal stale lock: report, re-acquire, caller should emit STATE_RECONCILED stale-lock
        try { fs.unlinkSync(this.lockPath); } catch {}
        try {
          const fd2 = fs.openSync(this.lockPath, 'wx');
          fs.writeSync(fd2, JSON.stringify({ ...info, stale_from: holder }, null, 2));
          fs.closeSync(fd2);
          this.ownsLock = true;
          this.acquireSqliteWriteLock();
          this.startHeartbeat();
          return { acquired: true, stale: true, holder: holder || undefined };
        } catch {
          return { acquired: false, stale, holder: holder || undefined };
        }
      }
      return { acquired: false, stale, holder: holder || undefined };
    }
  }

  release(): void {
    this.stopHeartbeat();
    this.releaseSqliteWriteLock();
    if (!this.ownsLock) return;
    try {
      const holder = this.readLock();
      // 19 §2 — TOCTOU fix: re-read BEFORE unlink so a concurrent force-steal
      // (which writes a new pid) is NOT clobbered by our stale delete.
      if (holder && holder.pid === process.pid && holder.host === os.hostname()) {
        fs.unlinkSync(this.lockPath);
      }
    } catch {}
    this.ownsLock = false;
  }

  heartbeat(): void {
    try {
      const holder = this.readLock();
      if (!holder || holder.pid !== process.pid) return;
      holder.heartbeat_at = new Date().toISOString();
      fs.writeFileSync(this.lockPath, JSON.stringify(holder, null, 2));
    } catch {}
  }

  readLock(): LockInfo | null {
    try {
      if (!fs.existsSync(this.lockPath)) return null;
      return JSON.parse(fs.readFileSync(this.lockPath, 'utf8')) as LockInfo;
    } catch {
      return null;
    }
  }

  isStale(holder: LockInfo): boolean {
    // 19 §2: stale if heartbeat >60s or holder pid gone on host
    const hb = holder.heartbeat_at ? new Date(holder.heartbeat_at).getTime() : 0;
    if (hb && Date.now() - hb > 60_000) return true;
    // Check if pid still alive on this host
    if (holder.host === os.hostname()) {
      try {
        process.kill(holder.pid, 0);
        return false; // pid exists
      } catch (e: any) {
        if (e.code === 'ESRCH') return true; // no such process
        // EPERM means process exists but we can't signal it
        return false;
      }
    }
    // Different host — can't check pid, rely on heartbeat only
    return false;
  }

  isHeld(): boolean {
    return fs.existsSync(this.lockPath);
  }

  isHeldByCurrentProcess(): boolean {
    const holder = this.readLock();
    return !!holder && holder.pid === process.pid && holder.host === os.hostname();
  }

  /**
   * Temporarily releases ONLY the SQLite write-lock handle (19 §2), keeping the
   * file lock. Needed before file-level copies of the DB (e.g., backup) so the
   * same-process better-sqlite3 handle does not cause EBUSY on Windows.
   * Call releaseSqliteWriteLockForCopy() before the copy, then re-acquire with
   * reacquireSqliteWriteLock() after.
   */
  releaseSqliteWriteLockForCopy(): void {
    this.releaseSqliteWriteLock();
  }

  reacquireSqliteWriteLock(): void {
    if (this.ownsLock) this.acquireSqliteWriteLock();
  }

  private acquireSqliteWriteLock(): void {
    try {
      const dbPath = path.join(this.projectRoot, '.team-a', 'state', 'team-a.db');
      if (!fs.existsSync(path.dirname(dbPath))) return; // no DB yet (init)
      if (!fs.existsSync(dbPath)) return;
      const Database = require('better-sqlite3');
      this.dbHandle = new Database(dbPath);
      // WAL mode already per Database.ts; BEGIN IMMEDIATE acquires RESERVED lock, blocks other writers but allows readers
      this.dbHandle.exec('BEGIN IMMEDIATE');
    } catch {
      // If we fail to acquire SQLite lock, still hold file lock — file lock is the single-writer gate
      try { if (this.dbHandle) { this.dbHandle.close(); } } catch {}
      this.dbHandle = null;
    }
  }

  private releaseSqliteWriteLock(): void {
    try {
      if (this.dbHandle) {
        try { this.dbHandle.exec('COMMIT'); } catch { try { this.dbHandle.exec('ROLLBACK'); } catch {} }
        this.dbHandle.close();
      }
    } catch {}
    this.dbHandle = null;
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => this.heartbeat(), 15_000);
    if (this.heartbeatTimer.unref) this.heartbeatTimer.unref();
    // Ensure lock released on exit
    const cleanup = () => this.release();
    process.once('exit', cleanup);
    process.once('SIGINT', () => { cleanup(); process.exit(130); });
    process.once('SIGTERM', () => { cleanup(); process.exit(143); });
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }
}
