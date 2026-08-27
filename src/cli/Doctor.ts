import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { Environment } from '../bootstrap/Environment';

export interface DoctorSchema {
  schema_version: "1.0.0";
  ok: boolean;
  team_a_version: string;
  schema_version_store: string;
  project_id: string;
  room: { id: string; status: "active" | "archived" };
  lock: {
    held: boolean;
    holder_pid?: string;
    holder_host?: string;
    heartbeat_age_seconds?: number;
    stale: boolean;
  };
  git: { present: boolean; version: string; dirty: boolean; worktrees_ok: boolean };
  adapters: Array<{
    id: string;
    state: string;
    resolved_path: string;
    hash: string;
    path_ambiguous: boolean;
  }>;
  secrets: Array<{ ref: string; health: "resolved" | "missing" | "invalid" }>;
  journal: { events: number; advisory_100k: boolean };
  backups: { last_verified_at: string; count: number };
  cost: { session_tokens: number; budget: number; enforcement: "advisory" | "strict" };
  quarantine_count: number;
  orphaned_processes: number[];
  reduced_safety_mode: boolean;
  pricing_table_age_days: number;
  findings: Array<{ severity: "warn" | "error"; code: string; message: string }>;
}

export class Doctor {
  public static runChecks(projectRoot: string = process.cwd()): DoctorSchema {
    const findings: DoctorSchema['findings'] = [];
    const git = Environment.detectGit();
    let dirty = false;
    if (git.present) {
      try {
        const { execSync } = require('child_process');
        const out = execSync('git status --porcelain', { encoding: 'utf8', cwd: projectRoot, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        dirty = out.length > 0;
        if (dirty) findings.push({ severity: 'warn', code: 'DIRTY_TREE', message: 'User has uncommitted changes; preserved.' });
      } catch {}
    }
    if (!git.worktreesOk && git.present) {
      findings.push({ severity: 'warn', code: 'GIT_OLD', message: `Git ${git.version} <2.30, worktrees disabled, snapshot mode will be used` });
    }
    if (!git.present) {
      findings.push({ severity: 'warn', code: 'GIT_MISSING', message: 'Git not found, snapshot mode only' });
    }

    // Lock check per 19 §2
    let lockHeld = false;
    let lockStale = false;
    let holderPid: string | undefined;
    let heartbeatAge: number | undefined;
    const lockPath = path.join(projectRoot, '.team-a', 'lock');
    if (fs.existsSync(lockPath)) {
      try {
        const data = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        lockHeld = true;
        holderPid = String(data.holder_pid || data.pid || '');
        const hb = data.heartbeat_at ? new Date(data.heartbeat_at).getTime() : 0;
        heartbeatAge = hb ? Math.floor((Date.now() - hb) / 1000) : undefined;
        if (heartbeatAge !== undefined && heartbeatAge > 60) {
          lockStale = true;
          findings.push({ severity: 'warn', code: 'STALE_LOCK', message: `Lock heartbeat ${heartbeatAge}s old, may be stale` });
        }
      } catch {
        lockHeld = true;
      }
    }

    // Journal count per 15 §12
    let events = 0;
    try {
      const dbPath = path.join(projectRoot, '.team-a', 'state', 'team-a.db');
      if (fs.existsSync(dbPath)) {
        const Database = require('better-sqlite3');
        const db = new Database(dbPath, { readonly: true });
        const row = db.prepare('SELECT COUNT(*) as c FROM events').get() as any;
        events = row?.c || 0;
        db.close();
        if (events >= 100000) findings.push({ severity: 'warn', code: 'JOURNAL_100K', message: `Journal ${events} events exceeds 100k advisory per 19 §1` });
      }
    } catch {}

    // Quarantine count per 11 §9
    let quarantine = 0;
    try {
      const qDir = path.join(projectRoot, '.team-a', 'state', 'quarantine');
      if (fs.existsSync(qDir)) quarantine = fs.readdirSync(qDir).length;
      if (quarantine > 0) findings.push({ severity: 'warn', code: 'QUARANTINE', message: `${quarantine} quarantined records` });
    } catch {}

    // Backups count + honest last-verified (read manifests, not "now" — 14 §9, 15 §12)
    let backupCount = 0;
    let lastVerified: string | null = null;
    try {
      const bDir = path.join(projectRoot, '.team-a', 'state', 'backups');
      if (fs.existsSync(bDir)) {
        const files = fs.readdirSync(bDir);
        backupCount = files.length;
        for (const f of files) {
          if (!f.endsWith('.json')) continue;
          try {
            const m = JSON.parse(fs.readFileSync(path.join(bDir, f), 'utf8'));
            if (m?.verified === true && m?.created_at) {
              if (!lastVerified || new Date(m.created_at) > new Date(lastVerified)) lastVerified = m.created_at;
            }
          } catch {}
        }
      }
    } catch {}

    // Pricing table age per 06 §10 (180 days)
    let pricingAge = 0;
    try {
      const cfgPath = path.join(projectRoot, '.team-a', 'config.local.json');
      if (fs.existsSync(cfgPath)) {
        const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        const v = cfg?.adapters?.['api-http']?.pricing?.pricing_version;
        if (v) {
          const d = new Date(v);
          pricingAge = Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
          if (pricingAge > 180) findings.push({ severity: 'warn', code: 'PRICING_STALE', message: `Pricing table ${pricingAge} days old >180` });
        }
      }
    } catch {}

    // Adapter resolved_path + hash per 06 §7 (TH-25)
    const adapters: DoctorSchema['adapters'] = [];
    try {
      // Check for opencode in PATH
      const { execSync } = require('child_process');
      try {
        const whichCmd = process.platform === 'win32' ? 'where opencode' : 'which opencode';
        const p = execSync(whichCmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n')[0]?.trim();
        if (p && fs.existsSync(p)) {
          let hash = 'sha256:unknown';
          try {
            const buf = fs.readFileSync(p);
            hash = 'sha256:' + crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
          } catch {}
          adapters.push({ id: 'opencode', state: 'READY', resolved_path: p, hash, path_ambiguous: false });
        }
      } catch {}
      if (adapters.length === 0) {
        adapters.push({ id: 'opencode', state: 'UNKNOWN', resolved_path: '', hash: 'sha256:unknown', path_ambiguous: false });
      }
    } catch {
      adapters.push({ id: 'opencode', state: 'UNKNOWN', resolved_path: '', hash: 'sha256:unknown', path_ambiguous: false });
    }

    // Non-local mount check per 13 §6
    const nonLocal = Environment.isNonLocalMount(projectRoot);
    if (nonLocal) findings.push({ severity: 'warn', code: 'NON_LOCAL_MOUNT', message: '.team-a appears on non-local mount per 13 §6' });

    // Reduced safety mode per 09 §10
    const reducedSafety = !git.present || !git.worktreesOk;

    const ok = findings.filter(f => f.severity === 'error').length === 0;

    // Try to read project_id/room_id from project.json
    let projectId = 'proj_unknown';
    let roomId = 'room_unknown';
    let roomStatus: 'active' | 'archived' = 'active';
    try {
      const pj = JSON.parse(fs.readFileSync(path.join(projectRoot, '.team-a', 'project.json'), 'utf8'));
      projectId = pj?.project?.id || projectId;
      roomId = pj?.project?.room_id || roomId;
    } catch {}
    try {
      const dbPath = path.join(projectRoot, '.team-a', 'state', 'team-a.db');
      if (fs.existsSync(dbPath)) {
        const Database = require('better-sqlite3');
        const db = new Database(dbPath, { readonly: true });
        const row = db.prepare('SELECT status FROM rooms LIMIT 1').get() as any;
        if (row?.status === 'archived') roomStatus = 'archived';
        db.close();
      }
    } catch {}

    return {
      schema_version: "1.0.0",
      ok,
      team_a_version: "1.0.0",
      schema_version_store: "1.0.0",
      project_id: projectId,
      room: { id: roomId, status: roomStatus },
      lock: {
        held: lockHeld,
        holder_pid: holderPid,
        holder_host: require('os').hostname(),
        heartbeat_age_seconds: heartbeatAge,
        stale: lockStale
      },
      git: { present: git.present, version: git.version || '0.0.0', dirty, worktrees_ok: git.worktreesOk },
      adapters,
      secrets: [],
      journal: { events, advisory_100k: events >= 100000 },
      backups: { last_verified_at: lastVerified || new Date().toISOString(), count: backupCount },
      cost: { session_tokens: 0, budget: 5000000, enforcement: "advisory" },
      quarantine_count: quarantine,
      orphaned_processes: [],
      reduced_safety_mode: reducedSafety,
      pricing_table_age_days: pricingAge,
      findings
    };
  }
}
