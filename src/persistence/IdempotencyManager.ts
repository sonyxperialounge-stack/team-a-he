import { DatabaseManager } from './Database';

export class IdempotencyManager {
  constructor(private dbManager: DatabaseManager) {}

  checkOperation(operationId: string): string | null {
    const db = this.dbManager.getConnection();
    const row = db.prepare('SELECT result_event_id FROM idempotency WHERE operation_id = ?').get(operationId) as any;
    return row ? row.result_event_id : null;
  }

  recordOperation(operationId: string, eventId: string) {
    const db = this.dbManager.getConnection();
    // 10 §10 / 11 §10 — retries must not duplicate side effects.
    // INSERT OR REPLACE: if a crash left a partial record, the retry updates it
    // rather than throwing a UNIQUE violation that blocks recovery.
    db.prepare('INSERT OR REPLACE INTO idempotency (operation_id, result_event_id, created_at) VALUES (?, ?, ?)').run(
      operationId, eventId, new Date().toISOString()
    );
  }
}
