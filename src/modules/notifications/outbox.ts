import { and, asc, eq, gt, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import { disabledSender, MessageError, type MessageAttachment, type MessageSender } from '../../adapters/messaging.js';
import { PushGone, type PushPayload, type PushSender } from '../../adapters/push.js';
import type { Database, Transaction } from '../../db/client.js';
import { fileAssets, notificationOutbox, pushSubscriptions, users } from '../../db/schema.js';
import type { FileStorage } from '../../adapters/storage.js';

type Store = Database | Transaction;

export type EnqueueInput = {
  kind: string;
  /** WhatsApp: a phone number. Push: 'user:<uuid>' or 'order:<uuid>' — see channel. */
  recipient: string;
  channel?: 'WHATSAPP' | 'PUSH';
  body: string;
  /** Unique per event: enqueueing the same event twice sends one message. */
  dedupeKey: string;
  entityType?: string;
  entityId?: string;
  ttlHours?: number;
  /** WhatsApp only: a file_assets picture sent with the text. */
  attachmentAssetId?: string;
};

/** Queue a message. Call it inside the transaction that produced the event, so the message exists if and only if the event does. */
export async function enqueueMessage(store: Store, input: EnqueueInput): Promise<boolean> {
  const rows = await store.insert(notificationOutbox).values({
    kind: input.kind, recipient: input.recipient, channel: input.channel ?? 'WHATSAPP', body: input.body, dedupeKey: input.dedupeKey, entityType: input.entityType ?? null, entityId: input.entityId ?? null, attachmentAssetId: input.attachmentAssetId ?? null,
    expiresAt: new Date(Date.now() + (input.ttlHours ?? 48) * 60 * 60 * 1000),
  }).onConflictDoNothing({ target: notificationOutbox.dedupeKey }).returning({ id: notificationOutbox.id });
  // A push is not paced like WhatsApp, so do not make the phone wait for the next 5 second pass. The short delay lets the caller's transaction commit.
  if (rows.length > 0 && (input.channel ?? 'WHATSAPP') === 'PUSH') kickPush?.();
  return rows.length > 0;
}

let kickPush: (() => void) | null = null;

/**
 * Jalur cadangan WhatsApp (Cak Ed, 12 Nov 2026): when a WhatsApp message to a staff or driver account fails for good (Fonnte disconnected, number not on WhatsApp),
 * the same news goes out as a push to that account, so an urgent notice is not lost silently. Nothing happens for a customer number or an account without push,
 * and codes or security notices (OTP, step-up) are never copied to another channel.
 */
async function fallbackToPush(db: Database, message: { id: string; kind: string; recipient: string; body: string; entityType: string | null; entityId: string | null }): Promise<boolean> {
  if (/OTP|STEP_UP|PIN/.test(message.kind) || !message.body) return false;
  const [user] = await db.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, message.recipient), isNull(users.deletedAt))).limit(1);
  if (!user) return false;
  const [sub] = await db.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(and(eq(pushSubscriptions.ownerType, 'USER'), eq(pushSubscriptions.ownerId, user.id), isNull(pushSubscriptions.revokedAt))).limit(1);
  if (!sub) return false;
  const text = message.body.replace(/\s+/g, ' ').trim();
  return enqueueMessage(db, {
    kind: message.kind, recipient: 'user:' + user.id, channel: 'PUSH', dedupeKey: 'wa-fallback:' + message.id, ttlHours: 24,
    ...(message.entityType ? { entityType: message.entityType } : {}), ...(message.entityId ? { entityId: message.entityId } : {}),
    body: JSON.stringify({ title: 'Pesan WhatsApp Tidak Terkirim', body: text.length > 160 ? text.slice(0, 157) + '...' : text, url: '/' }),
  });
}

const MAX_ATTEMPTS = 5;
/** From this attempt on the picture is dropped and only the text goes out, so a picture the gateway keeps refusing cannot block the notice. */
const TEXT_ONLY_FROM_ATTEMPT = 4;

