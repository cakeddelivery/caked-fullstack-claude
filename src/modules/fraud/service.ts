import { and, eq, gte, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { driverDeposits, fileAssets } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { distanceMeters } from '../../shared/geo.js';

type Store = Database | Transaction;

/**
 * Basic fraud signals (Cak Ed, 12 Nov 2026). A web or PWA app cannot prove a phone's GPS is real or that a photo was taken just now,
 * because the phone is not under our control and the API can be called directly. What the server can do is refuse what is provably
 * a repeat (the exact same proof image submitted twice) and record everything suspicious as a `fraud.*` row in Log Audit (system source),
 * so the Owner can filter "fraud" and look at it. Flags never block work by themselves, because GPS and cameras have honest failures.
 */

/** How long a payment proof image stays "used": long enough to cover a bank statement dispute. */
export const PROOF_REUSE_DAYS = 90;
/** A fix this far from the previous known position, in this little time, is not a drive. */
export const GPS_JUMP_METERS = 3_000;
export const GPS_JUMP_WINDOW_MS = 15 * 60_000;
/** Completing an order this far from the position the customer shared is flagged. */
export const FAR_FROM_CUSTOMER_METERS = 2_000;
/** A driver who cancels this many orders in 7 days is flagged once a day. */
export const REPEATED_CANCEL_THRESHOLD = 5;
/** The same customer completing this many orders with the same driver in 30 days is flagged "Dicurigai" (poin 23). */
export const REPEATED_PAIR_THRESHOLD = 4;

export type FraudKind =
  | 'PROOF_IMAGE_REUSED' | 'PHOTO_REUSED' | 'GPS_COORDINATES_REPEATED' | 'GPS_ACCURACY_ZERO' | 'GPS_JUMP'
  | 'COMPLETED_FAR_FROM_CUSTOMER' | 'SELF_ORDER' | 'REPEATED_CANCELLATIONS' | 'REPEATED_PAIR' | 'CANCEL_REGION_MISMATCH' | 'PICKUP_REGION_CHANGED';

/** Records one fraud signal in Log Audit. Never throws on the caller's account: a failed flag must not cancel a real action. */
export async function raiseFraudFlag(store: Store, input: { kind: FraudKind; requestId: string; actorId: string | null; entityType: string; entityId: string; driverId?: string | null; details: Record<string, unknown> }): Promise<void> {
  try {
    await writeAudit(store, { correlationId: input.requestId, actorId: input.actorId, source: 'system', action: 'fraud.' + input.kind.toLowerCase(), entityType: input.entityType, entityId: input.entityId, after: { driver_id: input.driverId ?? null, ...input.details } });
  } catch { /* a flag is advisory */ }
}

/** The earlier uploads of exactly this image (same SHA-256), newest first. Rejected top-ups are left out so a driver can resubmit the same proof after a rejection. */
export async function earlierUsesOfImage(store: Store, checksum: string, ownerTypes: readonly string[], except?: { ownerId: string }) {
  const since = new Date(Date.now() - PROOF_REUSE_DAYS * 86_400_000);
  const rows = await store.select({ id: fileAssets.id, ownerType: fileAssets.ownerType, ownerId: fileAssets.ownerId, uploadedBy: fileAssets.uploadedBy, createdAt: fileAssets.createdAt }).from(fileAssets)
    .where(and(eq(fileAssets.checksum, checksum), inArray(fileAssets.ownerType, [...ownerTypes]), isNull(fileAssets.deletedAt), gte(fileAssets.createdAt, since), except ? ne(fileAssets.ownerId, except.ownerId) : undefined))
    .orderBy(sql`${fileAssets.createdAt} desc`).limit(5);
  if (!rows.length) return rows;
  const rejected = await store.select({ id: driverDeposits.id }).from(driverDeposits).where(and(inArray(driverDeposits.id, rows.filter((row) => row.ownerType === 'DRIVER_DEPOSIT' && row.ownerId).map((row) => row.ownerId!)), eq(driverDeposits.status, 'REJECTED')));
  const rejectedIds = new Set(rejected.map((row) => row.id));
  return rows.filter((row) => !(row.ownerType === 'DRIVER_DEPOSIT' && row.ownerId && rejectedIds.has(row.ownerId)));
}

/** Top-up proofs: the exact same image already submitted (and not rejected) is refused. */
export async function assertDepositProofIsNew(store: Store, checksum: string, driverId: string, requestId: string, actorId: string | null): Promise<void> {
  const used = await earlierUsesOfImage(store, checksum, ['DRIVER_DEPOSIT']);
  if (!used.length) return;
  await raiseFraudFlag(store, { kind: 'PROOF_IMAGE_REUSED', requestId, actorId, entityType: 'driver', entityId: driverId, driverId, details: { context: 'top-up', earlier_file_ids: used.map((row) => row.id), earlier_owner_ids: used.map((row) => row.ownerId) } });
  throw new AppError(409, 'PROOF_ALREADY_USED', 'Foto bukti ini sudah pernah dipakai untuk top-up. Gunakan bukti transfer yang baru.');
}

/** An image already seen under another record (a different order, another day's attendance): recorded, not blocked. */
export async function flagReusedPhoto(store: Store, input: { checksum: string; ownerTypes: readonly string[]; exceptOwnerId: string; requestId: string; actorId: string | null; entityType: string; entityId: string; driverId: string | null; context: string }): Promise<void> {
  const used = await earlierUsesOfImage(store, input.checksum, input.ownerTypes, { ownerId: input.exceptOwnerId });
  if (!used.length) return;
  await raiseFraudFlag(store, { kind: 'PHOTO_REUSED', requestId: input.requestId, actorId: input.actorId, entityType: input.entityType, entityId: input.entityId, driverId: input.driverId, details: { context: input.context, earlier_file_ids: used.map((row) => row.id), earlier_owner_ids: used.map((row) => row.ownerId), same_uploader: used.every((row) => row.uploadedBy === input.actorId) } });
}

/** Signs of a faked GPS position at check-in/out: coordinates repeated to the 6th decimal (real GPS drifts), accuracy of exactly 0, or a jump from the last ping. */
export function gpsSignals(input: { latitude?: number | undefined; longitude?: number | undefined; accuracy_m?: number | undefined }, previous: { latitude: string | null; longitude: string | null }[], lastPing: { latitude: string; longitude: string; recordedAt: Date } | null, now = new Date()): { kind: FraudKind; details: Record<string, unknown> }[] {
  const signals: { kind: FraudKind; details: Record<string, unknown> }[] = [];
  if (input.latitude === undefined || input.longitude === undefined) return signals;
  const lat = input.latitude.toFixed(6);
  const lng = input.longitude.toFixed(6);
  if (input.accuracy_m !== undefined && input.accuracy_m === 0) signals.push({ kind: 'GPS_ACCURACY_ZERO', details: { accuracy_m: 0 } });
  const repeats = previous.filter((row) => row.latitude === lat && row.longitude === lng).length;
  if (repeats > 0) signals.push({ kind: 'GPS_COORDINATES_REPEATED', details: { latitude: lat, longitude: lng, earlier_matches: repeats } });
  if (lastPing && now.getTime() - lastPing.recordedAt.getTime() <= GPS_JUMP_WINDOW_MS) {
    const distance = Math.round(distanceMeters({ lat: input.latitude, lng: input.longitude }, { lat: Number(lastPing.latitude), lng: Number(lastPing.longitude) }));
    if (distance > GPS_JUMP_METERS) signals.push({ kind: 'GPS_JUMP', details: { distance_m: distance, seconds_since_ping: Math.round((now.getTime() - lastPing.recordedAt.getTime()) / 1000) } });
  }
  return signals;
}
