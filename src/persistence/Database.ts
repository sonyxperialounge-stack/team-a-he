import Database from 'better-sqlite3';
import * as path from 'path';
import * as fs from 'fs';

export const SCHEMA_V1 = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  event_id TEXT PRIMARY KEY,
  schema_version TEXT NOT NULL,
  seq INTEGER NOT NULL UNIQUE,
  timestamp TEXT NOT NULL,
  event_type TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT,
  room_id TEXT,
  session_id TEXT,
  task_id TEXT,
  correlation_id TEXT,
  causation_id TEXT,
  operation_id TEXT,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_task ON events(task_id, seq);
CREATE INDEX IF NOT EXISTS idx_events_type ON events(event_type, seq);
CREATE INDEX IF NOT EXISTS idx_events_op ON events(operation_id);

CREATE TABLE IF NOT EXISTS tasks (
  task_id TEXT PRIMARY KEY,
  parent_task_id TEXT,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'P2',
  owner TEXT,
  reviewer TEXT,
  attempt INTEGER NOT NULL DEFAULT 1,
  record TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_deps (
  task_id TEXT NOT NULL,
  depends_on TEXT NOT NULL,
  PRIMARY KEY (task_id, depends_on)
);

CREATE TABLE IF NOT EXISTS decisions (
  decision_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  record TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS review_findings (
  finding_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  severity TEXT NOT NULL,
  status TEXT NOT NULL,
  record TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS leases (
  lease_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  holder TEXT NOT NULL,
  status TEXT NOT NULL,
  record TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS locks (
  lock_name TEXT PRIMARY KEY,
  holder_pid TEXT NOT NULL,
  holder_host TEXT NOT NULL,
  acquired_at TEXT NOT NULL,
  heartbeat_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency (
  operation_id TEXT PRIMARY KEY,
  result_event_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  room_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  status TEXT NOT NULL,
  record TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  end_reason TEXT,
  record TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_room ON sessions(room_id, started_at);

CREATE TABLE IF NOT EXISTS contracts (
  contract_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  frozen_at TEXT,
  record TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS checkpoints (
  checkpoint_id TEXT PRIMARY KEY,
  task_id TEXT,
  reason TEXT NOT NULL,
  git_branch TEXT,
  git_commit TEXT,
  state_snapshot_ref TEXT,
  restorable INTEGER NOT NULL DEFAULT 1,
  record TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS capability_profiles (
  teammate_id TEXT NOT NULL,
  model TEXT NOT NULL,
  record TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  PRIMARY KEY (teammate_id, model)
);

CREATE TABLE IF NOT EXISTS resume_packs (
  resume_pack_id TEXT PRIMARY KEY,
  teammate_id TEXT NOT NULL,
  task_id TEXT,
  reason TEXT NOT NULL,
  record TEXT NOT NULL,
  generated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS backups (
  backup_id TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  scope TEXT NOT NULL,
  checksum TEXT NOT NULL,
  status TEXT NOT NULL,
  record TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS archive_index (
  archive_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  source_id TEXT NOT NULL,
  archived_at TEXT NOT NULL,
  manifest TEXT NOT NULL
);
`;

export class DatabaseManager {
  private db: Database.Database;

  constructor(private dbPath: string) {
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new Database(this.dbPath);
    this.initializeSchema();
  }

  private initializeSchema() {
    this.db.exec(SCHEMA_V1);
    
    // Ensure schema version exists
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version') as { value: string } | undefined;
    if (!row) {
      this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('schema_version', '1.0.0');
    } else if (row.value !== '1.0.0') {
      // In a real system, we'd run migrations here (backup-first approach)
      this.runMigration(row.value, '1.0.0');
    }
  }

  private runMigration(from: string, to: string) {
    // 11 §8 / ADR-002 — backup-first migration with rollback (AUDIT-001/F-013b fix).
    // 1. Checkpoint WAL so the file copy is self-contained. 2. Copy the DB + WAL files.
    // 3. Run migrations in a transaction. 4. On any failure: restore the copy, rethrow.
    const backupPath = `${this.dbPath}.pre-migration-${Date.now()}.bak`;
    const walBackupPath = `${backupPath}-wal`;
    const shmBackupPath = `${backupPath}-shm`;
    try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch { /* WAL may be absent */ }
    fs.copyFileSync(this.dbPath, backupPath);
    // Copy WAL + SHM files if present (AUDIT-F04 fix: checkpoint may fail silently)
    const walPath = `${this.dbPath}-wal`;
    const shmPath = `${this.dbPath}-shm`;
    if (fs.existsSync(walPath)) fs.copyFileSync(walPath, walBackupPath);
    if (fs.existsSync(shmPath)) fs.copyFileSync(shmPath, shmBackupPath);
    const migrate = this.db.transaction(() => {
      // Registered schema migrations run here. v1 has no schema deltas yet; the
      // backup-first flow itself is what 11 §8 mandates and tests verify.
      this.db.prepare('UPDATE meta SET value = ? WHERE key = ?').run(to, 'schema_version');
    });
    try {
      migrate();
    } catch (e) {
      this.db.close();
      fs.copyFileSync(backupPath, this.dbPath);
      if (fs.existsSync(walBackupPath)) fs.copyFileSync(walBackupPath, walPath);
      if (fs.existsSync(shmBackupPath)) fs.copyFileSync(shmBackupPath, shmPath);
      this.db = new Database(this.dbPath);
      throw e;
    }
  }

  getConnection(): Database.Database {
    return this.db;
  }

  close() {
    this.db.close();
  }
}
