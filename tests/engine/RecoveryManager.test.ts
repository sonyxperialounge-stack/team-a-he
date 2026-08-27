import { RecoveryManager } from '../../src/engine/RecoveryManager';
import { Task } from '../../src/domain/Task';
import { DatabaseManager } from '../../src/persistence/Database';
import { EventJournal } from '../../src/persistence/EventJournal';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

describe('RecoveryManager', () => {
  it('pauses interrupted tasks to prevent zombies', () => {
    const tasks: Task[] = [
      { id: 'task_1', state: 'RUNNING', title: '', description: '' } as any,
      { id: 'task_2', state: 'COMPLETED', title: '', description: '' } as any
    ];

    const result = RecoveryManager.reconcileInterruptedTasks(tasks);
    expect(result.orphaned).toBe(1);
    expect(tasks[0].state).toBe('PAUSED'); // Interrupted
    expect(tasks[1].state).toBe('COMPLETED'); // Unchanged
  });

  it('can create and restore backups (real files per 14 §9)', () => {
    // AUDIT-001/F-013: test updated explicitly — old version asserted toBe(true)
    // against a stub that only checked the id prefix. Now exercises real copies.
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-rm-'));
    try {
      fs.mkdirSync(path.join(root, '.team-a', 'state'), { recursive: true });
      const dbFile = path.join(root, '.team-a', 'state', 'team-a.db');
      fs.writeFileSync(dbFile, 'db-content');
      const backupId = RecoveryManager.createBackup('test', 'all', root);
      expect(backupId).toContain('bk_');
      expect(RecoveryManager.restoreBackup(backupId, root)).toBe(true);
      expect(fs.readFileSync(dbFile, 'utf8')).toBe('db-content');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('reconcileWithDB marks RUNNING/ASSIGNED/RUNNABLE as PAUSED with unique event IDs (14 §5)', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-rm-reconcile-'));
    try {
      const stateDir = path.join(root, '.team-a', 'state');
      fs.mkdirSync(stateDir, { recursive: true });
      const dbPath = path.join(stateDir, 'team-a.db');
      const db = new DatabaseManager(dbPath);
      const journal = new EventJournal(db);

      // Insert tasks with mixed statuses
      const conn = db.getConnection();
      conn.prepare("INSERT INTO tasks (task_id, status, title, record, updated_at) VALUES (?, ?, '', '{}', ?)").run('t_run', 'RUNNING', new Date().toISOString());
      conn.prepare("INSERT INTO tasks (task_id, status, title, record, updated_at) VALUES (?, ?, '', '{}', ?)").run('t_assign', 'ASSIGNED', new Date().toISOString());
      conn.prepare("INSERT INTO tasks (task_id, status, title, record, updated_at) VALUES (?, ?, '', '{}', ?)").run('t_runnable', 'RUNNABLE', new Date().toISOString());
      conn.prepare("INSERT INTO tasks (task_id, status, title, record, updated_at) VALUES (?, ?, '', '{}', ?)").run('t_done', 'COMPLETED', new Date().toISOString());

      const result = await RecoveryManager.reconcileWithDB(db, journal);

      // All three interrupted tasks should be orphaned (marked PAUSED)
      expect(result.orphaned).toBe(3);
      expect(result.eventsEmitted).toContain('TASK_MARKED_UNCERTAIN');
      expect(result.eventsEmitted).toContain('CRASH_RECOVERY_STARTED');
      expect(result.eventsEmitted).toContain('STATE_RECONCILED');

      // Verify DB state: interrupted tasks are PAUSED, COMPLETED unchanged
      const rows = conn.prepare("SELECT task_id, status FROM tasks ORDER BY task_id").all() as any[];
      expect(rows.find((r: any) => r.task_id === 't_run').status).toBe('PAUSED');
      expect(rows.find((r: any) => r.task_id === 't_assign').status).toBe('PAUSED');
      expect(rows.find((r: any) => r.task_id === 't_runnable').status).toBe('PAUSED');
      expect(rows.find((r: any) => r.task_id === 't_done').status).toBe('COMPLETED');

      db.close();
    } finally {
      // Windows: WAL/SHM handles can linger a moment after close — retry cleanup
      for (let i = 0; i < 5; i++) {
        try { fs.rmSync(root, { recursive: true, force: true }); break; } catch { }
        if (i < 4) new Promise(r => setTimeout(r, 50));
      }
    }
  });

  it('reconcileWithDB generates unique event IDs (no Date.now collisions)', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-rm-unique-'));
    try {
      const stateDir = path.join(root, '.team-a', 'state');
      fs.mkdirSync(stateDir, { recursive: true });
      const dbPath = path.join(stateDir, 'team-a.db');
      const db = new DatabaseManager(dbPath);
      const journal = new EventJournal(db);

      // Insert 10 RUNNING tasks to stress event-id generation
      const conn = db.getConnection();
      for (let i = 0; i < 10; i++) {
        conn.prepare("INSERT INTO tasks (task_id, status, title, record, updated_at) VALUES (?, 'RUNNING', '', '{}', ?)").run(`t_fast_${i}`, new Date().toISOString());
      }

      const result = await RecoveryManager.reconcileWithDB(db, journal);
      expect(result.orphaned).toBe(10);

      // Check all event IDs in journal are unique
      const events = conn.prepare("SELECT event_id FROM events").all() as any[];
      const ids = events.map((e: any) => e.event_id);
      const unique = new Set(ids);
      expect(unique.size).toBe(ids.length);

      db.close();
    } finally {
      // Windows: WAL/SHM handles can linger a moment after close — retry cleanup
      for (let i = 0; i < 5; i++) {
        try { fs.rmSync(root, { recursive: true, force: true }); break; } catch { }
        if (i < 4) new Promise(r => setTimeout(r, 50));
      }
    }
  });
});
