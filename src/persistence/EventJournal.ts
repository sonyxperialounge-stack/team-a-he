import { DatabaseManager } from './Database';
import { globalMetrics } from '../observability/Metrics';

export class EventJournal {
  constructor(private dbManager: DatabaseManager) {}

  appendEventAndProject(event: any, projectionQueries: () => void) {
    if (!event.event_id) {
      throw new Error('Event must have an event_id');
    }

    const t0 = Date.now();
    const db = this.dbManager.getConnection();
    const transaction = db.transaction(() => {
      // Duplicate guard: reject if event_id already exists (AUDIT-F03 fix).
      const existing = db.prepare('SELECT 1 FROM events WHERE event_id = ?').get(event.event_id);
      if (existing) {
        throw new Error(`Duplicate event_id rejected: ${event.event_id}`);
      }

      // 1. Insert Event
      const stmt = db.prepare(`
        INSERT INTO events (
          event_id, schema_version, seq, timestamp, event_type, 
          actor_type, actor_id, room_id, session_id, task_id, 
          correlation_id, causation_id, operation_id, payload
        ) VALUES (
          ?, ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM events), ?, ?, 
          ?, ?, ?, ?, ?, 
          ?, ?, ?, ?
        )
      `);
      
      stmt.run(
        event.event_id, '1.0.0', event.timestamp, event.event_type,
        event.actor?.type || 'system', event.actor?.id || null, 
        event.room_id || null, event.session_id || null, event.task_id || null,
        event.correlation_id || null, event.causation_id || null, event.operation_id || null,
        JSON.stringify(event.payload || {})
      );

      // 2. Run Projections
      projectionQueries();
    });

    transaction();
    globalMetrics.inc('events_appended_total');
    globalMetrics.observe('event_append_ms', Date.now() - t0);
  }
}
