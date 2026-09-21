import { and, asc, eq, gt, inArray, lt, lte, sql } from 'drizzle-orm';
import { MessageError, type MessageSender } from '../../adapters/messaging.js';
import type { Database, Transaction } from '../../db/client.js';
import { notificationOutbox } from '../../db/schema.js';

type Store = Database | Transaction;

export type EnqueueInput = {
  kind: string;
  recipient: string;
  body: string;
  /** Unique per event: enqueueing the same event twice sends one message. */
  dedupeKey: string;
  entityType?: string;
  entityId?: string;
  ttlHours?: number;
};

/** Queue a message. Call it inside the transaction that produced the event, so the message exists if and only if the event does. */
export async function enqueueMessage(store: Store, input: EnqueueInput): Promise<boolean> {
  const rows = await store.insert(notificationOutbox).values({
    kind: input.kind, recipient: input.recipient, body: input.body, dedupeKey: input.dedupeKey, entityType: input.entityType ?? null, entityId: input.entityId ?? null,
    expiresAt: new Date(Date.now() + (input.ttlHours ?? 48) * 60 * 60 * 1000),
  }).onConflictDoNothing({ target: notificationOutbox.dedupeKey }).returning({ id: notificationOutbox.id });
  return rows.length > 0;
}

const MAX_ATTEMPTS = 5;
const BACKOFF_MINUTES = [1, 5, 30, 120];
const LEASE_MS = 3 * 60 * 1000;
const KEEP_FAILED_BODY_MS = 7 * 24 * 60 * 60 * 1000;

export type OutboxRun = { sent: number; retrying: number; failed: number; expired: number };

/**
 * One delivery pass. A message is leased (next attempt pushed out) before it is sent, so two workers never send the same one,
 * and a crash mid-send only delays it. `pace` spaces messages out: WhatsApp gateways ban numbers that burst.
 */
export async function runOutboxOnce(db: Database, sender: MessageSender, options: { limit?: number; pace?: () => Promise<void>; now?: Date } = {}): Promise<OutboxRun> {
  const now = options.now ?? new Date();
  const result: OutboxRun = { sent: 0, retrying: 0, failed: 0, expired: 0 };

  const expired = await db.update(notificationOutbox).set({ status: 'EXPIRED', body: '' }).where(and(eq(notificationOutbox.status, 'PENDING'), lte(notificationOutbox.expiresAt, now))).returning({ id: notificationOutbox.id });
  result.expired = expired.length;
  await db.update(notificationOutbox).set({ body: '' }).where(and(eq(notificationOutbox.status, 'FAILED'), sql`${notificationOutbox.body} <> ''`, lt(notificationOutbox.createdAt, new Date(now.getTime() - KEEP_FAILED_BODY_MS))));
  if (!sender.enabled) return result;

  const due = await db.transaction(async (tx) => {
    const rows = await tx.select().from(notificationOutbox).where(and(eq(notificationOutbox.status, 'PENDING'), lte(notificationOutbox.nextAttemptAt, now), gt(notificationOutbox.expiresAt, now)))
      .orderBy(asc(notificationOutbox.createdAt)).limit(options.limit ?? 10).for('update', { skipLocked: true });
    if (rows.length) await tx.update(notificationOutbox).set({ attempts: sql`${notificationOutbox.attempts} + 1`, nextAttemptAt: new Date(now.getTime() + LEASE_MS) }).where(inArray(notificationOutbox.id, rows.map((row) => row.id)));
    return rows.map((row) => ({ ...row, attempts: row.attempts + 1 }));
  });

  for (const [index, message] of due.entries()) {
    if (index > 0 && options.pace) await options.pace();
    try {
      await sender.sendText(message.recipient, message.body);
      await db.update(notificationOutbox).set({ status: 'SENT', sentAt: new Date(), body: '', lastError: null }).where(eq(notificationOutbox.id, message.id));
      result.sent += 1;
    } catch (error) {
      const code = error instanceof MessageError ? error.code : 'PROVIDER_ERROR';
      const reason = (error instanceof Error ? error.message : 'unknown').slice(0, 200);
      const permanent = code === 'INVALID_TARGET' || message.attempts >= MAX_ATTEMPTS;
      if (permanent) {
        await db.update(notificationOutbox).set({ status: 'FAILED', lastError: code + ': ' + reason }).where(eq(notificationOutbox.id, message.id));
        result.failed += 1;
      } else {
        const wait = BACKOFF_MINUTES[Math.min(message.attempts - 1, BACKOFF_MINUTES.length - 1)]!;
        await db.update(notificationOutbox).set({ lastError: code + ': ' + reason, nextAttemptAt: new Date(now.getTime() + wait * 60 * 1000) }).where(eq(notificationOutbox.id, message.id));
        result.retrying += 1;
      }
    }
  }
  return result;
}

const jitter = (min: number, max: number) => new Promise<void>((resolve) => setTimeout(resolve, min + Math.random() * (max - min)));

/** Polls every 5 seconds. Messages go out 2–6 seconds apart, which looks like a person rather than a script to the gateway. */
export function startOutboxWorker(db: Database, source: MessageSender | (() => Promise<MessageSender>), log: { error: (message: string) => void }): () => void {
  if (typeof source !== 'function' && !source.enabled) return () => undefined;
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    // A function source is re-read on every pass, so a token saved in Settings takes effect without a restart.
    Promise.resolve(typeof source === 'function' ? source() : source)
      .then((sender) => (sender.enabled ? runOutboxOnce(db, sender, { pace: () => jitter(2000, 6000) }) : undefined)).catch((error: unknown) => log.error('Outbox pass failed: ' + (error instanceof Error ? error.message : 'unknown'))).finally(() => { busy = false; });
  }, 5000);
  timer.unref();
  return () => clearInterval(timer);
}
