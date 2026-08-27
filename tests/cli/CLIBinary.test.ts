import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

const CLI = path.resolve(__dirname, '../../dist/cli/main.js');

/**
 * CLI binary tests — RSK-008 fix (bin was missing, now dist/cli/main.js)
 * Array-based spawn, no shell string building (06 §7.1 spirit).
 */
describe('CLI binary — team-a (12 §7, 19 §2)', () => {
  const node = process.execPath;

  it('--version prints VERSION and SPEC_REV', () => {
    const out = execFileSync(node, [CLI, '--version'], { encoding: 'utf8' });
    expect(out.trim()).toMatch(/1\.0\.0/);
    expect(out.trim()).toMatch(/2\.0\.1/);
  });

  it('--help lists init and doctor', () => {
    const out = execFileSync(node, [CLI, '--help'], { encoding: 'utf8' });
    expect(out).toContain('init');
    expect(out).toContain('doctor');
  });

  it('init creates .team-a/team.json and is idempotent', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-bin-'));
    try {
      const out1 = execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      const j1 = JSON.parse(out1);
      expect(j1.ok).toBe(true);
      expect(j1.wizard.completed).toBe(true);
      expect(fs.existsSync(path.join(tmp, '.team-a', 'team.json'))).toBe(true);
      const out2 = execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      expect(JSON.parse(out2).wizard.teammateCount).toBe(3);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('doctor outputs 20-field JSON and ok true on fresh project', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-doc-'));
    try {
      execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      const out = execFileSync(node, [CLI, 'doctor', '--project-root', tmp], { encoding: 'utf8' });
      const doc = JSON.parse(out);
      expect(doc.schema_version).toBe('1.0.0');
      expect(doc.lock).toBeDefined();
      expect(doc.git).toBeDefined();
      expect(doc.adapters).toBeDefined();
      expect(doc.ok).toBe(true);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('unknown command exits 1, help/version exit 0', () => {
    expect(() => execFileSync(node, [CLI, 'unknown-xyz'], { encoding: 'utf8' })).toThrow();
    // All previously-not-wired commands are now real — unknown stays exit 1
    expect(() => execFileSync(node, [CLI, 'definitely-not-a-command'], { encoding: 'utf8' })).toThrow();
  });

  it('second init while lock held is refused per 19 §2 (stale never silently stolen)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-lock-'));
    const { spawnSync } = require('child_process');
    try {
      const { LockManager } = require('../../src/persistence/LockManager');
      const m = new LockManager(tmp);
      expect(m.acquire().acquired).toBe(true);
      const r = spawnSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      expect(r.status).toBe(2);
      const msg = (r.stderr?.toString() || '') + (r.stdout?.toString() || '');
      expect(msg).toContain('locked');
      m.release();
      // After release, init succeeds
      const out = execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      expect(JSON.parse(out).ok).toBe(true);
    } finally { try { new (require('../../src/persistence/LockManager').LockManager)(tmp).release(); } catch{}; fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('export creates redacted package via binary (15 §5)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-export-'));
    try {
      execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      const out = execFileSync(node, [CLI, 'export', '--project-root', tmp], { encoding: 'utf8' });
      const j = JSON.parse(out);
      expect(j.ok).toBe(true);
      expect(j.exportDir).toBeDefined();
      expect(fs.existsSync(path.join(j.exportDir, 'manifest.json'))).toBe(true);
      expect(fs.existsSync(path.join(j.exportDir, 'events.jsonl'))).toBe(true);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('status is read-only and reports lock + journal + teammates (19 §2)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-status-'));
    try {
      execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      const out = execFileSync(node, [CLI, 'status', '--project-root', tmp], { encoding: 'utf8' });
      const j = JSON.parse(out);
      expect(j.ok).toBe(true);
      expect(j.lock.held).toBe(false);
      expect(j.teammate_count).toBe(3);
      expect(Array.isArray(j.tasks)).toBe(true);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('task add creates DB + task; task list reads it back', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-task-'));
    try {
      execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      const add = JSON.parse(execFileSync(node, [CLI, 'task', 'add', '--project-root', tmp, '--title', 'Fix bug', '--priority', 'P1'], { encoding: 'utf8' }));
      expect(add.ok).toBe(true);
      expect(add.taskId).toMatch(/^task_/);
      const list = JSON.parse(execFileSync(node, [CLI, 'task', 'list', '--project-root', tmp], { encoding: 'utf8' }));
      expect(list.count).toBe(1);
      expect(list.tasks[0].task_id).toBe(add.taskId);
      expect(list.tasks[0].priority).toBe('P1');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('backup create + backup list round-trip via binary (14 §9)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-bk-'));
    try {
      execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      const create = JSON.parse(execFileSync(node, [CLI, 'backup', '--project-root', tmp], { encoding: 'utf8' }));
      expect(create.ok).toBe(true);
      expect(create.backupId).toMatch(/^bk_/);
      const list = JSON.parse(execFileSync(node, [CLI, 'backup', 'list', '--project-root', tmp], { encoding: 'utf8' }));
      expect(list.count).toBe(1);
      expect(list.backups[0].id).toBe(create.backupId);
      expect(list.backups[0].verified).toBe(true);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('backup + restore round-trip preserves task data (14 §9, EBUSY regression)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-br-'));
    try {
      execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      const add = JSON.parse(execFileSync(node, [CLI, 'task', 'add', '--project-root', tmp, '--title', 'Restore me', '--priority', 'P0'], { encoding: 'utf8' }));
      expect(add.ok).toBe(true);
      const create = JSON.parse(execFileSync(node, [CLI, 'backup', '--project-root', tmp], { encoding: 'utf8' }));
      expect(create.ok).toBe(true);
      const rest = JSON.parse(execFileSync(node, [CLI, 'restore', '--project-root', tmp, create.backupId], { encoding: 'utf8' }));
      expect(rest.ok).toBe(true);
      // Task must still exist after restore
      const list = JSON.parse(execFileSync(node, [CLI, 'task', 'list', '--project-root', tmp], { encoding: 'utf8' }));
      expect(list.tasks.some((t: any) => t.task_id === add.taskId)).toBe(true);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('lock reports held state; second writer refused (19 §2)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-lock2-'));
    const { spawnSync } = require('child_process');
    try {
      const { LockManager } = require('../../src/persistence/LockManager');
      const m = new LockManager(tmp);
      expect(m.acquire().acquired).toBe(true);
      const out = execFileSync(node, [CLI, 'lock', '--project-root', tmp], { encoding: 'utf8' });
      expect(JSON.parse(out).held).toBe(true);
      // Write command (backup) must be refused while lock held
      const r = spawnSync(node, [CLI, 'backup', '--project-root', tmp], { encoding: 'utf8' });
      expect(r.status).toBe(2);
      m.release();
    } finally { try { new (require('../../src/persistence/LockManager').LockManager)(tmp).release(); } catch{}; fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('chat resolves mentions + selects speaker via RoomEngine (04 §5)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-chat-'));
    try {
      execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      const out = execFileSync(node, [CLI, 'chat', '--project-root', tmp, '@Backend', 'ye', 'karo'], { encoding: 'utf8' });
      const j = JSON.parse(out);
      expect(j.ok).toBe(true);
      expect(j.resolutions.length).toBeGreaterThanOrEqual(1);
      expect(j.resolutions[0].confidence).toBe(1);
      expect(j.speaker).toBeDefined();
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('teammate add + list round-trip via binary', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-tm-'));
    try {
      execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      const add = JSON.parse(execFileSync(node, [CLI, 'teammate', 'add', '--project-root', tmp, '--name', 'QA', '--adapter', 'api', '--model', 'gpt-x', '--permissions', 'review-only'], { encoding: 'utf8' }));
      expect(add.ok).toBe(true);
      expect(add.total).toBe(4);
      const list = JSON.parse(execFileSync(node, [CLI, 'teammate', 'list', '--project-root', tmp], { encoding: 'utf8' }));
      expect(list.count).toBe(4);
      expect(list.teammates.some((t: any) => t.name === 'QA' && t.model === 'gpt-x')).toBe(true);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('secret add stores ref, list shows refs only (15 §4 — value never echoed)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-sec-'));
    try {
      execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      const add = JSON.parse(execFileSync(node, [CLI, 'secret', 'add', '--project-root', tmp, '--ref', 'gh_token', '--value', 'ghp_1234567890abcdefghijklmnopqrstuvwxyz'], { encoding: 'utf8' }));
      expect(add.ok).toBe(true);
      expect(add.ref).toBe('gh_token');
      // Value must never appear in stdout
      const list = execFileSync(node, [CLI, 'secret', 'list', '--project-root', tmp], { encoding: 'utf8' });
      expect(list).toContain('gh_token');
      expect(list).not.toContain('ghp_1234567890abcdefghijklmnopqrstuvwxyz');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('start runs reconciliation and emits SESSION_STARTED; stop releases', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-sess-'));
    try {
      execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      const start = JSON.parse(execFileSync(node, [CLI, 'start', '--project-root', tmp], { encoding: 'utf8' }));
      expect(start.ok).toBe(true);
      expect(start.session).toMatch(/^sess_/);
      expect(start.reconciliation).toBeDefined();
      // start releases on exit — lock should be free
      const lock = JSON.parse(execFileSync(node, [CLI, 'lock', '--project-root', tmp], { encoding: 'utf8' }));
      expect(lock.held).toBe(false);
      const stop = JSON.parse(execFileSync(node, [CLI, 'stop', '--project-root', tmp], { encoding: 'utf8' }));
      expect(stop.ok).toBe(true);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it('write commands work while lock is held (F-034: no database-is-locked/EBUSY)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-wlock-'));
    try {
      execFileSync(node, [CLI, 'init', '--project-root', tmp], { encoding: 'utf8' });
      // Multiple sequential write commands — each acquires its own lock; a
      // regression where the lock's BEGIN IMMEDIATE handle blocks our own DB
      // writes surfaces here as "database is locked" or EBUSY.
      const t1 = JSON.parse(execFileSync(node, [CLI, 'task', 'add', '--project-root', tmp, '--title', 'A', '--priority', 'P0'], { encoding: 'utf8' }));
      expect(t1.ok).toBe(true);
      const t2 = JSON.parse(execFileSync(node, [CLI, 'task', 'add', '--project-root', tmp, '--title', 'B', '--priority', 'P3'], { encoding: 'utf8' }));
      expect(t2.ok).toBe(true);
      const start = JSON.parse(execFileSync(node, [CLI, 'start', '--project-root', tmp], { encoding: 'utf8' }));
      expect(start.ok).toBe(true);
      const bk = JSON.parse(execFileSync(node, [CLI, 'backup', '--project-root', tmp], { encoding: 'utf8' }));
      expect(bk.ok).toBe(true);
      const rest = JSON.parse(execFileSync(node, [CLI, 'restore', '--project-root', tmp, bk.backupId], { encoding: 'utf8' }));
      expect(rest.ok).toBe(true);
      // Data intact after restore
      const list = JSON.parse(execFileSync(node, [CLI, 'task', 'list', '--project-root', tmp], { encoding: 'utf8' }));
      expect(list.count).toBe(2);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
});