async function loadAttachment(db: Database, storage: FileStorage | undefined, message: { attachmentAssetId: string | null; attempts: number }): Promise<MessageAttachment | undefined> {
  if (!message.attachmentAssetId || !storage || message.attempts >= TEXT_ONLY_FROM_ATTEMPT) return undefined;
  try {
    const [asset] = await db.select({ objectKey: fileAssets.objectKey, mimeType: fileAssets.mimeType }).from(fileAssets).where(and(eq(fileAssets.id, message.attachmentAssetId), isNull(fileAssets.deletedAt)));
    if (!asset) return undefined;
    return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType, filename: 'bukti-transfer.' + (asset.mimeType === 'image/png' ? 'png' : 'jpg') };
  } catch { return undefined; }
}
const BACKOFF_MINUTES = [1, 5, 30, 120];
const LEASE_MS = 3 * 60 * 1000;
const KEEP_FAILED_BODY_MS = 7 * 24 * 60 * 60 * 1000;

export type OutboxRun = { sent: number; retrying: number; failed: number; expired: number };

/** Fans a PUSH row's body out to every live subscription for its 'user:<id>' / 'order:<id>' recipient, revoking any that answer 404/410. */
async function sendPush(db: Database, pushSender: PushSender, recipient: string, body: string): Promise<void> {
  const [prefix, id] = recipient.split(':');
  const ownerType = prefix === 'user' ? 'USER' : 'ORDER';
  const subs = await db.select().from(pushSubscriptions).where(and(eq(pushSubscriptions.ownerType, ownerType), eq(pushSubscriptions.ownerId, id ?? ''), isNull(pushSubscriptions.revokedAt)));
  if (!subs.length) throw new PushGone('Tidak ada subscription aktif untuk ' + recipient + '.');
  const payload = JSON.parse(body) as PushPayload;
  let delivered = false;
  for (const sub of subs) {
    try {
      await pushSender.send(sub, payload);
      delivered = true;
    } catch (error) {
      if (error instanceof PushGone) await db.update(pushSubscriptions).set({ revokedAt: new Date() }).where(eq(pushSubscriptions.id, sub.id));
    }
  }
  if (!delivered) throw new Error('Semua subscription push gagal dikirim.');
}

/**
 * One delivery pass. A message is leased (next attempt pushed out) before it is sent, so two workers never send the same one,
 * and a crash mid-send only delays it. `pace` spaces WhatsApp messages out: gateways ban numbers that burst. Push has no such limit.
 */
