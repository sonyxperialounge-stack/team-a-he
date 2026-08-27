import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { SecretRedactor } from '../security/SecretRedactor';
import { DatabaseManager } from '../persistence/Database';

export interface ExportOptions {
  includeArchive?: boolean;
}

export interface ExportResult {
  exportDir: string;
  manifestPath: string;
  redactionCount: number;
  partialCount: number;
  cancelledCount: number;
}

/**
 * Export package per 15 §5 — redacted, hashed, manifest.
 * v1 integrity: per-file sha256 in manifest + per-event hash list (events.hashes).
 * Full journal hash-chain deferred per ADR-004.
 */
export class ExportManager {
  constructor(private projectRoot: string, private redactor: SecretRedactor = new SecretRedactor()) {}

  export(options: ExportOptions = {}): ExportResult {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const exportDir = path.join(this.projectRoot, '.team-a', 'exports', `team-a-export-${timestamp}`);
    fs.mkdirSync(exportDir, { recursive: true });

    let redactionCount = 0;
    const files: Array<{ path: string; sha256: string }> = [];
    const sha256 = (buf: Buffer | string) => crypto.createHash('sha256').update(buf).digest('hex');

    const trackRedactions = (before: string, after: string) => {
      if (before !== after) {
        // Count occurrences of ***REDACTED
        const m = after.match(/\*\*\*REDACTED/g);
        if (m) redactionCount += m.length;
      }
    };

    // 1. team.json (redacted)
    const teamSrc = path.join(this.projectRoot, '.team-a', 'team.json');
    if (fs.existsSync(teamSrc)) {
      const raw = fs.readFileSync(teamSrc, 'utf8');
      const redacted = this.redactor.redactString(raw);
      trackRedactions(raw, redacted);
      const dest = path.join(exportDir, 'team.json');
      fs.writeFileSync(dest, redacted);
      files.push({ path: 'team.json', sha256: sha256(redacted) });
    }

    // 2. project.json (not containing secrets, but still write)
    const projSrc = path.join(this.projectRoot, '.team-a', 'project.json');
    if (fs.existsSync(projSrc)) {
      const raw = fs.readFileSync(projSrc, 'utf8');
      fs.writeFileSync(path.join(exportDir, 'project.json'), raw);
      files.push({ path: 'project.json', sha256: sha256(raw) });
    } else {
      const proj = JSON.stringify({ project: { id: 'proj_unknown', room_id: 'room_unknown' } }, null, 2);
      fs.writeFileSync(path.join(exportDir, 'project.json'), proj);
      files.push({ path: 'project.json', sha256: sha256(proj) });
    }

    // 3. events.jsonl (redacted) + events.hashes
    let partialCount = 0;
    let cancelledCount = 0;
    const eventsDest = path.join(exportDir, 'events.jsonl');
    const hashesDest = path.join(exportDir, 'events.hashes');
    let eventsContent = '';
    let hashesContent = '';
    let db: DatabaseManager | null = null;
    try {
      const dbPath = path.join(this.projectRoot, '.team-a', 'state', 'team-a.db');
      if (fs.existsSync(dbPath)) {
        db = new DatabaseManager(dbPath);
        const rows = db.getConnection().prepare('SELECT event_id, payload FROM events ORDER BY seq').all() as any[];
        for (const row of rows) {
          const payloadStr = row.payload || row.record || '{}';
          const redactedPayload = this.redactor.redactString(payloadStr);
          trackRedactions(payloadStr, redactedPayload);

          // Detect partial/cancelled per 15 §5 — parse JSON to check status field,
          // avoid false positives from substrings like 'impartial' in payload text.
          let isPartial = false;
          let isCancelled = false;
          try {
            const parsed = JSON.parse(redactedPayload);
            const status = parsed?.status;
            if (status === 'partial') isPartial = true;
            if (status === 'cancelled') isCancelled = true;
          } catch {
            // If JSON.parse fails after redaction, fall back to word-boundary regex
            if (/\bpartial\b/.test(redactedPayload)) isPartial = true;
            if (/\bcancelled\b/.test(redactedPayload)) isCancelled = true;
          }
          if (isPartial) partialCount++;
          if (isCancelled) cancelledCount++;

          // Safely reconstruct the event line — if redaction broke JSON, emit raw with marker
          let line: string;
          try {
            const parsedPayload = JSON.parse(redactedPayload);
            line = JSON.stringify({ event_id: row.event_id, payload: parsedPayload });
          } catch {
            // Redaction broke JSON escaping — emit raw with failure marker
            line = JSON.stringify({ event_id: row.event_id, payload: redactedPayload, redaction_failed: true });
          }
          eventsContent += line + '\n';
          hashesContent += `${row.event_id} ${sha256(line)}\n`;
        }
      }
    } catch {
      // Outer catch: DB open failed or other systemic error — proceed with empty events
    } finally {
      if (db) {
        try { db.close(); } catch { /* best-effort close */ }
      }
    }
    fs.writeFileSync(eventsDest, eventsContent);
    fs.writeFileSync(hashesDest, hashesContent);
    files.push({ path: 'events.jsonl', sha256: sha256(eventsContent) });
    files.push({ path: 'events.hashes', sha256: sha256(hashesContent) });

    // 4. tasks/ decisions/ findings/ artifacts/ resume-packs/ — copy if exists, redacted for JSON
    const dirs = ['tasks', 'decisions', 'findings', 'artifacts', 'resume-packs'];
    for (const dir of dirs) {
      const srcDir = path.join(this.projectRoot, '.team-a', dir);
      const destDir = path.join(exportDir, dir);
      if (fs.existsSync(srcDir)) {
        fs.mkdirSync(destDir, { recursive: true });
        const entries = fs.readdirSync(srcDir);
        for (const entry of entries) {
          const srcFile = path.join(srcDir, entry);
          const stat = fs.statSync(srcFile);
          if (stat.isFile()) {
            const raw = fs.readFileSync(srcFile, 'utf8');
            const redacted = this.redactor.redactString(raw);
            trackRedactions(raw, redacted);
            fs.writeFileSync(path.join(destDir, entry), redacted);
            files.push({ path: `${dir}/${entry}`, sha256: sha256(redacted) });
          }
        }
      } else {
        fs.mkdirSync(destDir, { recursive: true });
      }
    }

    // 5. ARCHIVE if requested
    if (options.includeArchive) {
      const archiveSrc = path.join(this.projectRoot, '.team-a', 'archive');
      const archiveDest = path.join(exportDir, 'ARCHIVE');
      if (fs.existsSync(archiveSrc)) {
        this.copyDirRecursive(archiveSrc, archiveDest, files, sha256, trackRedactions);
      } else {
        fs.mkdirSync(archiveDest, { recursive: true });
      }
    }

    // 6. manifest.json
    const manifest = {
      schema_version: '1.0.0',
      exported_at: new Date().toISOString(),
      project_id: this.readProjectId(),
      room_id: this.readRoomId(),
      session_id: `sess_export_${Date.now()}`,
      redaction_count: redactionCount,
      partial_count: partialCount,
      cancelled_count: cancelledCount,
      archive_included: !!options.includeArchive,
      files,
    };
    const manifestStr = JSON.stringify(manifest, null, 2);
    const manifestPath = path.join(exportDir, 'manifest.json');
    fs.writeFileSync(manifestPath, manifestStr);

    // Emit redaction count for metrics (SECRET_REDACTED) — not writing secret values
    if (redactionCount > 0) {
      // In real system, emit event; here we just ensure count is in manifest
    }

    return { exportDir, manifestPath, redactionCount, partialCount, cancelledCount };
  }

