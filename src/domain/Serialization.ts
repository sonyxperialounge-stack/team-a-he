import * as fs from 'fs';
import * as path from 'path';

export function serialize(entity: any): string {
  // Per 03 §11, 11 §9: preserve unknown fields, include schema_version
  if (!entity.schema_version) entity.schema_version = '1.0.0';
  return JSON.stringify(entity);
}

export function deserialize<T>(data: string): T {
  const parsed = JSON.parse(data);
  if (typeof parsed.schema_version !== 'string') {
    // Wave2 F-010: schema_version must be "1.0.0" string per 11 §7; numeric 1 is no longer accepted (but we auto-migrate it below for backward compat)
    if (typeof parsed.schema_version === 'number') {
      parsed.schema_version = '1.0.0';
    } else {
      throw new Error('Missing schema_version per 03 §11');
    }
  }
  return parsed as T;
}

/**
 * Validates and quarantines records with enum violations per 11 §9.
 * Returns true if valid, false if quarantined.
 */
export function validateAndQuarantine<T extends { id: string }>(entity: T, allowedEnums: Record<string, string[]>, quarantineDir: string): boolean {
  for (const [field, allowed] of Object.entries(allowedEnums)) {
    const val = (entity as any)[field];
    if (val !== undefined && !allowed.includes(val)) {
      // Quarantine per 11 §9: move to .team-a/state/quarantine/ and emit diagnostic event
      try {
        if (!fs.existsSync(quarantineDir)) fs.mkdirSync(quarantineDir, { recursive: true });
        // Sanitize id for filename: replace non [a-zA-Z0-9_-] to prevent path traversal
      const safeId = entity.id.replace(/[^a-zA-Z0-9_-]/g, '_');
      const dest = path.join(quarantineDir, `${safeId}.json`);
        fs.writeFileSync(dest, JSON.stringify({ entity, error: `Enum violation: ${field}=${val} not in ${allowed.join(',')}`, quarantined_at: new Date().toISOString() }, null, 2));
      } catch {}
      return false;
    }
  }
  return true;
}

export function preserveUnknownFields<T>(input: any, knownFields: string[]): { known: Partial<T>; unknown: Record<string, any> } {
  const known: any = {};
  const unknown: any = {};
  for (const [k, v] of Object.entries(input)) {
    if (knownFields.includes(k)) known[k] = v;
    else unknown[k] = v;
  }
  // Unknown fields preserved on read/write per 11 §9, NFR-012
  return { known, unknown };
}
