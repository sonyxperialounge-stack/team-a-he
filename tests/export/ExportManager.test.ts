import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ExportManager } from '../../src/export/ExportManager';
import { SecretRedactor } from '../../src/security/SecretRedactor';
import { Environment } from '../../src/bootstrap/Environment';
import { DatabaseManager } from '../../src/persistence/Database';
import { EventJournal } from '../../src/persistence/EventJournal';

describe('ExportManager — 15 §5 redacted package + hashes', () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-export-')); });
  afterEach(() => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 } as any); } catch {} } });

  it('creates manifest with required fields and per-file sha256', () => {
    Environment.initialize(root);
    fs.writeFileSync(path.join(root, '.team-a', 'team.json'), JSON.stringify({ teammates: [{ id: 'tmate_a', name: 'Alpha' }] }));
    const r = new ExportManager(root).export();
    expect(fs.existsSync(r.manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(r.manifestPath, 'utf8'));
    expect(manifest.schema_version).toBe('1.0.0');
    expect(manifest.exported_at).toBeDefined();
    expect(manifest.project_id).toBeDefined();
    expect(manifest.files.length).toBeGreaterThan(0);
    for (const f of manifest.files) {
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(fs.existsSync(path.join(r.exportDir, f.path))).toBe(true);
    }
    expect(fs.existsSync(path.join(r.exportDir, 'events.jsonl'))).toBe(true);
    expect(fs.existsSync(path.join(r.exportDir, 'events.hashes'))).toBe(true);
  });

  it('redacts known secrets and shape scanner, counts redactions, events.hashes per event', () => {
    Environment.initialize(root);
    const redactor = new SecretRedactor();
    redactor.registerSecret('super-secret-value-12345', 'REF');
    fs.writeFileSync(path.join(root, '.team-a', 'team.json'), JSON.stringify({ token: 'super-secret-value-12345', key: 'AKIAIOSFODNN7EXAMPLE' }));
    // Seed an event containing secrets
    const dbPath = path.join(root, '.team-a', 'state', 'team-a.db');
    const db = new DatabaseManager(dbPath);
    const journal = new EventJournal(db);
    journal.appendEventAndProject({ event_id: 'evt_export_1', timestamp: new Date().toISOString(), event_type: 'MESSAGE', payload: { text: 'super-secret-value-12345 and AKIAIOSFODNN7EXAMPLE' } }, () => {});
    db.close();
    const r = new ExportManager(root, redactor).export();
    const teamExport = fs.readFileSync(path.join(r.exportDir, 'team.json'), 'utf8');
    expect(teamExport).not.toContain('super-secret-value-12345');
    expect(teamExport).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(teamExport).toContain('***REDACTED');
    expect(r.redactionCount).toBeGreaterThan(0);
    const eventsExport = fs.readFileSync(path.join(r.exportDir, 'events.jsonl'), 'utf8');
    expect(eventsExport).not.toContain('super-secret-value-12345');
    const hashes = fs.readFileSync(path.join(r.exportDir, 'events.hashes'), 'utf8').trim().split('\n').filter(Boolean);
    expect(hashes.length).toBe(1);
    expect(hashes[0]).toContain('evt_export_1');
  });

  it('partial/cancelled counts and ARCHIVE inclusion', () => {
    Environment.initialize(root);
    const dbPath = path.join(root, '.team-a', 'state', 'team-a.db');
    const db = new DatabaseManager(dbPath);
    const journal = new EventJournal(db);
    journal.appendEventAndProject({ event_id: 'evt_p1', timestamp: new Date().toISOString(), event_type: 'ARTIFACT', payload: { status: 'partial', diff: '⏹ partial' } }, () => {});
    journal.appendEventAndProject({ event_id: 'evt_c1', timestamp: new Date().toISOString(), event_type: 'ARTIFACT', payload: { status: 'cancelled', diff: '[cancelled]' } }, () => {});
    db.close();
    // Create archive fixture
    fs.mkdirSync(path.join(root, '.team-a', 'archive'), { recursive: true });
    fs.writeFileSync(path.join(root, '.team-a', 'archive', 'old.json'), '{}');
    const r = new ExportManager(root).export({ includeArchive: true });
    const manifest = JSON.parse(fs.readFileSync(r.manifestPath, 'utf8'));
    expect(manifest.partial_count).toBe(1);
    expect(manifest.cancelled_count).toBe(1);
    expect(manifest.archive_included).toBe(true);
    expect(fs.existsSync(path.join(r.exportDir, 'ARCHIVE'))).toBe(true);
  });
});