  private readProjectId(): string {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(this.projectRoot, '.team-a', 'project.json'), 'utf8'));
      return p?.project?.id || p?.project_id || 'proj_unknown';
    } catch { return 'proj_unknown'; }
  }

  private readRoomId(): string {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(this.projectRoot, '.team-a', 'project.json'), 'utf8'));
      return p?.project?.room_id || 'room_unknown';
    } catch { return 'room_unknown'; }
  }

  private copyDirRecursive(src: string, dest: string, files: Array<{ path: string; sha256: string }>, sha256: (b: Buffer | string) => string, track: (before: string, after: string) => void): void {
    fs.mkdirSync(dest, { recursive: true });
    const entries = fs.readdirSync(src);
    for (const entry of entries) {
      const srcFile = path.join(src, entry);
      const destFile = path.join(dest, entry);
      const stat = fs.statSync(srcFile);
      if (stat.isDirectory()) {
        this.copyDirRecursive(srcFile, destFile, files, sha256, track);
      } else {
        // Detect binary: check first 8KB for NUL byte (common binary indicator)
        const buf = fs.readFileSync(srcFile);
        const isBinary = this.isBinaryBuffer(buf);
        if (isBinary) {
          // Binary files: copy raw, skip redaction (corrupts binary data)
          fs.writeFileSync(destFile, buf);
          const relPath = path.relative(path.join(this.projectRoot, '.team-a', 'archive'), srcFile).split(path.sep).join('/');
          files.push({ path: `ARCHIVE/${relPath}`, sha256: sha256(buf) });
        } else {
          const raw = buf.toString('utf8');
          // Redact using the project's redactor (registered secrets + shape scanner)
          const redacted = this.redactor.redactString(raw);
          track(raw, redacted);
          fs.writeFileSync(destFile, redacted);
          const relPath = path.relative(path.join(this.projectRoot, '.team-a', 'archive'), srcFile).split(path.sep).join('/');
          files.push({ path: `ARCHIVE/${relPath}`, sha256: sha256(redacted) });
        }
      }
    }
  }

  /** Detect binary by scanning first 8KB for NUL bytes */
  private isBinaryBuffer(buf: Buffer): boolean {
    const checkLen = Math.min(buf.length, 8192);
    for (let i = 0; i < checkLen; i++) {
      if (buf[i] === 0) return true;
    }
    return false;
  }
}
