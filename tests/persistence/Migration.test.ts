import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DatabaseManager } from '../../src/persistence/Database';

/**
 * Backup-first migration per 11 §8 / ADR-002 — AUDIT-001/F-013b response.
 * schema_version mismatch must never silently overwrite (11 §9.4).
 */
describe('Migration — backup-first (11 §8, ADR-002)', () => {
  it('schema_version mismatch triggers backup-first migration and produces the backup artifact', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-mig-'));
    const dbPath = path.join(tmp, 'team-a.db');
    try {
      const db = new DatabaseManager(dbPath);
      db.getConnection().prepare("UPDATE meta SET value = '0.9.0' WHERE key = 'schema_version'").run();
      db.close();

      const db2 = new DatabaseManager(dbPath); // constructor detects mismatch → runMigration
      const row = db2.getConnection().prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as any;
      expect(row.value).toBe('1.0.0');
      db2.close();

      const backups = fs.readdirSync(tmp).filter((f) => f.includes('.pre-migration-') && f.endsWith('.bak'));
      expect(backups.length).toBe(1);
      // The backup is a real SQLite file preserving pre-migration state — read raw to avoid re-triggering migration.
      const backupPath = path.join(tmp, backups[0]);
      const RawDB = require('better-sqlite3');
      const raw = new RawDB(backupPath, { readonly: true });
      const old = raw.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as any;
      expect(old.value).toBe('0.9.0'); // backup preserves the pre-migration state
      raw.close();
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 } as any); } catch {} }
    }
  });

  // AUDIT-F04: Migration backup must include WAL file alongside .db
  it('migration backup includes WAL and SHM files when present (AUDIT-F04)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-mig-wal-'));
    const dbPath = path.join(tmp, 'team-a.db');
    try {
      const db = new DatabaseManager(dbPath);
      // Force WAL mode and create some WAL content
      db.getConnection().exec("PRAGMA journal_mode = WAL");
      db.getConnection().prepare("INSERT INTO rooms (room_id, project_id, status, record, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(
        'room_wal', 'proj', 'active', '{}', new Date().toISOString(), new Date().toISOString()
      );
      // Tamper version to trigger migration
      db.getConnection().prepare("UPDATE meta SET value = '0.5.0' WHERE key = 'schema_version'").run();
      db.close();

      // Trigger migration
      const db2 = new DatabaseManager(dbPath);
      db2.close();

      // Check that backup artifacts exist: .bak, .bak-wal, .bak-shm
      const files = fs.readdirSync(tmp);
      const bakFiles = files.filter(f => f.includes('.pre-migration-') && f.endsWith('.bak'));
      expect(bakFiles.length).toBe(1);
      const bakName = bakFiles[0];
      expect(files).toContain(`${bakName}-wal`); // WAL backup exists
      expect(files).toContain(`${bakName}-shm`); // SHM backup exists
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 } as any); } catch {} }
    }
  });
});
