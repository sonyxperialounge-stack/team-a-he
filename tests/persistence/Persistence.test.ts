import { DatabaseManager } from '../../src/persistence/Database';
import { EventJournal } from '../../src/persistence/EventJournal';
import { IdempotencyManager } from '../../src/persistence/IdempotencyManager';
import * as fs from 'fs';
import * as path from 'path';

const testDbPath = path.join(__dirname, 'test.db');

describe('Persistence (Phase 3)', () => {
  afterEach(() => {
    if (fs.existsSync(testDbPath)) {
      fs.unlinkSync(testDbPath);
    }
  });

  it('handles crash/reopen and initializes schema', () => {
    let dbManager = new DatabaseManager(testDbPath);
    expect(fs.existsSync(testDbPath)).toBe(true);
    
    // Write something
    const db = dbManager.getConnection();
    db.prepare('INSERT INTO rooms (room_id, project_id, status, record, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      'room_1', 'proj_1', 'active', '{}', new Date().toISOString(), new Date().toISOString()
    );
    
    dbManager.close();

    // Reopen
    dbManager = new DatabaseManager(testDbPath);
    const row = dbManager.getConnection().prepare('SELECT * FROM rooms WHERE room_id = ?').get('room_1') as any;
    expect(row).toBeDefined();
    expect(row.status).toBe('active');
    dbManager.close();
  });

  it('event journal writes atomically with projections', () => {
    const dbManager = new DatabaseManager(testDbPath);
    const journal = new EventJournal(dbManager);
    
    journal.appendEventAndProject(
      {
        event_id: 'evt_1',
        timestamp: new Date().toISOString(),
        event_type: 'ROOM_CREATED',
        payload: { name: 'Test Room' }
      },
      () => {
        dbManager.getConnection().prepare('INSERT INTO rooms (room_id, project_id, status, record, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
          'room_test', 'proj_test', 'active', '{}', new Date().toISOString(), new Date().toISOString()
        );
      }
    );

    const eventCount = dbManager.getConnection().prepare('SELECT COUNT(*) as count FROM events').get() as { count: number };
    const roomCount = dbManager.getConnection().prepare('SELECT COUNT(*) as count FROM rooms WHERE room_id = ?').get('room_test') as { count: number };
    
    expect(eventCount.count).toBe(1);
    expect(roomCount.count).toBe(1);
    
    dbManager.close();
  });

  it('idempotency manager prevents duplicate operations', () => {
    const dbManager = new DatabaseManager(testDbPath);
    const idemp = new IdempotencyManager(dbManager);

    const operationId = 'op_123';
    let cachedEvent = idemp.checkOperation(operationId);
    expect(cachedEvent).toBeNull();

    idemp.recordOperation(operationId, 'evt_xyz');
    
    cachedEvent = idemp.checkOperation(operationId);
    expect(cachedEvent).toBe('evt_xyz');
    
    dbManager.close();
  });

  // AUDIT-F03: EventJournal duplicate event_id rejection
  it('EventJournal rejects duplicate event_id (AUDIT-F03)', () => {
    const dbManager = new DatabaseManager(testDbPath);
    const journal = new EventJournal(dbManager);
    const event = {
      event_id: 'evt_dup_test',
      timestamp: new Date().toISOString(),
      event_type: 'TEST_EVENT',
      payload: { a: 1 }
    };
    journal.appendEventAndProject(event, () => {});
    expect(() => {
      journal.appendEventAndProject({ ...event }, () => {});
    }).toThrow('Duplicate event_id rejected: evt_dup_test');
    dbManager.close();
  });

  // AUDIT-F03: EventJournal rejects event without event_id
  it('EventJournal rejects event without event_id (AUDIT-F03)', () => {
    const dbManager = new DatabaseManager(testDbPath);
    const journal = new EventJournal(dbManager);
    expect(() => {
      journal.appendEventAndProject(
        { timestamp: new Date().toISOString(), event_type: 'TEST', payload: {} },
        () => {}
      );
    }).toThrow('Event must have an event_id');
    dbManager.close();
  });

  // AUDIT-F01: IdempotencyManager upsert (INSERT OR REPLACE)
  it('IdempotencyManager upserts on duplicate operation_id (AUDIT-F01)', () => {
    const dbManager = new DatabaseManager(testDbPath);
    const idemp = new IdempotencyManager(dbManager);
    idemp.recordOperation('op_upsert', 'evt_first');
    expect(idemp.checkOperation('op_upsert')).toBe('evt_first');
    // Second record should upsert, not throw
    idemp.recordOperation('op_upsert', 'evt_second');
    expect(idemp.checkOperation('op_upsert')).toBe('evt_second');
    dbManager.close();
  });
});
