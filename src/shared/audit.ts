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

/** Audit rows are written inside the same transaction as the change they describe (AGENTS.md §8.3). */
export function writeAudit(store: Database | Transaction, entry: AuditEntry) {
  const source = entry.source ?? 'human';
  return store.insert(auditLogs).values({
    actorType: source === 'system' ? 'SYSTEM' : entry.actorId ? 'USER' : 'ANONYMOUS',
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