export async function runOutboxOnce(db: Database, sender: MessageSender, pushSender: PushSender, options: { limit?: number; pace?: () => Promise<void>; now?: Date; only?: 'PUSH'; storage?: FileStorage } = {}): Promise<OutboxRun> {
  const now = options.now ?? new Date();
  const result: OutboxRun = { sent: 0, retrying: 0, failed: 0, expired: 0 };

  const expired = await db.update(notificationOutbox).set({ status: 'EXPIRED', body: '' }).where(and(eq(notificationOutbox.status, 'PENDING'), lte(notificationOutbox.expiresAt, now))).returning({ id: notificationOutbox.id });
  result.expired = expired.length;
  await db.update(notificationOutbox).set({ body: '' }).where(and(eq(notificationOutbox.status, 'FAILED'), sql`${notificationOutbox.body} <> ''`, lt(notificationOutbox.createdAt, new Date(now.getTime() - KEEP_FAILED_BODY_MS))));

  const channels: ('WHATSAPP' | 'PUSH')[] = [];
  if (sender.enabled && options.only !== 'PUSH') channels.push('WHATSAPP');
  if (pushSender.enabled) channels.push('PUSH');
  if (!channels.length) return result;

  const due = await db.transaction(async (tx) => {
    const rows = await tx.select().from(notificationOutbox).where(and(eq(notificationOutbox.status, 'PENDING'), lte(notificationOutbox.nextAttemptAt, now), gt(notificationOutbox.expiresAt, now), inArray(notificationOutbox.channel, channels)))
      .orderBy(asc(notificationOutbox.createdAt)).limit(options.limit ?? 10).for('update', { skipLocked: true });
    if (rows.length) await tx.update(notificationOutbox).set({ attempts: sql`${notificationOutbox.attempts} + 1`, nextAttemptAt: new Date(now.getTime() + LEASE_MS) }).where(inArray(notificationOutbox.id, rows.map((row) => row.id)));
    return rows.map((row) => ({ ...row, attempts: row.attempts + 1 }));
  });

  for (const [index, message] of due.entries()) {
    if (index > 0 && message.channel === 'WHATSAPP' && options.pace) await options.pace();
    try {
      if (message.channel === 'PUSH') await sendPush(db, pushSender, message.recipient, message.body);
      else await sender.sendText(message.recipient, message.body, await loadAttachment(db, options.storage, message));
      await db.update(notificationOutbox).set({ status: 'SENT', sentAt: new Date(), body: '', lastError: null }).where(eq(notificationOutbox.id, message.id));
      result.sent += 1;
    } catch (error) {
      const code = error instanceof MessageError ? error.code : error instanceof PushGone ? 'PUSH_GONE' : 'PROVIDER_ERROR';
      const reason = (error instanceof Error ? error.message : 'unknown').slice(0, 200);
      const permanent = code === 'INVALID_TARGET' || code === 'PUSH_GONE' || message.attempts >= MAX_ATTEMPTS;
      if (permanent) {
        await db.update(notificationOutbox).set({ status: 'FAILED', lastError: code + ': ' + reason }).where(eq(notificationOutbox.id, message.id));
        result.failed += 1;
        if (message.channel === 'WHATSAPP') await fallbackToPush(db, message).catch(() => false);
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

/** Polls every 5 seconds. WhatsApp messages go out 2–6 seconds apart, which looks like a person rather than a script to the gateway; push has no such pacing need. */
export function startOutboxWorker(db: Database, source: MessageSender | (() => Promise<MessageSender>), pushSource: PushSender | (() => Promise<PushSender>), log: { error: (message: string) => void }, storage?: FileStorage): () => void {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    // A function source is re-read on every pass, so a token saved in Settings takes effect without a restart.
    Promise.all([Promise.resolve(typeof source === 'function' ? source() : source), Promise.resolve(typeof pushSource === 'function' ? pushSource() : pushSource)])
      .then(([sender, pushSender]) => runOutboxOnce(db, sender, pushSender, { pace: () => jitter(2000, 6000), ...(storage ? { storage } : {}) }))
      .catch((error: unknown) => log.error('Outbox pass failed: ' + (error instanceof Error ? error.message : 'unknown'))).finally(() => { busy = false; });
  }, 5000);
  timer.unref();
  // Push-only pass, started a moment after a push is queued (see enqueueMessage). Leasing (skipLocked) keeps it from clashing with the 5 second pass.
  let pushBusy = false;
  let pushScheduled = false;
  let lateScheduled = false;
  const pushPass = (): void => {
    if (pushBusy) return;
    pushBusy = true;
    Promise.resolve(typeof pushSource === 'function' ? pushSource() : pushSource)
      .then(async (pushSender) => {
        // A broadcast to every driver queues hundreds of pushes at once: keep going until the queue is empty (bounded).
        for (let round = 0; round < 10; round += 1) { const run = await runOutboxOnce(db, disabledSender, pushSender, { only: 'PUSH', limit: 100 }); if (run.sent + run.retrying + run.failed < 100) break; }
      })
      .catch((error: unknown) => log.error('Push pass failed: ' + (error instanceof Error ? error.message : 'unknown'))).finally(() => { pushBusy = false; });
  };
  kickPush = () => {
    if (!pushScheduled) { pushScheduled = true; setTimeout(() => { pushScheduled = false; pushPass(); }, 300).unref(); }
    // The first pass can run before a long caller transaction has committed; one more a little later picks up what it missed.
    if (!lateScheduled) { lateScheduled = true; setTimeout(() => { lateScheduled = false; pushPass(); }, 3000).unref(); }
  };
  return () => { clearInterval(timer); kickPush = null; };
}
