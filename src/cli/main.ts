#!/usr/bin/env node
import * as fs from 'fs';
import * as path from 'path';
import { Environment } from '../bootstrap/Environment';
import { Wizard } from './Wizard';
import { Doctor } from './Doctor';
import { LockManager } from '../persistence/LockManager';
import { DatabaseManager } from '../persistence/Database';
import { EventJournal } from '../persistence/EventJournal';
import { RecoveryManager } from '../engine/RecoveryManager';
import { resolveMentions, selectSpeaker } from '../engine/RoomEngine';
import { ExportManager } from '../export/ExportManager';
import { SecretRedactor } from '../security/SecretRedactor';
import { VERSION, SPEC_REV } from '../index';

function printHelp(): void {
  console.log(`team-a ${VERSION} (spec ${SPEC_REV})
Usage: team-a <command> [options]

Commands (write commands require the single-writer lock per 19 §2; read-only commands never do):
  init [--project-root <path>] [--interactive]   Initialize .team-a structure (idempotent, 11 §1, 13 §3)
  doctor [--project-root <path>]                  20-field health report, JSON to stdout (12 §7)
  status                                           Read-only: lock, project, journal, task counts
  start                                            Acquire lock, run crash reconciliation (14 §5), emit SESSION_STARTED
  stop                                             End session: release lock if holder is gone/stale (19 §2)
  lock [--force-steal]                             Show lock info; force-steal only when stale (19 §2)
  backup [list]                                    Create checksum-verified backup (14 §9) or list manifests
  restore <backupId>                               Restore verified backup (14 §9, checksum-abort)
  task list | task add --title <t> [--priority P0..P3]   Read-only list, or insert task (requires lock)
  teammate list | teammate add --name <n> --adapter <a> --model <m> [--permissions <p>]   Team roster ops
  model list                                       Read-only: teammate model ids
  room [archive <roomId>]                          Read-only room summary, or archive (requires lock)
  chat "<message>"                                 Resolve mentions + select speaker via RoomEngine (04 §5)
  secret list | secret add --ref <r> --value <v>   Secret refs only in output (15 §4)
  export [--archive]                               Redacted export package with manifest (15 §5)
  archive                                          Alias for export --archive
  logs                                             Read-only: list .team-a/logs/
  --version, -v                                    Show version
  --help, -h, help                                 Show this help
`);
}

function parseProjectRoot(args: string[]): string {
  const idx = args.indexOf('--project-root');
  if (idx !== -1 && args[idx + 1]) return path.resolve(args[idx + 1]);
  const eq = args.find(a => a.startsWith('--project-root='));
  if (eq) return path.resolve(eq.split('=')[1]);
  return process.cwd();
}

/** Read-only DB opener — null when the store does not exist yet. Never creates state. */
function openDb(projectRoot: string): DatabaseManager | null {
  const dbPath = path.join(projectRoot, '.team-a', 'state', 'team-a.db');
  if (!fs.existsSync(dbPath)) return null;
  try { return new DatabaseManager(dbPath); } catch { return null; }
}

function readTeam(projectRoot: string): any[] {
  const p = path.join(projectRoot, '.team-a', 'team.json');
  if (!fs.existsSync(p)) return [];
  try {
    const t = JSON.parse(fs.readFileSync(p, 'utf8'));
    return Array.isArray(t?.teammates) ? t.teammates : [];
  } catch { return []; }
}

function readProjectId(projectRoot: string): string {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(projectRoot, '.team-a', 'project.json'), 'utf8'));
    return p?.project?.id || p?.project_id || 'proj_unknown';
  } catch { return 'proj_unknown'; }
}

/** Acquire the single-writer lock or exit(2) with an honest JSON error (19 §2). */
function requireWriteLock(projectRoot: string, command: string): LockManager {
  const lock = new LockManager(projectRoot);
  const acquired = lock.acquire();
  if (!acquired.acquired) {
    const error = acquired.stale
      ? `Stale lock held by pid ${acquired.holder?.pid} on ${acquired.holder?.host} (heartbeat stale). Confirm holder is gone, then retry or remove .team-a/lock per 19 §2.`
      : `Project locked by pid ${acquired.holder?.pid} on ${acquired.holder?.host}. '${command}' requires the single-writer lock per 19 §2 (doctor/status/logs/export are read-only and still allowed).`;
    console.error(JSON.stringify({ ok: false, command, error, holder: acquired.holder }, null, 2));
    process.exit(2);
  }
  return lock;
}

