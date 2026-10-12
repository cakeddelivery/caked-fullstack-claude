import type { Database, Transaction } from '../db/client.js';
import { auditLogs } from '../db/schema.js';

export type AuditEntry = {
  correlationId: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
  source?: 'human' | 'system' | 'ai';
};

/** Several audit rows in one statement, for bulk operations. Same fields and rules as writeAudit. */
export async function writeAuditBatch(store: Database | Transaction, entries: readonly AuditEntry[]): Promise<void> {
  for (let start = 0; start < entries.length; start += 500) {
    await store.insert(auditLogs).values(entries.slice(start, start + 500).map((entry) => {
      const source = entry.source ?? 'human';
      return {
        actorType: source === 'system' ? 'SYSTEM' : source === 'ai' ? 'AI' : entry.actorId ? 'USER' : 'ANONYMOUS', actorId: entry.actorId, source, action: entry.action, entityType: entry.entityType, entityId: entry.entityId,
        beforeData: entry.before ?? null, afterData: entry.after ?? null, metadata: entry.metadata ?? {}, correlationId: entry.correlationId,
      };
    }));
  }
}

/** Audit rows are written inside the same transaction as the change they describe (AGENTS.md §8.3). */
export function writeAudit(store: Database | Transaction, entry: AuditEntry) {
  const source = entry.source ?? 'human';
  return store.insert(auditLogs).values({
    actorType: source === 'system' ? 'SYSTEM' : source === 'ai' ? 'AI' : entry.actorId ? 'USER' : 'ANONYMOUS',
    actorId: entry.actorId,
    source,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    beforeData: entry.before ?? null,
    afterData: entry.after ?? null,
    metadata: entry.metadata ?? {},
    correlationId: entry.correlationId,
  });
}
