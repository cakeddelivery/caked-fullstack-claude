import { emit, keys } from '../realtime/hub.js';
import { randomUUID } from 'node:crypto';
import { alias } from 'drizzle-orm/pg-core';
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, notInArray, or, sql } from 'drizzle-orm';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { areas, driverAttendance, driverDocuments, driverLocations, driverRefundRequests, drivers, driverStatusEvents, driverVehicles, fileAssets, geofenceConfigs, orders, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { flagReusedPhoto, gpsSignals, raiseFraudFlag } from '../fraud/service.js';
import { distanceMeters } from '../../shared/geo.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { countRows, decodeCursor, pageOf, pageOffset, withStats } from '../../shared/pagination.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { assertBalanceAllowsWork } from '../finance/ledger.js';
import { minOnBidBalance } from '../finance/min-balance.js';
import { requireOwnDriver } from './access.js';
import { isOperationalDriver, OPERATIONAL_DRIVER_STATUSES } from './status.js';

export type BidStatus = 'OFF_BID' | 'ON_BID' | 'BREAK';
type Source = 'DRIVER' | 'ADMIN' | 'SYSTEM';
type DriverRow = typeof drivers.$inferSelect;

/** OFF BID -> ON BID needs today's check-in. BREAK is no longer a driver choice (Cak Ed, 29 Nov 2026); only the system sets it when saldo falls below the minimum. */
const TRANSITIONS: Record<BidStatus, readonly BidStatus[]> = { OFF_BID: ['ON_BID'], ON_BID: ['BREAK', 'OFF_BID'], BREAK: ['ON_BID', 'OFF_BID'] };

/** `outsideArea`: an ON BID driver with no order who is outside the area geofence is not waiting in the queue, so stays ON PROGRESS (Owner, poin 26). */
export const operationalState = (bid: BidStatus, activeOrders: number, outsideArea = false): 'STAY' | 'ON_PROGRESS' | 'BREAK' | null =>
  bid === 'OFF_BID' ? null : bid === 'BREAK' ? 'BREAK' : activeOrders > 0 || outsideArea ? 'ON_PROGRESS' : 'STAY';

/** True only when the area has an active geofence AND the driver's latest reported position is beyond its radius; no fence or no position counts as inside. */
export async function isOutsideGeofence(tx: Transaction | Database, driver: Pick<DriverRow, 'id' | 'areaId'>): Promise<boolean> {
  const [fence] = await tx.select().from(geofenceConfigs).where(and(eq(geofenceConfigs.areaId, driver.areaId), eq(geofenceConfigs.status, 'ACTIVE'), isNull(geofenceConfigs.deletedAt)));
  if (!fence) return false;
  const [position] = await tx.select({ latitude: driverLocations.latitude, longitude: driverLocations.longitude }).from(driverLocations).where(eq(driverLocations.driverId, driver.id));
  if (!position) return false;
  return distanceMeters({ lat: Number(position.latitude), lng: Number(position.longitude) }, { lat: Number(fence.latitude), lng: Number(fence.longitude) }) > fence.radiusM;
}

type PhonePosition = { latitude?: number | undefined; longitude?: number | undefined; accuracy_m?: number | undefined };
/** A report less precise than this says nothing about where a driver is (precise location switched off), so it is refused everywhere. */
export const MAX_ACCURACY_M = 1_500;
/** Cak Ed, 22 Des 2026: absen masuk and ON BID are forbidden while the phone's GPS is off. The browser's permission alone proves nothing, so the position itself is required. */
export function requireGps(position: PhonePosition): { latitude: number; longitude: number; accuracyM: number | null } {
  if (position.latitude === undefined || position.longitude === undefined) throw new AppError(422, 'GPS_REQUIRED', 'GPS HP belum menyala. Nyalakan Lokasi di HP, muat ulang aplikasi, lalu coba lagi.');
  if (position.accuracy_m !== undefined && position.accuracy_m > MAX_ACCURACY_M) throw new AppError(422, 'GPS_INACCURATE', 'Lokasi HP kurang akurat (±' + Math.round(position.accuracy_m) + ' m). Nyalakan Lokasi Akurat di HP lalu coba lagi.', { accuracy_m: Math.round(position.accuracy_m), max_accuracy_m: MAX_ACCURACY_M });
  return { latitude: position.latitude, longitude: position.longitude, accuracyM: position.accuracy_m === undefined ? null : Math.round(position.accuracy_m) };
}

/** GPS switched off after ON BID (Cak Ed, 22 and 24 Des 2026): the driver keeps the status, the queue place and the running orders, but gets no new order and moves no progress until a position arrives again. */
export function assertGpsOn(driver: Pick<DriverRow, 'gpsOffAt'>, blocked = 'menerima atau membuat order'): void {
  if (driver.gpsOffAt) throw new AppError(422, 'GPS_OFF', 'GPS HP mati. Nyalakan Lokasi di HP dulu untuk ' + blocked + '.', { gps_off_since: driver.gpsOffAt });
}

/** Extension point: settlement and balance rules (M6) add their own blocks here. */
export async function assertCanGoOnBid(tx: Transaction | Database, driver: DriverRow, today: string, _source: Source): Promise<void> {
  if (!isOperationalDriver(driver.status) || driver.verificationStatus !== 'VERIFIED') throw new AppError(403, 'DRIVER_NOT_ACTIVE', 'ON BID hanya tersedia untuk akun driver yang aktif dan terverifikasi.');
  const [checkIn] = await tx.select({ id: driverAttendance.id }).from(driverAttendance)
    .where(and(eq(driverAttendance.driverId, driver.id), eq(driverAttendance.businessDate, today), eq(driverAttendance.attendanceType, 'CHECK_IN')));
  if (!checkIn) throw new AppError(422, 'ATTENDANCE_REQUIRED', 'Absen masuk hari ini diperlukan sebelum ON BID.');
  // Cak Ed, 29 Nov 2026: a driver who went OFF BID may go ON BID again the same day (the 4 Okt once-per-day limit and the driver's own BREAK are gone).
  // Resign (Owner, 12 Okt 2026): while the request waits for Finance the driver stays OFF BID; cancelling it is the way back to work.
  const [resigning] = await tx.select({ id: driverRefundRequests.id }).from(driverRefundRequests).where(and(eq(driverRefundRequests.driverId, driver.id), eq(driverRefundRequests.status, 'SUBMITTED'))).limit(1);
  if (resigning) throw new AppError(422, 'REFUND_PENDING', 'Pengajuan resign masih diproses. Batalkan dulu pengajuannya di Saldo sebelum ON BID.');
  await assertBalanceAllowsWork(tx, driver.id);
}

/** Single writer for BID state so every path (driver, attendance, admin, night close) leaves the same trail. */
export async function applyBidStatus(tx: Transaction, driverId: string, to: BidStatus, context: { source: Source; actorId: string | null; requestId: string; reason?: string | null }) {
  const [driver] = await tx.select().from(drivers).where(and(eq(drivers.id, driverId), isNull(drivers.deletedAt))).for('update');
  if (!driver) throw new AppError(404, 'NOT_FOUND', 'Driver tidak ditemukan.');
  const from = driver.bidStatus as BidStatus;
  if (from === to) return { driver, changed: false as const };
  if (!TRANSITIONS[from].includes(to)) throw new AppError(422, 'DRIVER_INVALID_STATE', 'Status ' + from + ' tidak dapat langsung menjadi ' + to + '.', { current_status: from, allowed: TRANSITIONS[from] });
  // Owner, 20 Okt 2026: a driver finishes every order before going OFF BID; only the admin and the 23:59 close may override.
  if (to === 'OFF_BID' && context.source === 'DRIVER' && driver.currentActiveOrderCount > 0) throw new AppError(422, 'DRIVER_HAS_ACTIVE_ORDERS', 'Selesaikan semua order terlebih dahulu sebelum OFF BID.', { active_orders: driver.currentActiveOrderCount });
  if (to === 'ON_BID') await assertCanGoOnBid(tx, driver, businessDate(), context.source);
  const now = new Date();
  const state = operationalState(to, driver.currentActiveOrderCount, to === 'ON_BID' && driver.currentActiveOrderCount === 0 && await isOutsideGeofence(tx, driver));
  // The FIFO queue starts the moment a driver becomes STAY and keeps its place while STAY.
  const staySince = state === 'STAY' ? (driver.currentOperationalState === 'STAY' ? driver.staySince ?? now : now) : null;
  const [updated] = await tx.update(drivers).set({ bidStatus: to, currentOperationalState: state, staySince, updatedAt: now, ...(to === 'ON_BID' ? { lastOnlineAt: now } : {}), ...(to === 'OFF_BID' ? { gpsOffAt: null } : {}) }).where(eq(drivers.id, driverId)).returning();
  if (to === 'OFF_BID') {
    // Nobody is tracked while OFF BID: the last known position is erased, not archived.
    await tx.delete(driverLocations).where(eq(driverLocations.driverId, driverId));
    // Going OFF BID is what ends the shift now (no separate manual "absen pulang" step) — record the
    // check-out automatically, once, only for a driver who actually checked in today.
    const today = businessDate();
    const todays = await tx.select({ type: driverAttendance.attendanceType }).from(driverAttendance).where(and(eq(driverAttendance.driverId, driverId), eq(driverAttendance.businessDate, today)));
    if (todays.some((row) => row.type === 'CHECK_IN') && !todays.some((row) => row.type === 'CHECK_OUT')) {
      await tx.insert(driverAttendance).values({ driverId, attendanceType: 'CHECK_OUT', businessDate: today, geofenceStatus: 'DISABLED' });
    } else if (todays.some((row) => row.type === 'CHECK_OUT')) {
      // A second OFF BID the same day: move the automatic (photo-less) check-out to the latest OFF BID; a check-out with a photo is kept as submitted.
      await tx.update(driverAttendance).set({ occurredAt: now }).where(and(eq(driverAttendance.driverId, driverId), eq(driverAttendance.businessDate, today), eq(driverAttendance.attendanceType, 'CHECK_OUT'), isNull(driverAttendance.photoAssetId)));
    }
  }
  emit('queue', [keys.area(updated!.areaId), keys.driver(driverId), keys.staff]);
  await tx.insert(driverStatusEvents).values({ driverId, fromState: from, toState: to, reason: context.reason ?? null, source: context.source, actorId: context.actorId, occurredAt: now });
  await writeAudit(tx, { correlationId: context.requestId, actorId: context.actorId, source: context.source === 'SYSTEM' ? 'system' : 'human', action: 'driver.bid_status_changed', entityType: 'driver', entityId: driverId, before: { bid_status: from }, after: { bid_status: to } });
  return { driver: updated!, changed: true as const };
}

/** Recomputes the active order count and STAY / ON PROGRESS after any order change. Order counts come from orders, never from a client. */
export async function syncDriverState(tx: Transaction, driverId: string): Promise<void> {
  const [driver] = await tx.select().from(drivers).where(eq(drivers.id, driverId)).for('update');
  if (!driver) return;
  emit('orders', [keys.driver(driverId), keys.staff]);
  const [row] = await tx.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(or(eq(orders.assignedDriverId, driverId), eq(orders.boncenganDriverId, driverId)), notInArray(orders.status, ['COMPLETED', 'CANCELLED', 'FAILED'])));
  const active = row?.total ?? 0;
  const now = new Date();
  const state = operationalState(driver.bidStatus as BidStatus, active, driver.bidStatus === 'ON_BID' && active === 0 && await isOutsideGeofence(tx, driver));
  if (active === driver.currentActiveOrderCount && state === driver.currentOperationalState) return;
  const staySince = state === 'STAY' ? (driver.currentOperationalState === 'STAY' ? driver.staySince ?? now : now) : null;
  await tx.update(drivers).set({ currentActiveOrderCount: active, currentOperationalState: state, staySince, updatedAt: now }).where(eq(drivers.id, driverId));
  emit('queue', [keys.area(driver.areaId), keys.driver(driverId), keys.staff]);
}

