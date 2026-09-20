import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { idempotencyRecords } from '../db/schema.js';
import { AppError } from './errors.js';

export type CommandResult = { status: number; body: unknown };
const KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

const fingerprintOf = (payload: unknown): string => createHash('sha256').update(JSON.stringify(payload ?? null)).digest('hex');

/**
 * Retry-safe commands (API_CONTRACT.md §15.1): the key is bound to actor, endpoint and payload.
 * A repeated key returns the first result; the same key with a different payload is a conflict.
 */
export async function withIdempotency(
  db: Database,
  scope: { actorKey: string; path: string; key: string | undefined; payload: unknown; required?: boolean },
  work: () => Promise<CommandResult>,
): Promise<CommandResult & { replayed: boolean }> {
  if (!scope.key) {
    if (scope.required === false) return { ...(await work()), replayed: false };
    throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Header Idempotency-Key wajib untuk perintah ini.');
  }
  if (!KEY_PATTERN.test(scope.key)) throw new AppError(400, 'IDEMPOTENCY_KEY_INVALID', 'Idempotency-Key tidak valid.');
  const fingerprint = fingerprintOf(scope.payload);
  const [claimed] = await db.insert(idempotencyRecords).values({ actorKey: scope.actorKey, path: scope.path, idempotencyKey: scope.key, fingerprint }).onConflictDoNothing().returning({ id: idempotencyRecords.id });
  if (!claimed) {
    const [existing] = await db.select().from(idempotencyRecords).where(and(eq(idempotencyRecords.actorKey, scope.actorKey), eq(idempotencyRecords.path, scope.path), eq(idempotencyRecords.idempotencyKey, scope.key)));
    if (!existing || existing.fingerprint !== fingerprint) throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key ini sudah dipakai untuk permintaan yang berbeda.');
    if (existing.status !== 'COMPLETED' || existing.responseStatus === null) throw new AppError(409, 'REQUEST_IN_PROGRESS', 'Permintaan yang sama masih diproses. Coba lagi sebentar.');
    return { status: existing.responseStatus, body: existing.response, replayed: true };
  }
  try {
    const result = await work();
    await db.update(idempotencyRecords).set({ status: 'COMPLETED', responseStatus: result.status, response: result.body as object, completedAt: new Date() }).where(eq(idempotencyRecords.id, claimed.id));
    return { ...result, replayed: false };
  } catch (error) {
    // A failed command must stay retryable with the same key.
    await db.delete(idempotencyRecords).where(eq(idempotencyRecords.id, claimed.id));
    throw error;
  }
}
