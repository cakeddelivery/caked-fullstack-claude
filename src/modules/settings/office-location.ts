import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { distanceMeters } from '../../shared/geo.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

/**
 * Lokasi Kantor (Cak Ed, 27 Des 2026): Admin OPS and HRD clock in and out only at the office. The Owner sets the point and the
 * radius; while none is set, attendance is not checked (otherwise nobody could clock in between the release and the first save).
 */
export const OFFICE_LOCATION_KEY = 'office_location';
export const OFFICE_RADIUS_DEFAULT_M = 100;
export const OFFICE_RADIUS_MIN_M = 30;
export const OFFICE_RADIUS_MAX_M = 1_000;
/** A rough reading (cell tower, or a wired PC guessing from its internet line) could land inside by chance, so it is refused. */
export const OFFICE_MAX_ACCURACY_M = 100;

const officeSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  radius_m: z.number().int().min(OFFICE_RADIUS_MIN_M).max(OFFICE_RADIUS_MAX_M),
}).strict();
export type OfficeLocation = z.infer<typeof officeSchema>;

export async function loadOfficeLocation(store: Pick<Database, 'select'>): Promise<OfficeLocation | null> {
  const [row] = await store.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, OFFICE_LOCATION_KEY));
  const parsed = officeSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : null;
}

export type AttendancePosition = { latitude?: number | undefined; longitude?: number | undefined; accuracy_m?: number | undefined };

/** Refuses a position that is missing, too rough or outside the radius; returns what is stored with the attendance. */
export function checkAtOffice(office: OfficeLocation, position: AttendancePosition): { latitude: number; longitude: number; accuracyM: number; distanceM: number } {
  const { latitude, longitude, accuracy_m: accuracy } = position;
  if (latitude === undefined || longitude === undefined || accuracy === undefined) {
    throw new AppError(422, 'OFFICE_LOCATION_REQUIRED', 'Absen hanya bisa di kantor. Nyalakan Lokasi (GPS) HP, izinkan untuk aplikasi ini, lalu coba lagi.');
  }
  if (accuracy > OFFICE_MAX_ACCURACY_M) {
    throw new AppError(422, 'OFFICE_LOCATION_INACCURATE', 'Lokasi kurang akurat (±' + Math.round(accuracy) + ' m). Pakai HP, nyalakan Lokasi Akurat, lalu coba lagi.', { accuracy_m: Math.round(accuracy), max_accuracy_m: OFFICE_MAX_ACCURACY_M });
  }
  const distanceM = distanceMeters({ lat: latitude, lng: longitude }, { lat: office.latitude, lng: office.longitude });
  if (distanceM > office.radius_m) {
    throw new AppError(422, 'OFFICE_OUTSIDE', 'Anda di luar kantor (' + distanceM + ' m dari titik kantor, batas ' + office.radius_m + ' m, akurasi ±' + Math.round(accuracy) + ' m).', { distance_m: distanceM, radius_m: office.radius_m });
  }
  return { latitude, longitude, accuracyM: Math.round(accuracy), distanceM };
}

export function registerOfficeLocationSettings(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const view = async () => ({
    office: await loadOfficeLocation(db), default_radius_m: OFFICE_RADIUS_DEFAULT_M, min_radius_m: OFFICE_RADIUS_MIN_M, max_radius_m: OFFICE_RADIUS_MAX_M,
  });
  const save = async (request: FastifyRequest, value: OfficeLocation | null) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage');
    await db.transaction(async (tx) => {
      const before = await loadOfficeLocation(tx);
      if (value) await tx.insert(appSettings).values({ key: OFFICE_LOCATION_KEY, value, updatedBy: actor.user.id }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: actor.user.id, updatedAt: new Date() } });
      else await tx.delete(appSettings).where(eq(appSettings.key, OFFICE_LOCATION_KEY));
      await writeAudit(tx, { actorId: actor.user.id, action: 'settings.office_location.updated', entityType: 'app_setting', entityId: null, correlationId: request.id, before, after: value });
    });
    return envelope(request, await view());
  };
  app.get('/api/v1/admin/settings/office-location', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'settings.tariff.read');
    return envelope(request, await view());
  });
  app.put('/api/v1/admin/settings/office-location', async (request) => save(request, officeSchema.parse(request.body)));
  app.delete('/api/v1/admin/settings/office-location', async (request) => save(request, null));
}
