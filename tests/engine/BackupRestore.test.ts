import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { RecoveryManager } from '../../src/engine/RecoveryManager';
import { DatabaseManager } from '../../src/persistence/Database';
import { EventJournal } from '../../src/persistence/EventJournal';

/**
 * Real backup/restore (14 §9, FR-033, NFR-013) — AUDIT-001/F-013 response.
 * Real file copies, real sha256, checksum-mismatch aborts and changes nothing (Acceptance O).
 */
describe('Backup/Restore — real files + sha256 (14 §9)', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-bk-'));
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const seedDB = (): string => {
    const dbPath = path.join(root, '.team-a', 'state', 'team-a.db');
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const db = new DatabaseManager(dbPath);
    const journal = new EventJournal(db);
    journal.appendEventAndProject({
      event_id: 'evt_bk_1', timestamp: new Date().toISOString(), event_type: 'MESSAGE', payload: { n: 1 }
    }, () => {});
    db.close(); // close checkpoints WAL → self-contained db file
    return dbPath;
  };

  it('createBackup copies real files, writes sha256 manifest, verifies the copies', () => {
    const dbPath = seedDB();
    const id = RecoveryManager.createBackup('unit', 'all', root);
    expect(id).toContain('bk_');
    const manifest = JSON.parse(fs.readFileSync(path.join(root, '.team-a', 'state', 'backups', `${id}.json`), 'utf8'));
    expect(manifest.verified).toBe(true);
    expect(manifest.checksum).toMatch(/^[0-9a-f]{64}$/);
    const dbEntry = manifest.files.find((f: any) => f.name === 'team-a.db');
    expect(dbEntry).toBeDefined();
    expect(dbEntry.sha256).toMatch(/^[0-9a-f]{64}$/);
    const copied = fs.readFileSync(path.join(root, '.team-a', 'state', 'backups', id, 'team-a.db'));
    expect(copied.length).toBe(fs.statSync(dbPath).size);
  });

  it('restoreBackup recovers corrupted live state from a good backup', () => {
    const dbPath = seedDB();
    const id = RecoveryManager.createBackup('pre', 'all', root);
    fs.writeFileSync(dbPath, 'garbage-not-sqlite'); // simulate corruption
    expect(RecoveryManager.restoreBackup(id, root)).toBe(true);
    const db2 = new DatabaseManager(dbPath); // must open cleanly again
    const cnt = db2.getConnection().prepare('SELECT COUNT(*) as c FROM events').get() as any;
    expect(cnt.c).toBe(1); // original event restored
    db2.close();
  });

  it('checksum mismatch ABORTS restore and changes nothing (Acceptance O)', () => {
    const dbPath = seedDB();
    const id = RecoveryManager.createBackup('tamper', 'all', root);
    const backupDb = path.join(root, '.team-a', 'state', 'backups', id, 'team-a.db');
    fs.appendFileSync(backupDb, 'tampered-bytes'); // break the checksum
    fs.writeFileSync(dbPath, 'garbage-not-sqlite');
    expect(RecoveryManager.restoreBackup(id, root)).toBe(false);
    expect(fs.readFileSync(dbPath, 'utf8')).toBe('garbage-not-sqlite'); // live state untouched
  });

  it('pre-restore safety backup is created before a successful restore (14 §9)', () => {
    const dbPath = seedDB();
    const id = RecoveryManager.createBackup('first', 'all', root);
    expect(RecoveryManager.restoreBackup(id, root)).toBe(true);
    const backupsDir = path.join(root, '.team-a', 'state', 'backups');
    const manifests = fs.readdirSync(backupsDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(fs.readFileSync(path.join(backupsDir, f), 'utf8')));
    expect(manifests.length).toBeGreaterThanOrEqual(2);
    expect(manifests.some((m: any) => m.reason === 'pre-restore')).toBe(true);
  });

  it('unknown backup id → false, nothing touched', () => {
    expect(RecoveryManager.restoreBackup('bk_does_not_exist', root)).toBe(false);
  });

  it('restoreBackup skips WAL/SHM files and cleans stale ones (F-013 follow-up)', () => {
    const dbPath = seedDB();
    // Create a backup while WAL/SHM exist on disk
    const walPath = dbPath + '-wal';
    const shmPath = dbPath + '-shm';
    fs.writeFileSync(walPath, 'stale-wal-content');
    fs.writeFileSync(shmPath, 'stale-shm-content');
    const id = RecoveryManager.createBackup('wal-test', 'all', root);

    // Verify backup manifest includes the WAL/SHM files
    const manifest = JSON.parse(fs.readFileSync(path.join(root, '.team-a', 'state', 'backups', `${id}.json`), 'utf8'));
    const walEntry = manifest.files.find((f: any) => f.name === 'team-a.db-wal');
    const shmEntry = manifest.files.find((f: any) => f.name === 'team-a.db-shm');
    expect(walEntry).toBeDefined();
    expect(shmEntry).toBeDefined();

    // Corrupt the live DB and leave stale WAL/SHM
    fs.writeFileSync(dbPath, 'garbage-not-sqlite');
    expect(RecoveryManager.restoreBackup(id, root)).toBe(true);

    // DB file should be restored
    const restored = fs.readFileSync(dbPath);
    expect(restored.length).toBeGreaterThan(0);

    // Stale WAL/SHM should have been cleaned up after restore
    // (they existed before restore, so restoreBackup should delete them)
    expect(fs.existsSync(walPath)).toBe(false);
    expect(fs.existsSync(shmPath)).toBe(false);
  });
});