export type DriverOperations = ReturnType<typeof createDriverOperations>;

export function createDriverOperations(db: Database, storage: FileStorage) {
  const requireOwn = (principal: Principal, permission: 'drivers.status.update.own' | 'drivers.attendance.submit.own' | 'drivers.profile.read.own') => requireOwnDriver(db, principal, permission);

  async function geofenceFor(store: Database | Transaction, areaId: string) {
    const [config] = await store.select().from(geofenceConfigs).where(and(eq(geofenceConfigs.areaId, areaId), eq(geofenceConfigs.status, 'ACTIVE'), isNull(geofenceConfigs.deletedAt)));
    return config ?? null;
  }

  function evaluate(config: Awaited<ReturnType<typeof geofenceFor>>, latitude?: number, longitude?: number) {
    if (!config) return { status: 'DISABLED' as const, distance: null };
    if (latitude === undefined || longitude === undefined) return { status: 'UNKNOWN' as const, distance: null };
    const distance = distanceMeters({ lat: latitude, lng: longitude }, { lat: Number(config.latitude), lng: Number(config.longitude) });
    return { status: distance <= config.radiusM ? ('INSIDE' as const) : ('OUTSIDE' as const), distance };
  }

  const attendanceView = (row: typeof driverAttendance.$inferSelect) => ({
    id: row.id, type: row.attendanceType, business_date: row.businessDate, occurred_at: row.occurredAt, photo_file_id: row.photoAssetId, latitude: row.latitude, longitude: row.longitude,
    accuracy_m: row.accuracyM, location_note: row.locationNote, geofence_status: row.geofenceStatus, distance_m: row.distanceM, dresscode_purple_percent: row.dresscodePurplePercent,
  });

  return {
    /** Everything the driver Beranda needs in one read. Order and reward figures join in with their modules. */
    /** Antrian Stay in the driver's own area, first come first served. Shows at most five rows centred on the caller's place,
     * with names only (no driver codes), so another driver's details never leave this list (Owner, 5 Okt 2026). */
    async stayQueue(principal: Principal) {
      const { driver } = await requireOwn(principal, 'drivers.profile.read.own');
      const waiting = await db.select({ id: drivers.id, name: users.displayName, username: drivers.username }).from(drivers).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(eq(drivers.areaId, driver.areaId), inArray(drivers.status, [...OPERATIONAL_DRIVER_STATUSES]), isNull(drivers.deletedAt), eq(drivers.currentOperationalState, 'STAY'), eq(drivers.bidStatus, 'ON_BID')))
        .orderBy(drivers.staySince, drivers.id);
      const total = waiting.length;
      const mine = waiting.findIndex((row) => row.id === driver.id);
      // Five rows: when the caller is at place p, show p-2 .. p+2 (kept inside the queue); otherwise the first five.
      const start = mine < 0 ? 1 : Math.max(1, Math.min(mine + 1 - 2, total - 4));
      const rows = waiting.slice(start - 1, start - 1 + 5).map((row, index) => ({ position: start + index, name: row.username || row.name, is_me: row.id === driver.id }));
      return { total, my_position: mine < 0 ? null : mine + 1, rows };
    },

    async home(principal: Principal) {
      const { driver } = await requireOwn(principal, 'drivers.profile.read.own');
      const today = businessDate();
      // Seven independent reads, issued together (perf, 12 Nov 2026) instead of one after another.
      const [[identity], [vehicle], [selfie], todays, config, [done], minimum] = await Promise.all([
        db.select({ full_name: users.displayName, area_name: areas.name }).from(users).innerJoin(areas, eq(areas.id, driver.areaId)).where(eq(users.id, driver.userId)),
        db.select({ brand_model: driverVehicles.brandModel, plate_number: driverVehicles.plateNumber, manufacture_year: driverVehicles.manufactureYear }).from(driverVehicles).where(eq(driverVehicles.driverId, driver.id)).limit(1),
        db.select({ file_id: driverDocuments.fileAssetId }).from(driverDocuments).where(and(eq(driverDocuments.driverId, driver.id), eq(driverDocuments.docType, 'SELFIE'))).limit(1),
        db.select().from(driverAttendance).where(and(eq(driverAttendance.driverId, driver.id), eq(driverAttendance.businessDate, today))),
        geofenceFor(db, driver.areaId),
        db.select({ total: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.assignedDriverId, driver.id), eq(orders.status, 'COMPLETED'))),
        minOnBidBalance(db),
      ]);
      const summary = driver.ratingSummary as { average: number; count: number } | null;
      const checkIn = todays.find((row) => row.attendanceType === 'CHECK_IN');
      const checkOut = todays.find((row) => row.attendanceType === 'CHECK_OUT');
      return {
        driver: {
          id: driver.id, driver_code: driver.driverCode, full_name: identity?.full_name ?? '', area_name: identity?.area_name ?? '', status: driver.status, verification_status: driver.verificationStatus,
          bid_status: driver.bidStatus, operational_state: driver.currentOperationalState, active_order_count: driver.currentActiveOrderCount, vehicle: vehicle ?? null, avatar_file_id: selfie?.file_id ?? null,
          balance: driver.balanceAmount, gacor: driver.gacorSince !== null, data_collector: driver.dataCollector, completed_order_count: done?.total ?? 0, rating: summary && summary.count > 0 ? summary.average : null, rating_count: summary?.count ?? 0,
        },
        business_date: today,
        min_on_bid_balance: minimum,
        attendance: { checked_in: Boolean(checkIn), checked_out: Boolean(checkOut), check_in_at: checkIn?.occurredAt ?? null, check_out_at: checkOut?.occurredAt ?? null },
        geofence: config ? { name: config.name, latitude: config.latitude, longitude: config.longitude, radius_m: config.radiusM, enforced: config.enforced } : null,
      };
    },

    async changeStatus(principal: Principal, input: { bid_status: BidStatus; reason?: string | undefined } & PhonePosition, requestId: string) {
      const { actor, driver } = await requireOwn(principal, 'drivers.status.update.own');
      const gps = input.bid_status === 'ON_BID' ? requireGps(input) : null;
      return db.transaction(async (tx) => {
        // Stored first, so the queue rule below (inside or outside the area) already works with where the driver is now.
        if (gps) {
          const position = { latitude: gps.latitude.toFixed(6), longitude: gps.longitude.toFixed(6), accuracyM: gps.accuracyM, recordedAt: new Date() };
          await tx.insert(driverLocations).values({ driverId: driver.id, ...position }).onConflictDoUpdate({ target: driverLocations.driverId, set: position });
          await tx.update(drivers).set({ gpsOffAt: null }).where(and(eq(drivers.id, driver.id), isNotNull(drivers.gpsOffAt)));
        }
        if (gps) emit('location', [keys.staff]);
        const result = await applyBidStatus(tx, driver.id, input.bid_status, { source: 'DRIVER', actorId: actor.user.id, requestId, reason: input.reason ?? null });
        return { bid_status: result.driver.bidStatus, operational_state: result.driver.currentOperationalState, changed: result.changed };
      });
    },

    async submitAttendance(principal: Principal, input: { type: 'CHECK_IN' | 'CHECK_OUT'; photo: string; latitude?: number | undefined; longitude?: number | undefined; accuracy_m?: number | undefined; location_note?: string | undefined; dresscode_purple_percent?: number | undefined }, requestId: string) {
      const { actor, driver } = await requireOwn(principal, 'drivers.attendance.submit.own');
      const image = decodeImageDataUrl(input.photo, 'photo');
      // Uploaded before the transaction opens (perf audit, 13 Okt 2026): this is the worst of the 15 call sites
      // found — the transaction below already takes for('update') on the driver row before reaching this point,
      // so the old code held that row lock across an R2 network call too, on every driver check-in/check-out
      // (often in bursts: everyone checking in the same morning window, or everyone forced OFF BID at close).
      const stored = await storage.put(image.bytes, image.extension, 'attendance');
      const today = businessDate();
      return db.transaction(async (tx) => {
        await tx.select({ id: drivers.id }).from(drivers).where(eq(drivers.id, driver.id)).for('update');
        const existing = await tx.select().from(driverAttendance).where(and(eq(driverAttendance.driverId, driver.id), eq(driverAttendance.businessDate, today)));
        // A driver who went ON BID again after an earlier OFF BID may submit absen pulang again: the earlier check-out is replaced.
        if (input.type === 'CHECK_OUT' && driver.bidStatus !== 'OFF_BID' && existing.some((row) => row.attendanceType === 'CHECK_OUT')) {
          await tx.delete(driverAttendance).where(and(eq(driverAttendance.driverId, driver.id), eq(driverAttendance.businessDate, today), eq(driverAttendance.attendanceType, 'CHECK_OUT')));
          existing.splice(0, existing.length, ...existing.filter((row) => row.attendanceType !== 'CHECK_OUT'));
        }
        if (existing.some((row) => row.attendanceType === input.type)) throw new AppError(409, input.type === 'CHECK_IN' ? 'ALREADY_CHECKED_IN' : 'ALREADY_CHECKED_OUT', input.type === 'CHECK_IN' ? 'Absen masuk hari ini sudah tercatat.' : 'Absen pulang hari ini sudah tercatat.');
        if (input.type === 'CHECK_OUT' && !existing.some((row) => row.attendanceType === 'CHECK_IN')) throw new AppError(422, 'ATTENDANCE_REQUIRED', 'Absen masuk diperlukan sebelum absen pulang.');
        if (!isOperationalDriver(driver.status)) throw new AppError(403, 'DRIVER_NOT_ACTIVE', 'Absensi hanya untuk akun driver yang aktif.');
        // Cak Ed, 4 Nov 2026: absen masuk is the first step of ON BID, so a driver whose saldo blocks ON BID cannot check in either
        // (the Plus / Tambah Order popup used to let this through and left the driver counted as present).
        if (input.type === 'CHECK_IN') await assertBalanceAllowsWork(tx, driver.id);

        if (input.type === 'CHECK_IN') requireGps(input);
        const config = await geofenceFor(tx, driver.areaId);
        const geo = evaluate(config, input.latitude, input.longitude);
        if (config?.enforced && geo.status !== 'INSIDE') {
          throw geo.status === 'UNKNOWN'
            ? new AppError(422, 'GEOFENCE_LOCATION_REQUIRED', 'Lokasi GPS diperlukan untuk absensi. Aktifkan izin lokasi lalu coba lagi.')
            : new AppError(422, 'GEOFENCE_OUTSIDE', 'Anda berada di luar jangkauan absensi (' + geo.distance + ' m dari titik, batas ' + config.radiusM + ' m).', { distance_m: geo.distance, radius_m: config.radiusM });
        }

        const attendanceId = randomUUID();
        const [asset] = await tx.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'DRIVER_ATTENDANCE', ownerId: attendanceId, uploadedBy: actor.user.id }).returning({ id: fileAssets.id });
        const [row] = await tx.insert(driverAttendance).values({
          id: attendanceId, driverId: driver.id, attendanceType: input.type, businessDate: today, photoAssetId: asset!.id,
          latitude: input.latitude === undefined ? null : input.latitude.toFixed(6), longitude: input.longitude === undefined ? null : input.longitude.toFixed(6),
          accuracyM: input.accuracy_m ?? null, locationNote: input.location_note ?? null, geofenceStatus: geo.status, distanceM: geo.distance,
          ...(input.type === 'CHECK_IN' && input.dresscode_purple_percent !== undefined ? { dresscodePurplePercent: input.dresscode_purple_percent, dresscodeStatus: 'MEASURED' } : {}),
        }).returning();
        // GPS and photo cannot be proven genuine from a browser; what looks faked is recorded in Log Audit as fraud.* (never blocked).
        const [lastPing] = await tx.select({ latitude: driverLocations.latitude, longitude: driverLocations.longitude, recordedAt: driverLocations.recordedAt }).from(driverLocations).where(eq(driverLocations.driverId, driver.id));
        const earlier = await tx.select({ latitude: driverAttendance.latitude, longitude: driverAttendance.longitude }).from(driverAttendance).where(and(eq(driverAttendance.driverId, driver.id), ne(driverAttendance.id, attendanceId), isNotNull(driverAttendance.latitude))).orderBy(desc(driverAttendance.occurredAt)).limit(60);
        for (const signal of gpsSignals(input, earlier, lastPing ?? null)) await raiseFraudFlag(tx, { kind: signal.kind, requestId, actorId: actor.user.id, entityType: 'driver_attendance', entityId: attendanceId, driverId: driver.id, details: { type: input.type, ...signal.details } });
        await flagReusedPhoto(tx, { checksum: stored.checksum, ownerTypes: ['DRIVER_ATTENDANCE'], exceptOwnerId: attendanceId, requestId, actorId: actor.user.id, entityType: 'driver_attendance', entityId: attendanceId, driverId: driver.id, context: 'attendance' });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: input.type === 'CHECK_IN' ? 'driver.checked_in' : 'driver.checked_out', entityType: 'driver_attendance', entityId: attendanceId, after: { geofence_status: geo.status, distance_m: geo.distance } });
        // Going home ends the shift; the status writer records the event.
        if (input.type === 'CHECK_OUT') await applyBidStatus(tx, driver.id, 'OFF_BID', { source: 'DRIVER', actorId: actor.user.id, requestId, reason: 'Absen pulang' });
        return attendanceView(row!);
      });
    },

    /**
     * Cak Ed, 23 Nov 2026: check-ins taken before the 22 Nov jacket-detector fix stored a whole-frame purple share (about 20-25%
     * for a driver in the jacket), so they count as "no jacket" in the rating. The Admin re-measures the stored photos in the
     * browser with the current detector (no image library on the server): this lists the check-ins of the rating window.
     */
    async jacketRemeasureList(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.manage');
      const sinceDate = businessDate(new Date(Date.now() - 16 * 24 * 60 * 60 * 1000));
      return db.select({ id: driverAttendance.id, photo_file_id: driverAttendance.photoAssetId, business_date: driverAttendance.businessDate, purple_percent: driverAttendance.dresscodePurplePercent })
        .from(driverAttendance)
        .where(and(eq(driverAttendance.attendanceType, 'CHECK_IN'), gte(driverAttendance.businessDate, sinceDate), isNotNull(driverAttendance.photoAssetId)))
        .orderBy(desc(driverAttendance.businessDate)).limit(2000);
    },

    async jacketRemeasureApply(principal: Principal, items: { id: string; percent: number }[], requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'drivers.manage');
      let updated = 0;
      await db.transaction(async (tx) => {
        for (const item of items) {
          const rows = await tx.update(driverAttendance).set({ dresscodePurplePercent: item.percent, dresscodeStatus: 'MEASURED' })
            .where(and(eq(driverAttendance.id, item.id), eq(driverAttendance.attendanceType, 'CHECK_IN'))).returning({ id: driverAttendance.id });
          updated += rows.length;
        }
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'driver.jacket_remeasured', entityType: 'driver_attendance', entityId: null, after: { updated } });
      });
      return { updated };
    },

    async listAttendance(principal: Principal, query: { date?: string | undefined; driver_id?: string | undefined; limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.attendance.read.all');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select({
        id: driverAttendance.id, type: driverAttendance.attendanceType, business_date: driverAttendance.businessDate, occurred_at: driverAttendance.occurredAt, photo_file_id: driverAttendance.photoAssetId,
        geofence_status: driverAttendance.geofenceStatus, distance_m: driverAttendance.distanceM, dresscode_purple_percent: driverAttendance.dresscodePurplePercent, location_note: driverAttendance.locationNote, driver_id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName,
      }).from(driverAttendance).innerJoin(drivers, eq(drivers.id, driverAttendance.driverId)).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(eq(driverAttendance.businessDate, query.date ?? businessDate()), query.driver_id ? eq(driverAttendance.driverId, query.driver_id) : undefined,
          cursor ? or(lt(driverAttendance.occurredAt, new Date(cursor.t)), and(eq(driverAttendance.occurredAt, new Date(cursor.t)), lt(driverAttendance.id, cursor.id))) : undefined))
        .orderBy(desc(driverAttendance.occurredAt), desc(driverAttendance.id)).limit(query.limit + 1).offset(pageOffset(query));
      return pageOf(rows, query.limit, (row) => ({ t: row.occurred_at.toISOString(), id: row.id }));
    },

    /**
     * Riwayat Absensi (Cak Ed, 22 Des 2026): one row per driver for the chosen day. The check-in is the row (a check-out never exists without one);
     * the check-out of the same day and the profile photo, to compare the face with, come along. `check_out.photo_file_id` is null when OFF BID recorded it by itself.
     */
    async listDailyAttendance(principal: Principal, query: { date?: string | undefined; driver_id?: string | undefined; limit: number; cursor?: string | undefined; page?: number | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.attendance.read.all');
      const cursor = decodeCursor(query.cursor);
      const out = alias(driverAttendance, 'check_out');
      const day = and(eq(driverAttendance.attendanceType, 'CHECK_IN'), eq(driverAttendance.businessDate, query.date ?? businessDate()), query.driver_id ? eq(driverAttendance.driverId, query.driver_id) : undefined);
      const [rows, total] = await Promise.all([
        db.select({
          id: driverAttendance.id, driver_id: drivers.id, driver_code: drivers.driverCode, full_name: users.displayName, business_date: driverAttendance.businessDate, occurred_at: driverAttendance.occurredAt, photo_file_id: driverAttendance.photoAssetId,
          profile_file_id: sql<string | null>`(select ${driverDocuments.fileAssetId} from ${driverDocuments} where ${driverDocuments.driverId} = ${drivers.id} and ${driverDocuments.docType} = 'SELFIE' order by ${driverDocuments.createdAt} desc limit 1)`,
          latitude: driverAttendance.latitude, longitude: driverAttendance.longitude, accuracy_m: driverAttendance.accuracyM, geofence_status: driverAttendance.geofenceStatus, distance_m: driverAttendance.distanceM,
          dresscode_purple_percent: driverAttendance.dresscodePurplePercent, location_note: driverAttendance.locationNote, out_at: out.occurredAt, out_photo: out.photoAssetId,
        }).from(driverAttendance).innerJoin(drivers, eq(drivers.id, driverAttendance.driverId)).innerJoin(users, eq(users.id, drivers.userId))
          .leftJoin(out, and(eq(out.driverId, driverAttendance.driverId), eq(out.businessDate, driverAttendance.businessDate), eq(out.attendanceType, 'CHECK_OUT')))
          .where(and(day, cursor ? or(lt(driverAttendance.occurredAt, new Date(cursor.t)), and(eq(driverAttendance.occurredAt, new Date(cursor.t)), lt(driverAttendance.id, cursor.id))) : undefined))
          .orderBy(desc(driverAttendance.occurredAt), desc(driverAttendance.id)).limit(query.limit + 1).offset(pageOffset(query)),
        countRows(db, driverAttendance, day),
      ]);
      const view = rows.map(({ out_at, out_photo, latitude, longitude, ...row }) => ({
        ...row, latitude: latitude === null ? null : Number(latitude), longitude: longitude === null ? null : Number(longitude),
        check_out: out_at ? { occurred_at: out_at, photo_file_id: out_photo } : null,
      }));
      return withStats(pageOf(view, query.limit, (row) => ({ t: row.occurred_at.toISOString(), id: row.id })), { total });
    },
  };
}
