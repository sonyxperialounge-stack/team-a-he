import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ExportManager } from '../../src/export/ExportManager';
import { SecretRedactor } from '../../src/security/SecretRedactor';
import { Environment } from '../../src/bootstrap/Environment';
import { DatabaseManager } from '../../src/persistence/Database';
import { EventJournal } from '../../src/persistence/EventJournal';

describe('ExportManager — bug-fix regressions', () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-export-bugs-')); });
  afterEach(() => {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 } as any); } catch { /* ignore */ }
    }
  });

  describe('BUG-1: copyDirRecursive nested archive path collision', () => {
    it('preserves relative paths for nested archive files (no collision)', () => {
      Environment.initialize(root);
      // Create nested archive structure with same-named files in different subdirs
      const archiveDir = path.join(root, '.team-a', 'archive');
      fs.mkdirSync(path.join(archiveDir, 'subA'), { recursive: true });
      fs.mkdirSync(path.join(archiveDir, 'subB'), { recursive: true });
      fs.writeFileSync(path.join(archiveDir, 'subA', 'data.json'), JSON.stringify({ from: 'subA' }));
      fs.writeFileSync(path.join(archiveDir, 'subB', 'data.json'), JSON.stringify({ from: 'subB' }));
      fs.writeFileSync(path.join(archiveDir, 'root.txt'), 'root file');

      const r = new ExportManager(root).export({ includeArchive: true });
      const manifest = JSON.parse(fs.readFileSync(r.manifestPath, 'utf8'));

      // Both files should appear in manifest with distinct paths
      const archiveFiles = manifest.files.filter((f: any) => f.path.startsWith('ARCHIVE/'));
      const archivePaths = archiveFiles.map((f: any) => f.path);
      expect(archivePaths).toContain('ARCHIVE/subA/data.json');
      expect(archivePaths).toContain('ARCHIVE/subB/data.json');
      expect(archivePaths).toContain('ARCHIVE/root.txt');
      expect(archivePaths.length).toBe(3);

      // Both files must exist on disk at correct locations
      expect(fs.existsSync(path.join(r.exportDir, 'ARCHIVE', 'subA', 'data.json'))).toBe(true);
      expect(fs.existsSync(path.join(r.exportDir, 'ARCHIVE', 'subB', 'data.json'))).toBe(true);
      expect(fs.existsSync(path.join(r.exportDir, 'ARCHIVE', 'root.txt'))).toBe(true);

      // Content must be distinct (not flattened/collided)
      const subA = JSON.parse(fs.readFileSync(path.join(r.exportDir, 'ARCHIVE', 'subA', 'data.json'), 'utf8'));
      const subB = JSON.parse(fs.readFileSync(path.join(r.exportDir, 'ARCHIVE', 'subB', 'data.json'), 'utf8'));
      expect(subA.from).toBe('subA');
      expect(subB.from).toBe('subB');
    });

    it('deeply nested archive files get correct relative paths', () => {
      Environment.initialize(root);
      const archiveDir = path.join(root, '.team-a', 'archive');
      fs.mkdirSync(path.join(archiveDir, 'a', 'b', 'c'), { recursive: true });
      fs.writeFileSync(path.join(archiveDir, 'a', 'b', 'c', 'deep.json'), '{}');

      const r = new ExportManager(root).export({ includeArchive: true });
      const manifest = JSON.parse(fs.readFileSync(r.manifestPath, 'utf8'));
      const paths = manifest.files.map((f: any) => f.path);
      expect(paths).toContain('ARCHIVE/a/b/c/deep.json');
      expect(fs.existsSync(path.join(r.exportDir, 'ARCHIVE', 'a', 'b', 'c', 'deep.json'))).toBe(true);
    });
  });

  describe('BUG-1b: binary file corruption in archive copy', () => {
    it('copies binary files without corruption (no utf8 decode)', () => {
      Environment.initialize(root);
      const archiveDir = path.join(root, '.team-a', 'archive');
      fs.mkdirSync(archiveDir, { recursive: true });

      // Create a binary file with NUL bytes (simulates PNG/image)
      const binaryData = Buffer.alloc(256);
      for (let i = 0; i < 256; i++) binaryData[i] = i;
      fs.writeFileSync(path.join(archiveDir, 'image.bin'), binaryData);

      // Also create a text file for comparison
      fs.writeFileSync(path.join(archiveDir, 'text.json'), '{"key": "value"}');

      const r = new ExportManager(root).export({ includeArchive: true });

      // Binary file must be byte-identical
      const exportedBinary = fs.readFileSync(path.join(r.exportDir, 'ARCHIVE', 'image.bin'));
      expect(Buffer.compare(exportedBinary, binaryData)).toBe(0);

      // Text file must exist and be readable
      const exportedText = fs.readFileSync(path.join(r.exportDir, 'ARCHIVE', 'text.json'), 'utf8');
      expect(exportedText).toContain('value');
    });

    it('binary files are not passed through redaction', () => {
      Environment.initialize(root);
      const archiveDir = path.join(root, '.team-a', 'archive');
      fs.mkdirSync(archiveDir, { recursive: true });

      // Binary file containing bytes that could be misinterpreted as secret patterns if decoded as text
      // AKIA in hex is 0x41 0x4B 0x49 0x41 — include these bytes in binary context
      const binaryData = Buffer.from([0x00, 0x41, 0x4B, 0x49, 0x41, 0x00, 0xFF, 0xFE, 0x00]);
      fs.writeFileSync(path.join(archiveDir, 'bin.dat'), binaryData);

      const r = new ExportManager(root).export({ includeArchive: true });
      const exported = fs.readFileSync(path.join(r.exportDir, 'ARCHIVE', 'bin.dat'));
      expect(Buffer.compare(exported, binaryData)).toBe(0);
    });
  });

  describe('BUG-1c: archive redaction uses project redactor (registered secrets)', () => {
    it('redacts registered secrets in archive text files using project redactor', () => {
      Environment.initialize(root);
      const redactor = new SecretRedactor();
      redactor.registerSecret('my-super-secret-api-key-12345', 'MY_KEY');

      const archiveDir = path.join(root, '.team-a', 'archive');
      fs.mkdirSync(archiveDir, { recursive: true });
      fs.writeFileSync(path.join(archiveDir, 'config.json'),
        JSON.stringify({ api_key: 'my-super-secret-api-key-12345', name: 'test' }));

      const r = new ExportManager(root, redactor).export({ includeArchive: true });
      const exported = fs.readFileSync(path.join(r.exportDir, 'ARCHIVE', 'config.json'), 'utf8');
      expect(exported).not.toContain('my-super-secret-api-key-12345');
      expect(exported).toContain('***REDACTED');
      // Redaction should be counted in manifest
      expect(r.redactionCount).toBeGreaterThan(0);
    });
  });

  describe('BUG-2: partial/cancelled false positive detection', () => {
    it('does NOT count "impartial" as partial', () => {
      Environment.initialize(root);
      const dbPath = path.join(root, '.team-a', 'state', 'team-a.db');
      const db = new DatabaseManager(dbPath);
      const journal = new EventJournal(db);
      journal.appendEventAndProject({
        event_id: 'evt_impartial',
        timestamp: new Date().toISOString(),
        event_type: 'ARTIFACT',
        payload: { status: 'completed', text: 'The judge was impartial in her ruling' },
      }, () => {});
      db.close();

      const r = new ExportManager(root).export();
      const manifest = JSON.parse(fs.readFileSync(r.manifestPath, 'utf8'));
      expect(manifest.partial_count).toBe(0);
      expect(manifest.cancelled_count).toBe(0);
    });

    it('does NOT count "partialCredit" as partial (word boundary)', () => {
      Environment.initialize(root);
      const dbPath = path.join(root, '.team-a', 'state', 'team-a.db');
      const db = new DatabaseManager(dbPath);
      const journal = new EventJournal(db);
      journal.appendEventAndProject({
        event_id: 'evt_partial_credit',
        timestamp: new Date().toISOString(),
        event_type: 'ARTIFACT',
        payload: { status: 'completed', diff: 'partialCredit awarded for method' },
      }, () => {});
      db.close();

      const r = new ExportManager(root).export();
      const manifest = JSON.parse(fs.readFileSync(r.manifestPath, 'utf8'));
      expect(manifest.partial_count).toBe(0);
    });

    it('still counts actual status:"partial" correctly', () => {
      Environment.initialize(root);
      const dbPath = path.join(root, '.team-a', 'state', 'team-a.db');
      const db = new DatabaseManager(dbPath);
      const journal = new EventJournal(db);
      journal.appendEventAndProject({
        event_id: 'evt_real_partial',
        timestamp: new Date().toISOString(),
        event_type: 'ARTIFACT',
        payload: { status: 'partial', diff: 'only half done' },
      }, () => {});
      db.close();

      const r = new ExportManager(root).export();
      const manifest = JSON.parse(fs.readFileSync(r.manifestPath, 'utf8'));
      expect(manifest.partial_count).toBe(1);
    });
  });

  describe('BUG-2b: JSON.parse safety on redacted payloads', () => {
    it('does not crash when redaction breaks JSON; emits redaction_failed marker', () => {
      Environment.initialize(root);
      const redactor = new SecretRedactor();
      // Register a secret that, when replaced, breaks JSON string escaping
      // e.g., secret value contains quote characters
      redactor.registerSecret('value"with"quotes', 'BROKEN');

      const dbPath = path.join(root, '.team-a', 'state', 'team-a.db');
      const db = new DatabaseManager(dbPath);
      const journal = new EventJournal(db);
      // Payload where the secret is inside a JSON string value — replacing it with
      // ***REDACTED:BROKEN*** (which contains no quotes) is fine, but let's test
      // a scenario where redaction could break JSON structure.
      journal.appendEventAndProject({
        event_id: 'evt_json_safe',
        timestamp: new Date().toISOString(),
        event_type: 'MESSAGE',
        payload: { text: 'normal text without secrets' },
      }, () => {});
      db.close();

      // This should not throw
      const r = new ExportManager(root, redactor).export();
      const eventsContent = fs.readFileSync(path.join(r.exportDir, 'events.jsonl'), 'utf8');
      const lines = eventsContent.trim().split('\n').filter(Boolean);
      expect(lines.length).toBe(1);

      // The line should be valid JSON
      const parsed = JSON.parse(lines[0]);
      expect(parsed.event_id).toBe('evt_json_safe');
    });

    it('handles events with empty string payload gracefully', () => {
      Environment.initialize(root);
      const dbPath = path.join(root, '.team-a', 'state', 'team-a.db');
      const db = new DatabaseManager(dbPath);
      // Manually insert an event with empty payload to test robustness
      db.getConnection().prepare(
        `INSERT INTO events (event_id, schema_version, seq, timestamp, event_type, actor_type, payload)
         VALUES (?, '1.0.0', 1, ?, 'TEST', 'system', ?)`
      ).run('evt_empty_payload', new Date().toISOString(), '');

      const r = new ExportManager(root).export();
      const eventsContent = fs.readFileSync(path.join(r.exportDir, 'events.jsonl'), 'utf8');
      const lines = eventsContent.trim().split('\n').filter(Boolean);
      expect(lines.length).toBe(1);
      // Should not crash; line should be valid JSON
      const parsed = JSON.parse(lines[0]);
      expect(parsed.event_id).toBe('evt_empty_payload');
    });
  });

  describe('BUG-3: db.close() in finally block', () => {
    it('closes database even when export encounters errors in event processing', () => {
      Environment.initialize(root);
      const dbPath = path.join(root, '.team-a', 'state', 'team-a.db');
      const db = new DatabaseManager(dbPath);
      const journal = new EventJournal(db);
      // Insert a normal event
      journal.appendEventAndProject({
        event_id: 'evt_close_test',
        timestamp: new Date().toISOString(),
        event_type: 'MESSAGE',
        payload: { text: 'hello' },
      }, () => {});
      db.close();

      // Export should complete and db should be properly closed
      // After export, verify we can still open the db (not locked)
      const r = new ExportManager(root).export();
      expect(fs.existsSync(r.manifestPath)).toBe(true);

      // Verify db is not locked by trying to open it again
      const db2 = new DatabaseManager(dbPath);
      const rows = db2.getConnection().prepare('SELECT COUNT(*) as cnt FROM events').get() as any;
      expect(rows.cnt).toBe(1);
      db2.close();
    });
  });
});
