import type { Database, Transaction } from '../db/client.js';
import { auditLogs } from '../db/schema.js';
import { emit, keys } from '../modules/realtime/hub.js';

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

/**
 * What waits for a decision by the Owner, Admin OPS, HRD or Finance (Cak Ed, 22 Des 2026). Filing and deciding one always writes
 * its audit row, so the signal is raised here, in one place: the menu counts, the bell and the lists of every open staff screen
 * then re-read at once. A new command on one of these records needs nothing extra; a new kind of queue is added to this list and
 * to src/modules/dashboard/queues.ts.
 */
const REVIEWED_RECORDS: ReadonlySet<string> = new Set([
  'driver_application', 'driver_change_request', 'driver_leave', 'staff_application', 'driver_deposit', 'transfer_claim', 'driver_refund_request',
  'driver_monthly_reward', 'voucher_batch', 'merchant_application', 'merchant_banner_submission', 'outlet_submission',
]);
const signalReview = (entry: AuditEntry): void => { if (REVIEWED_RECORDS.has(entry.entityType)) emit('review', [keys.staff]); };

/** Several audit rows in one statement, for bulk operations. Same fields and rules as writeAudit. */
export async function writeAuditBatch(store: Database | Transaction, entries: readonly AuditEntry[]): Promise<void> {
  entries.forEach(signalReview);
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
  signalReview(entry);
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
