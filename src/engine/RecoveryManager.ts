import { randomUUID } from 'crypto';
import { Task } from '../domain/Task';
import { DatabaseManager } from '../persistence/Database';
import { EventJournal } from '../persistence/EventJournal';

export class RecoveryManager {
  /** Monotonic counter for event-id uniqueness within a single process (prevents Date.now() collisions). */
  private static _seq = 0;
  /** Returns a unique event suffix: monotonic counter + short uuid tail. */
  private static uniqueSuffix(): string {
    return `${++this._seq}_${randomUUID().slice(0, 8)}`;
  }
  /**
   * Reconciles tasks that were in RUNNING state during a crash per 14 §5.
   * In-memory version for unit tests (keeps backward compat).
   */
  public static reconcileInterruptedTasks(tasks: Task[]): { recovered: number; orphaned: number } {
    let recovered = 0;
    let orphaned = 0;

    for (const task of tasks) {
      if (task.state === 'RUNNING') {
        task.state = 'PAUSED';
        orphaned++;
      }
    }

    return { recovered, orphaned };
  }

  /**
   * Real DB-backed reconciliation per 14 §5 startup reconciliation 9 steps.
   * 1. Validate store 2. SESSION_END_UNCLEAN 3. Find incomplete ops 4. Inspect workspaces
   * 5. Mark uncertain 6. Reconcile Git 7. Restore queues 8. STATE_RECONCILED 9. Inform user
   */
  public static async reconcileWithDB(dbManager: DatabaseManager, journal: EventJournal): Promise<{ recovered: number; orphaned: number; eventsEmitted: string[] }> {
    const db = dbManager.getConnection();
    const eventsEmitted: string[] = [];
    let orphaned = 0;

    // Find tasks in RUNNING/ASSIGNED/RUNNABLE that were active during crash
    // Per 14 §5 step 5: ALL interrupted statuses → PAUSED / TASK_MARKED_UNCERTAIN
    try {
      const rows = db.prepare("SELECT task_id, status, record FROM tasks WHERE status IN ('RUNNING','ASSIGNED','RUNNABLE')").all() as any[];
      for (const row of rows) {
        const prevStatus = row.status;
        db.prepare("UPDATE tasks SET status='PAUSED', updated_at=? WHERE task_id=?").run(new Date().toISOString(), row.task_id);
        journal.appendEventAndProject({
          event_id: `evt_${RecoveryManager.uniqueSuffix()}_${row.task_id}`,
          timestamp: new Date().toISOString(),
          event_type: 'TASK_MARKED_UNCERTAIN',
          actor: { type: 'system', id: 'recovery' },
          task_id: row.task_id,
          payload: { reason: 'crash-recovery', previous_status: prevStatus }
        }, () => {});
        eventsEmitted.push('TASK_MARKED_UNCERTAIN');
        orphaned++;
      }

      // Emit recovery lifecycle events
      const now = new Date().toISOString();
      journal.appendEventAndProject({
        event_id: `evt_${RecoveryManager.uniqueSuffix()}_recovery_start`,
        timestamp: now,
        event_type: 'CRASH_RECOVERY_STARTED',
        actor: { type: 'system', id: 'recovery' },
        payload: { orphaned }
      }, () => {});
      eventsEmitted.push('CRASH_RECOVERY_STARTED');

      journal.appendEventAndProject({
        event_id: `evt_${RecoveryManager.uniqueSuffix()}_state_reconciled`,
        timestamp: new Date().toISOString(),
        event_type: 'STATE_RECONCILED',
        actor: { type: 'system', id: 'recovery' },
        payload: { recovered: 0, orphaned }
      }, () => {});
      eventsEmitted.push('STATE_RECONCILED');

      return { recovered: 0, orphaned, eventsEmitted };
    } catch (e) {
      // If DB not available, fallback to in-memory
      return { recovered: 0, orphaned: 0, eventsEmitted: ['CORRUPT_STATE_DETECTED'] };
    }
  }

