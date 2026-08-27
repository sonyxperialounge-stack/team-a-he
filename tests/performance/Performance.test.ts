import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { DatabaseManager } from '../../src/persistence/Database';
import { EventJournal } from '../../src/persistence/EventJournal';
import { ContextBuilder } from '../../src/engine/ContextBuilder';
import { resolveMentions, selectSpeaker } from '../../src/engine/RoomEngine';
import { TaskEngine } from '../../src/engine/TaskEngine';
import { RecoveryManager } from '../../src/engine/RecoveryManager';

/**
 * 19 §1 — v1 performance targets. Spec measurement conditions: mid-range laptop,
 * local SQLite, warm cache, fake adapter. Miss by >2x = P2, >5x = P1 (19 §1).
 * Each test logs the measured number (PERF lines) so the report carries real data.
 */

function p95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
}

describe('Performance — 19 §1 targets', () => {
  jest.setTimeout(300000);

  it('event append (journal + projection, one txn): p95 < 25 ms over 10k events', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-perf-'));
    const db = new DatabaseManager(path.join(tmp, 'perf.db'));
    const journal = new EventJournal(db);
    const conn = db.getConnection();
    const projection = () => { conn.prepare('SELECT 1').get(); }; // trivial projection statement; real projections do more (noted in report)

    // Warm cache per spec conditions.
    for (let i = 0; i < 200; i++) {
      journal.appendEventAndProject({ event_id: `evt_warm_${i}`, timestamp: new Date().toISOString(), event_type: 'MESSAGE', payload: {} }, projection);
    }

    const samples: number[] = [];
    for (let i = 0; i < 10000; i++) {
      const t0 = process.hrtime.bigint();
      journal.appendEventAndProject({ event_id: `evt_${i}`, timestamp: new Date().toISOString(), event_type: 'MESSAGE', room_id: 'room_perf', payload: { text: 'x'.repeat(100) } }, projection);
      samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
    const result = p95(samples);
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(`PERF event-append p95=${result.toFixed(3)}ms n=10000 target<25ms`);
    expect(result).toBeLessThan(25);
  });

  it('context pack build (40 msgs, 20 decisions, 5 tasks): p95 < 500 ms', () => {
    const builder = new ContextBuilder();
    const teammate: any = { id: 'tmate_perf', name: 'Perf', health: 'READY', schema_version: "1.0.0", capabilities: [] };
    const recentChatEvents: any[] = [];
    for (let i = 0; i < 40; i++) {
      recentChatEvents.push({ event_id: `evt_msg_${i}`, event_type: 'MESSAGE', actor: { id: 'tmate_a', type: 'teammate' }, payload: { text: `message body ${i} `.repeat(10) }, timestamp: new Date().toISOString() });
    }
    const decisions: any[] = [];
    for (let i = 0; i < 20; i++) {
      decisions.push({ id: `dec_${i}`, title: `Decision ${i}`, state: 'accepted', reason: 'because' });
    }
    const dependencyOutputs: any[] = [];
    for (let i = 0; i < 5; i++) {
      dependencyOutputs.push({ task_id: `task_dep_${i}`, summary: `dependency output ${i}`, artifacts: [] });
    }

    const samples: number[] = [];
    for (let i = 0; i < 100; i++) {
      const t0 = process.hrtime.bigint();
      builder.buildContextPack({ teammate, recentChatEvents, filesAndDiffs: 'diff '.repeat(200), decisions, dependencyOutputs, maxTokens: 24000 });
      samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
    const result = p95(samples);
    console.log(`PERF context-pack p95=${result.toFixed(3)}ms n=100 target<500ms`);
    expect(result).toBeLessThan(500);
  });

  it('mention + intent (rule path): p95 < 50 ms', () => {
    const teammates: any[] = [];
    for (let i = 0; i < 10; i++) {
      teammates.push({ id: `tmate_${i}`, name: `Teammate${i}`, health: 'READY', schema_version: "1.0.0", capabilities: [] });
    }
    const text = 'Hey @Teammate1 and Teammate3, please review the auth module with @Teammate5';

    const samples: number[] = [];
    for (let i = 0; i < 1000; i++) {
      const t0 = process.hrtime.bigint();
      const mentions = resolveMentions(text, teammates);
      selectSpeaker(teammates, mentions);
      samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
    const result = p95(samples);
    console.log(`PERF mention-intent p95=${result.toFixed(3)}ms n=1000 target<50ms`);
    expect(result).toBeLessThan(50);
  });

  it('task graph ops with 500 tasks: p95 < 200 ms', () => {
    const engine = new TaskEngine();
    for (let i = 0; i < 500; i++) {
      engine.addTask({ id: `task_${i}`, state: 'READY', priority: i % 2 === 0 ? 'P1' : 'P2', dependencies: [], schema_version: "1.0.0" } as any);
    }
    // Chain dependencies to exercise DFS cycle detection on each add.
    const samples: number[] = [];
    for (let i = 1; i < 500; i++) {
      const t0 = process.hrtime.bigint();
      engine.addDependency(`task_${i}`, `task_${i - 1}`);
      samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
    const result = p95(samples);
    console.log(`PERF task-graph p95=${result.toFixed(3)}ms n=499 target<200ms`);
    expect(result).toBeLessThan(200);
  });

  it('startup reconciliation (100 active tasks): < 10 s', async () => {
    const tasks: any[] = [];
    for (let i = 0; i < 100; i++) {
      tasks.push({ id: `task_${i}`, state: i % 2 === 0 ? 'RUNNING' : 'ASSIGNED', ownerId: `tmate_${i % 5}`, priority: 'P1', dependencies: [], schema_version: "1.0.0" });
    }
    const t0 = process.hrtime.bigint();
    RecoveryManager.reconcileInterruptedTasks(tasks);
    const inMemoryMs = Number(process.hrtime.bigint() - t0) / 1e6;

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-perf-recon-'));
    const db = new DatabaseManager(path.join(tmp, 'recon.db'));
    const journal = new EventJournal(db);
    const t1 = process.hrtime.bigint();
    await RecoveryManager.reconcileWithDB(db, journal);
    const dbMs = Number(process.hrtime.bigint() - t1) / 1e6;
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    const totalMs = inMemoryMs + dbMs;
    console.log(`PERF reconciliation total=${totalMs.toFixed(1)}ms (in-memory=${inMemoryMs.toFixed(1)}ms, db=${dbMs.toFixed(1)}ms) target<10000ms`);
    expect(totalMs).toBeLessThan(10000);
  });

  it('startup to prompt proxy (module load + DB open, existing project <500 events): < 3 s', () => {
    // Proxy: fresh node process loads the compiled barrel and opens an existing
    // project DB with ~500 events. Full CLI prompt loop is not implemented yet,
    // so this measures the dominant startup components only (noted in report).
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-perf-start-'));
    const dbPath = path.join(tmp, 'startup.db');
    const db = new DatabaseManager(dbPath);
    const journal = new EventJournal(db);
    for (let i = 0; i < 500; i++) {
      journal.appendEventAndProject({ event_id: `evt_s_${i}`, timestamp: new Date().toISOString(), event_type: 'MESSAGE', payload: {} }, () => {});
    }
    db.close();

    const distEntry = path.resolve(__dirname, '../../dist/index.js');
    expect(fs.existsSync(distEntry)).toBe(true);
    // Script goes to a temp file and runs via array-args execFileSync —
    // no shell string building (Windows quoting safe, 06 §7.1 spirit).
    const scriptPath = path.join(tmp, 'startup-measure.js');
    fs.writeFileSync(scriptPath, `
const t0 = Date.now();
require(${JSON.stringify(distEntry)});
const { DatabaseManager } = require(${JSON.stringify(path.resolve(__dirname, '../../dist/persistence/Database.js'))});
const dbm = new DatabaseManager(${JSON.stringify(dbPath)});
dbm.close();
process.stdout.write(String(Date.now() - t0));
`);
    const out = execFileSync(process.execPath, [scriptPath], { encoding: 'utf8', timeout: 30000 });
    const ms = Number(out.trim());
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(`PERF startup-proxy ${ms}ms target<3000ms`);
    expect(ms).toBeLessThan(3000);
  });
});