function fail(command: string, message: string, code = 1): never {
  console.error(JSON.stringify({ ok: false, command, error: message }, null, 2));
  process.exit(code);
}

async function main(): Promise<void> {
  const raw = process.argv.slice(2);
  const cmd = raw[0];

  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    printHelp();
    process.exit(0);
  }
  if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
    console.log(`${VERSION} spec:${SPEC_REV}`);
    process.exit(0);
  }

  const projectRoot = parseProjectRoot(raw);

  // ---------------------------------------------------------------- init
  if (cmd === 'init') {
    const lock = requireWriteLock(projectRoot, cmd);
    try {
      Environment.initialize(projectRoot);
      const interactive = raw.includes('--interactive');
      const result = interactive && process.stdin.isTTY
        ? await Wizard.runSetupInteractive(projectRoot)
        : Wizard.runSetup(projectRoot, false);
      console.log(JSON.stringify({ ok: true, command: 'init', projectRoot, wizard: result }, null, 2));
      process.exit(result.completed ? 0 : 1);
    } catch (e: any) {
      console.error(JSON.stringify({ ok: false, command: 'init', error: e?.message || String(e) }));
      process.exit(1);
    } finally { lock.release(); }
  }

  // ---------------------------------------------------------------- doctor
  if (cmd === 'doctor') {
    try {
      const report = Doctor.runChecks(projectRoot);
      console.log(JSON.stringify(report, null, 2));
      process.exit(report.ok ? 0 : 1);
    } catch (e: any) {
      console.error(JSON.stringify({ ok: false, command: 'doctor', error: e?.message || String(e) }));
      process.exit(1);
    }
  }

  // ---------------------------------------------------------------- status
  if (cmd === 'status') {
    try {
      const lock = new LockManager(projectRoot);
      const held = lock.isHeld();
      const holder = lock.readLock();
      const stale = holder ? lock.isStale(holder) : false;
      const db = openDb(projectRoot);
      let events = 0;
      let tasks: any[] = [];
      let rooms: any[] = [];
      if (db) {
        try {
          events = (db.getConnection().prepare('SELECT COUNT(*) AS c FROM events').get() as any)?.c || 0;
          tasks = db.getConnection().prepare('SELECT task_id, status, priority, owner FROM tasks ORDER BY updated_at DESC LIMIT 50').all() as any[];
          rooms = db.getConnection().prepare('SELECT room_id, status FROM rooms ORDER BY created_at DESC LIMIT 20').all() as any[];
        } catch {}
        db.close();
      }
      const team = readTeam(projectRoot);
      console.log(JSON.stringify({
        ok: true, command: 'status', project_id: readProjectId(projectRoot),
        lock: { held, stale, holder }, journal_events: events,
        task_count: tasks.length, tasks, rooms, teammate_count: team.length
      }, null, 2));
      process.exit(0);
    } catch (e: any) {
      fail(cmd, e?.message || String(e));
    }
  }

  // ---------------------------------------------------------------- lock
  if (cmd === 'lock') {
    const lock = new LockManager(projectRoot);
    const held = lock.isHeld();
    const holder = lock.readLock();
    const stale = holder ? lock.isStale(holder) : false;
    if (raw.includes('--force-steal')) {
      if (!stale) fail(cmd, 'Cannot force-steal a live lock per 19 §2 — stale only. Confirm the holder is gone first.');
      const r = lock.acquire({ force: true });
      if (!r.acquired) fail(cmd, 'Force-steal failed (lock re-acquired by another process).', 2);
      console.log(JSON.stringify({ ok: true, command: 'lock', action: 'force-steal', stolen_from: r.holder }, null, 2));
      lock.release();
      process.exit(0);
    }
    console.log(JSON.stringify({ ok: true, command: 'lock', held, stale, holder }, null, 2));
    process.exit(0);
  }

  // ---------------------------------------------------------------- start
  if (cmd === 'start') {
    const lock = requireWriteLock(projectRoot, cmd);
    try {
      // The lock's BEGIN IMMEDIATE handle would block our own DB writes in this
      // same process (SQLite single-writer). Drop it for the reconciliation, keep
      // the file lock (process-level exclusion is enough), re-acquire after.
      lock.releaseSqliteWriteLockForCopy();
      const db = openDb(projectRoot);
      let reconciliation: any = { recovered: 0, orphaned: 0, eventsEmitted: [] };
      if (db) {
        const journal = new EventJournal(db);
        reconciliation = await RecoveryManager.reconcileWithDB(db, journal);
        journal.appendEventAndProject({
          event_id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}_session_started`,
          timestamp: new Date().toISOString(),
          event_type: 'SESSION_STARTED',
          actor: { type: 'system', id: 'cli' },
          payload: { project_id: readProjectId(projectRoot) }
        }, () => {});
        db.close();
      }
      lock.reacquireSqliteWriteLock();
      console.log(JSON.stringify({ ok: true, command: 'start', session: `sess_${Date.now().toString(36)}`, reconciliation, note: 'Lock held for this process; auto-released on exit per 19 §2 heartbeat cleanup.' }, null, 2));
      process.exit(0);
    } catch (e: any) {
      fail(cmd, e?.message || String(e));
    } finally { lock.release(); }
  }

  // ---------------------------------------------------------------- stop
  if (cmd === 'stop') {
    try {
      const lock = new LockManager(projectRoot);
      const holder = lock.readLock();
      if (!holder) {
        console.log(JSON.stringify({ ok: true, command: 'stop', note: 'No lock held — session already ended.' }, null, 2));
        process.exit(0);
      }
      if (lock.isStale(holder)) {
        // Holder process is gone — removing the stale lock is the safe end-of-session action (19 §2).
        try { fs.unlinkSync(path.join(projectRoot, '.team-a', 'lock')); } catch {}
        console.log(JSON.stringify({ ok: true, command: 'stop', note: 'Removed stale lock from crashed holder.', removed_holder: holder }, null, 2));
        process.exit(0);
      }
      fail(cmd, `Session is active — lock held by pid ${holder.pid} on ${holder.host}. Stop from that process or wait for it to exit per 19 §2.`, 2);
    } catch (e: any) {
      fail(cmd, e?.message || String(e));
    }
  }

  // ---------------------------------------------------------------- backup / restore
  if (cmd === 'backup') {
    const sub = raw[1];
    if (sub === 'list') {
      const dir = path.join(projectRoot, '.team-a', 'state', 'backups');
      const backups: any[] = [];
      if (fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          if (!f.endsWith('.json')) continue;
          try {
            const m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
            backups.push({ id: m.backup_id, created_at: m.created_at, scope: m.scope, status: m.status, verified: m.verified === true });
          } catch {}
        }
      }
      backups.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      console.log(JSON.stringify({ ok: true, command: 'backup', action: 'list', count: backups.length, backups }, null, 2));
      process.exit(0);
    }
    const lock = requireWriteLock(projectRoot, cmd);
    try {
      // The single-writer lock holds a BEGIN IMMEDIATE handle on the DB; a file
      // copy of team-a.db while that handle is open is EBUSY on Windows.
      // Drop the SQLite handle for the copy, keep the file lock, re-acquire after.
      lock.releaseSqliteWriteLockForCopy();
      let db: DatabaseManager | null = null;
      try { db = openDb(projectRoot); } catch {}
      if (db) db.close();
      const id = RecoveryManager.createBackup('manual', 'all', projectRoot);
      lock.reacquireSqliteWriteLock();
      console.log(JSON.stringify({ ok: true, command: 'backup', action: 'create', backupId: id }, null, 2));
      process.exit(0);
    } catch (e: any) {
      try { lock.reacquireSqliteWriteLock(); } catch {}
      fail(cmd, e?.message || String(e));
    } finally { lock.release(); }
  }

  if (cmd === 'restore') {
    // Find the backup id: skip --project-root and its value, plus any other --flag.
    const args = raw.slice(1);
    const positional: string[] = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--project-root') { i++; continue; }
      if (args[i].startsWith('--project-root=')) continue;
      if (args[i].startsWith('--')) continue;
      positional.push(args[i]);
    }
    const backupId = positional[0];
    if (!backupId || !backupId.startsWith('bk_')) fail(cmd, 'Usage: team-a restore <backupId>');
    const lock = requireWriteLock(projectRoot, cmd);
    try {
      // Same EBUSY guard as backup: file copies while the SQLite write handle is
      // open fail on Windows. Drop the handle for the restore, keep the file lock.
      lock.releaseSqliteWriteLockForCopy();
      const ok = RecoveryManager.restoreBackup(backupId, projectRoot);
      lock.reacquireSqliteWriteLock();
      if (!ok) fail(cmd, `Restore failed for ${backupId} — manifest missing, corrupt, or checksum mismatch (14 §9).`);
      console.log(JSON.stringify({ ok: true, command: 'restore', backupId }, null, 2));
      process.exit(0);
    } catch (e: any) {
      try { lock.reacquireSqliteWriteLock(); } catch {}
      fail(cmd, e?.message || String(e));
    } finally { lock.release(); }
  }

  // ---------------------------------------------------------------- task
  if (cmd === 'task') {
    const sub = raw[1];
    if (sub === 'list') {
      const db = openDb(projectRoot);
      let tasks: any[] = [];
      if (db) {
        try { tasks = db.getConnection().prepare('SELECT task_id, status, priority, owner, updated_at FROM tasks ORDER BY updated_at DESC').all() as any[]; } catch {}
        db.close();
      }
      console.log(JSON.stringify({ ok: true, command: 'task', action: 'list', count: tasks.length, tasks }, null, 2));
      process.exit(0);
    }
    if (sub === 'add') {
      const lock = requireWriteLock(projectRoot, cmd);
      try {
        const title = raw.find(a => a.startsWith('--title='))?.split('=')[1] || '';
        const pIdx = raw.indexOf('--title');
        const titleFromArg = pIdx !== -1 && raw[pIdx + 1] ? raw[pIdx + 1] : '';
        const finalTitle = title || titleFromArg;
        if (!finalTitle) fail(cmd, 'Usage: team-a task add --title <title> [--priority P0|P1|P2|P3]');
        const prIdx = raw.indexOf('--priority');
        const priority = (prIdx !== -1 && raw[prIdx + 1]) || 'P2';
        if (!['P0', 'P1', 'P2', 'P3'].includes(priority)) fail(cmd, `Invalid priority ${priority} — must be P0..P3`);
        // The lock's BEGIN IMMEDIATE handle blocks our own write in this process —
        // drop it for the INSERT (file lock still excludes other writers), re-acquire after.
        lock.releaseSqliteWriteLockForCopy();
        const db = openDb(projectRoot);
        if (!db) {
          // No store yet — create it (init only lays out dirs; the DB materializes
          // on first write, 11 §1/§8). This is a write command, so creation is fine.
          Environment.initialize(projectRoot);
          const fresh = new DatabaseManager(path.join(projectRoot, '.team-a', 'state', 'team-a.db'));
          const taskId = `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          const now = new Date().toISOString();
          fresh.getConnection().prepare("INSERT INTO tasks (task_id, status, title, priority, record, updated_at) VALUES (?, 'DRAFT', ?, ?, '{}', ?)")
            .run(taskId, finalTitle, priority, now);
          fresh.close();
          lock.reacquireSqliteWriteLock();
          console.log(JSON.stringify({ ok: true, command: 'task', action: 'add', taskId, title: finalTitle, priority, dbCreated: true }, null, 2));
          process.exit(0);
        }
        const taskId = `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const now = new Date().toISOString();
        db.getConnection().prepare("INSERT INTO tasks (task_id, status, title, priority, record, updated_at) VALUES (?, 'DRAFT', ?, ?, '{}', ?)")
          .run(taskId, finalTitle, priority, now);
        db.close();
        lock.reacquireSqliteWriteLock();
        console.log(JSON.stringify({ ok: true, command: 'task', action: 'add', taskId, title: finalTitle, priority }, null, 2));
        process.exit(0);
      } catch (e: any) {
        try { lock.reacquireSqliteWriteLock(); } catch {}
        fail(cmd, e?.message || String(e));
      } finally { lock.release(); }
    }
    fail(cmd, 'Usage: team-a task list | team-a task add --title <t> [--priority P0..P3]');
  }

  // ---------------------------------------------------------------- teammate / model
  if (cmd === 'teammate') {
    const sub = raw[1];
    if (sub === 'list') {
      const team = readTeam(projectRoot);
      console.log(JSON.stringify({ ok: true, command: 'teammate', action: 'list', count: team.length, teammates: team }, null, 2));
      process.exit(0);
    }
    if (sub === 'add') {
      const lock = requireWriteLock(projectRoot, cmd);
      try {
        const teamPath = path.join(projectRoot, '.team-a', 'team.json');
        if (!fs.existsSync(teamPath)) fail(cmd, 'No team.json — run `team-a init` first.');
        const get = (flag: string) => {
          const idx = raw.indexOf(flag);
          return idx !== -1 && raw[idx + 1] ? raw[idx + 1] : '';
        };
        const name = get('--name');
        const adapter = get('--adapter');
        const model = get('--model');
        const permissions = get('--permissions') || 'coding';
        if (!name || !adapter || !model) fail(cmd, 'Usage: team-a teammate add --name <n> --adapter <opencode|cli|api> --model <m> [--permissions <coding|review-only|release>]');
        if (!['opencode', 'cli', 'api'].includes(adapter)) fail(cmd, `Invalid adapter ${adapter}`);
        if (!['coding', 'review-only', 'release'].includes(permissions)) fail(cmd, `Invalid permissions ${permissions}`);
        const team = JSON.parse(fs.readFileSync(teamPath, 'utf8'));
        if (!Array.isArray(team.teammates)) team.teammates = [];
        team.teammates.push({ name, adapter, model, permissions });
        fs.writeFileSync(teamPath, JSON.stringify(team, null, 2));
        console.log(JSON.stringify({ ok: true, command: 'teammate', action: 'add', name, adapter, model, permissions, total: team.teammates.length }, null, 2));
        process.exit(0);
      } catch (e: any) {
        fail(cmd, e?.message || String(e));
      } finally { lock.release(); }
    }
    fail(cmd, 'Usage: team-a teammate list | team-a teammate add --name <n> --adapter <a> --model <m>');
  }

  if (cmd === 'model') {
    if (raw[1] === 'list') {
      const team = readTeam(projectRoot).map((t: any) => ({ name: t.name, model: t.model, adapter: t.adapter }));
      console.log(JSON.stringify({ ok: true, command: 'model', action: 'list', count: team.length, models: team }, null, 2));
      process.exit(0);
    }
    fail(cmd, 'Usage: team-a model list');
  }

  // ---------------------------------------------------------------- room
  if (cmd === 'room') {
    const sub = raw[1];
    const db = openDb(projectRoot);
    if (sub === 'archive') {
      const lock = requireWriteLock(projectRoot, cmd);
      try {
        const roomId = raw[2];
        if (!roomId) fail(cmd, 'Usage: team-a room archive <roomId> (init first)');
        // Same write-under-lock guard: drop the SQLite handle for our own UPDATE.
        lock.releaseSqliteWriteLockForCopy();
        const db = openDb(projectRoot);
        if (!db) { try { lock.reacquireSqliteWriteLock(); } catch {} fail(cmd, 'No database yet — run `team-a init` first.'); }
        const res = db.getConnection().prepare("UPDATE rooms SET status='archived', updated_at=? WHERE room_id=?").run(new Date().toISOString(), roomId);
        db.close();
        lock.reacquireSqliteWriteLock();
        if (res.changes === 0) fail(cmd, `Room ${roomId} not found.`);
        console.log(JSON.stringify({ ok: true, command: 'room', action: 'archive', roomId }, null, 2));
        process.exit(0);
      } catch (e: any) {
        try { lock.reacquireSqliteWriteLock(); } catch {}
        fail(cmd, e?.message || String(e));
      } finally { lock.release(); }
    }
    let rooms: any[] = [];
    if (db) {
      try { rooms = db.getConnection().prepare('SELECT room_id, project_id, status, created_at, updated_at FROM rooms ORDER BY created_at DESC').all() as any[]; } catch {}
      db.close();
    }
    console.log(JSON.stringify({ ok: true, command: 'room', action: 'list', count: rooms.length, rooms }, null, 2));
    process.exit(0);
  }

  // ---------------------------------------------------------------- chat
  if (cmd === 'chat') {
    const lock = requireWriteLock(projectRoot, cmd);
    try {
      // Strip --project-root and its value (and any other --flag) from the message.
      const args = raw.slice(1);
      const msgParts: string[] = [];
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--project-root') { i++; continue; }
        if (args[i].startsWith('--project-root=')) continue;
        if (args[i].startsWith('--')) continue;
        msgParts.push(args[i]);
      }
      const message = msgParts.join(' ').trim();
      if (!message) fail(cmd, 'Usage: team-a chat "<message>"');
      const team = readTeam(projectRoot);
      if (team.length === 0) fail(cmd, 'No teammates in team.json — run `team-a init` first.');
      const teammates = team.map((t: any, i: number) => ({
        id: t.id || `tmate_${i + 1}`,
        schema_version: '1.0.0',
        name: t.name,
        capabilities: [{ name: 'profile', description: t.permissions || 'review-only' }],
        health: 'READY' as const,
        alias: t.alias, aliases: t.aliases, model: t.model, roleHint: t.roleHint
      }));
      const mentions = resolveMentions(message, teammates);
      const speaker = selectSpeaker(teammates, mentions);
      console.log(JSON.stringify({ ok: true, command: 'chat', message, resolutions: mentions, speaker }, null, 2));
      process.exit(0);
    } catch (e: any) {
      fail(cmd, e?.message || String(e));
    } finally { lock.release(); }
  }

  // ---------------------------------------------------------------- secret
  if (cmd === 'secret') {
    const sub = raw[1];
    if (sub === 'list') {
      const cfgPath = path.join(projectRoot, '.team-a', 'config.local.json');
      let refs: string[] = [];
      if (fs.existsSync(cfgPath)) {
        try {
          const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
          refs = Object.keys(cfg?.secrets || {});
        } catch {}
      }
      console.log(JSON.stringify({ ok: true, command: 'secret', action: 'list', count: refs.length, refs }, null, 2));
      process.exit(0);
    }
    if (sub === 'add') {
      const lock = requireWriteLock(projectRoot, cmd);
      try {
        const get = (flag: string) => {
          const idx = raw.indexOf(flag);
          return idx !== -1 && raw[idx + 1] ? raw[idx + 1] : '';
        };
        const ref = get('--ref');
        const value = get('--value');
        if (!ref || !value) fail(cmd, 'Usage: team-a secret add --ref <ref> --value <value> (value never echoed)');
        const cfgPath = path.join(projectRoot, '.team-a', 'config.local.json');
        let cfg: any = {};
        if (fs.existsSync(cfgPath)) { try { cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch {} }
        if (!cfg.secrets) cfg.secrets = {};
        cfg.secrets[ref] = value;
        fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
        console.log(JSON.stringify({ ok: true, command: 'secret', action: 'add', ref }, null, 2));
        process.exit(0);
      } catch (e: any) {
        fail(cmd, e?.message || String(e));
      } finally { lock.release(); }
    }
    fail(cmd, 'Usage: team-a secret list | team-a secret add --ref <r> --value <v>');
  }

  // ---------------------------------------------------------------- export / archive / logs
  if (cmd === 'export' || cmd === 'archive') {
    const includeArchive = cmd === 'archive' || raw.includes('--archive');
    try {
      const redactor = new SecretRedactor();
      const mgr = new ExportManager(projectRoot, redactor);
      const result = mgr.export({ includeArchive });
      console.log(JSON.stringify({ ok: true, command: cmd, exportDir: result.exportDir, manifest: result.manifestPath, redactionCount: result.redactionCount, partialCount: result.partialCount, cancelledCount: result.cancelledCount }, null, 2));
      process.exit(0);
    } catch (e: any) {
      fail(cmd, e?.message || String(e));
    }
  }

  if (cmd === 'logs') {
    try {
      const dir = path.join(projectRoot, '.team-a', 'logs');
      const logs: Array<{ file: string; size: number }> = [];
      if (fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          const p = path.join(dir, f);
          try { logs.push({ file: f, size: fs.statSync(p).size }); } catch {}
        }
      }
      logs.sort((a, b) => b.file.localeCompare(a.file));
      console.log(JSON.stringify({ ok: true, command: 'logs', count: logs.length, logs }, null, 2));
      process.exit(0);
    } catch (e: any) {
      fail(cmd, e?.message || String(e));
    }
  }

  console.error(`team-a: unknown command '${cmd}'`);
  printHelp();
  process.exit(1);
}

main().catch(e => { console.error(e?.stack || e?.message || String(e)); process.exit(1); });