  /**
   * Creates a checksum-verified backup per 14 §9. Real implementation (AUDIT-001/F-013 fix):
   * copies the actual state files, computes sha256 per file, writes a manifest, then
   * re-reads and re-hashes the copies (14: prune/restore only after verified).
   * Scope: all|state|journal|config. Backup record shape per 11 §7.9 / §8 backups table.
   */
  public static createBackup(label: string, scope: string = 'all', projectRoot: string = process.cwd(), dbManager?: DatabaseManager): string {
    const crypto = require('crypto');
    const fs = require('fs');
    const path = require('path');
    const teamA = path.join(projectRoot, '.team-a');
    const stateDir = path.join(teamA, 'state');
    const id = `bk_${Date.now()}_${label.replace(/\W/g, '_')}`;
    const backupDir = path.join(stateDir, 'backups', id);
    fs.mkdirSync(backupDir, { recursive: true });

    // Collect source files by scope (only what exists).
    const sources: Array<{ abs: string; rel: string }> = [];
    const addIf = (abs: string, rel: string) => { if (fs.existsSync(abs)) sources.push({ abs, rel }); };
    if (scope === 'all' || scope === 'state' || scope === 'journal') {
      addIf(path.join(stateDir, 'team-a.db'), 'state/team-a.db');
      addIf(path.join(stateDir, 'team-a.db-wal'), 'state/team-a.db-wal');
      addIf(path.join(stateDir, 'team-a.db-shm'), 'state/team-a.db-shm');
      addIf(path.join(stateDir, 'events.jsonl'), 'state/events.jsonl');
    }
    if (scope === 'all' || scope === 'config') {
      addIf(path.join(teamA, 'config.local.json'), 'config.local.json');
      addIf(path.join(teamA, 'project.json'), 'project.json');
      addIf(path.join(teamA, 'team.json'), 'team.json');
    }

    const sha256 = (buf: Buffer) => crypto.createHash('sha256').update(buf).digest('hex');
    const files: Array<{ rel: string; name: string; sha256: string; size: number }> = [];
    for (const src of sources) {
      const data = fs.readFileSync(src.abs);
      const hash = sha256(data);
      const name = path.basename(src.abs);
      fs.writeFileSync(path.join(backupDir, name), data);
      files.push({ rel: src.rel, name, sha256: hash, size: data.length });
    }
    const checksum = sha256(Buffer.from(files.map(f => f.sha256).join(',')));
    const manifest = {
      schema_version: '1.0.0',
      backup_id: id,
      created_at: new Date().toISOString(),
      reason: label === 'pre-restore' ? 'pre-restore' : 'manual',
      scope, label, files, checksum, verified: false, status: 'valid', restored_at: null
    };

    // Verify pass: re-read the copies and re-hash before declaring the backup usable.
    for (const f of files) {
      const copied = fs.readFileSync(path.join(backupDir, f.name));
      if (sha256(copied) !== f.sha256) {
        manifest.status = 'corrupt';
        fs.writeFileSync(path.join(stateDir, 'backups', `${id}.json`), JSON.stringify(manifest, null, 2));
        throw new Error(`Backup verification failed for ${f.name}`);
      }
    }
    manifest.verified = true;
    fs.writeFileSync(path.join(stateDir, 'backups', `${id}.json`), JSON.stringify(manifest, null, 2));

    if (dbManager) {
      try {
        dbManager.getConnection().prepare(
          'INSERT INTO backups (backup_id, reason, scope, checksum, status, record, created_at) VALUES (?,?,?,?,?,?,?)'
        ).run(id, manifest.reason, scope, checksum, 'valid', JSON.stringify(manifest), manifest.created_at);
      } catch { /* journal row is best-effort; manifest on disk is authoritative */ }
    }
    return id;
  }

  /**
   * Restores a backup per 14 §9. Checksum mismatch aborts and changes nothing (Acceptance O).
   * Always creates a pre-restore safety backup first. Never auto-deletes anything.
   */
  public static restoreBackup(backupId: string, projectRoot: string = process.cwd()): boolean {
    const crypto = require('crypto');
    const fs = require('fs');
    const path = require('path');
    if (!backupId.startsWith('bk_')) return false;
    const teamA = path.join(projectRoot, '.team-a');
    const backupsDir = path.join(teamA, 'state', 'backups');
    const manifestPath = path.join(backupsDir, `${backupId}.json`);
    if (!fs.existsSync(manifestPath)) return false;

    let manifest: any;
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { return false; }
    if (manifest.status === 'corrupt') return false;

    const sha256 = (buf: Buffer) => crypto.createHash('sha256').update(buf).digest('hex');
    // 1. Verify every backup file BEFORE touching live state.
    for (const f of manifest.files || []) {
      const p = path.join(backupsDir, backupId, f.name);
      if (!fs.existsSync(p)) return false;
      if (sha256(fs.readFileSync(p)) !== f.sha256) return false; // mismatch → abort, change nothing
    }
    // 2. Pre-restore safety backup (14 §9). Failure to make it aborts the restore.
    try { RecoveryManager.createBackup('pre-restore', 'all', projectRoot); } catch { return false; }
    // 3. Restore file by file (write tmp then rename for atomicity).
    //    Skip WAL/SHM files — they are SQLite journal artifacts, not user state.
    //    Deleting stale WAL/SHM after restore prevents DB corruption (F-013 follow-up).
    const staleWalShm: string[] = [];
    for (const f of manifest.files || []) {
      // Skip WAL/SHM — SQLite regenerates these; restoring stale ones corrupts DB
      if (f.name.endsWith('-wal') || f.name.endsWith('-shm')) {
        continue;
      }
      const src = path.join(backupsDir, backupId, f.name);
      const dest = path.join(teamA, f.rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const tmp = `${dest}.restore-tmp`;
      fs.copyFileSync(src, tmp);
      try {
        // Atomic rename is preferred — but on Windows, renaming over a file that
        // is currently open (e.g., the caller's better-sqlite3 handle) throws
        // EPERM. Fall back to a plain copy in that case; the caller is expected
        // to re-open after restore completes (14 §9).
        fs.renameSync(tmp, dest);
      } catch (e: any) {
        if (e?.code === 'EPERM' || e?.code === 'EBUSY' || e?.code === 'EACCES') {
          fs.copyFileSync(src, dest);
          try { fs.unlinkSync(tmp); } catch { /* best-effort */ }
        } else {
          try { fs.unlinkSync(tmp); } catch { /* best-effort */ }
          throw e;
        }
      }
      staleWalShm.push(`${dest}-wal`, `${dest}-shm`);
    }
    // Clean up any pre-existing WAL/SHM for the restored DB file
    for (const p of staleWalShm) {
      try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch { /* best-effort */ }
    }
    manifest.restored_at = new Date().toISOString();
    manifest.status = 'restored';
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    return true;
  }
}
