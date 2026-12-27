import type { FastifyInstance, FastifyRequest } from 'fastify';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { appSettings, serviceTypes } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { PROGRESS_TYPES } from '../orders/contracts.js';

/**
 * Jeda antar progress per tahap (Cak Ed, 22 Nov 2026): the Owner sets, for each progress step, how long after the previous step the
 * driver must wait before pressing it (0 = no wait). Since 23 Nov 2026 the wait is set per service (Food, Send, Shop, Bike, Car, ...);
 * a service without its own values uses the shared values, and a step without any stored value the server default (PROGRESS_GAP_SECONDS).
 */
export const PROGRESS_GAPS_KEY = 'progress_gaps';
export const PROGRESS_GAP_MAX_SECONDS = 1800;
export type ProgressGapType = (typeof PROGRESS_TYPES)[number];
export type ProgressGaps = Record<ProgressGapType, number>;

const seconds = z.number().int().min(0).max(PROGRESS_GAP_MAX_SECONDS);
const gapsSchema = z.object(Object.fromEntries(PROGRESS_TYPES.map((type) => [type, seconds])) as Record<ProgressGapType, typeof seconds>).strict();
/** Jarak lokasi sama (Cak Ed, 23 Nov 2026): two neighbouring progress presses closer than this (metres) count as one spot; the Owner can change it. */
export const SAME_SPOT_DEFAULT_METERS = 100;
export const SAME_SPOT_MIN_METERS = 10;
export const SAME_SPOT_MAX_METERS = 2000;
const radius = z.number().int().min(SAME_SPOT_MIN_METERS).max(SAME_SPOT_MAX_METERS);
const updateSchema = z.object({ gaps: gapsSchema.optional(), services: z.record(z.string().min(1).max(40), gapsSchema).optional(), same_spot_radius_m: radius.optional() }).strict();

type Store = Pick<Database, 'select'>;
type Stored = { gaps?: Record<string, unknown>; services?: Record<string, Record<string, unknown>>; same_spot_radius_m?: unknown };

async function stored(store: Store): Promise<Stored> {
  const [row] = await store.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, PROGRESS_GAPS_KEY));
  return (row?.value ?? {}) as Stored;
}

/** The distance (metres) under which neighbouring progress presses count as one spot. */
export async function loadSameSpotRadius(store: Store): Promise<number> {
  const parsed = radius.safeParse((await stored(store)).same_spot_radius_m);
  return parsed.success ? parsed.data : SAME_SPOT_DEFAULT_METERS;
}

function fill(values: Record<string, unknown> | undefined, base: (type: ProgressGapType) => number): ProgressGaps {
  return Object.fromEntries(PROGRESS_TYPES.map((type) => {
    const parsed = seconds.safeParse(values?.[type]);
    return [type, parsed.success ? parsed.data : base(type)];
  })) as ProgressGaps;
}

/** The waits of one service (its own values, else the shared ones, else the server default); without a service, the shared ones. */
export async function loadProgressGaps(store: Store, fallback: number, serviceCode?: string | null): Promise<ProgressGaps> {
  const value = await stored(store);
  const shared = fill(value.gaps, () => fallback);
  return serviceCode ? fill(value.services?.[serviceCode], (type) => shared[type]) : shared;
}

export function registerProgressGapSettings(app: FastifyInstance, db: Database, fallback: number, authenticate: (request: FastifyRequest) => Promise<Principal>) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const view = async () => {
    const value = await stored(db);
    const shared = fill(value.gaps, () => fallback);
    const services = await db.select({ code: serviceTypes.code, name: serviceTypes.name }).from(serviceTypes).where(eq(serviceTypes.status, 'ACTIVE')).orderBy(asc(serviceTypes.sortOrder), asc(serviceTypes.name));
    return {
      same_spot_radius_m: await loadSameSpotRadius(db), same_spot_min_m: SAME_SPOT_MIN_METERS, same_spot_max_m: SAME_SPOT_MAX_METERS,
      gaps: shared, default_seconds: fallback, max_seconds: PROGRESS_GAP_MAX_SECONDS,
      services: services.map((service) => ({ code: service.code, name: service.name, gaps: fill(value.services?.[service.code], (type) => shared[type]) })),
    };
  };
  app.get('/api/v1/admin/settings/progress-gaps', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'settings.tariff.read');
    return envelope(request, await view());
  });
  app.put('/api/v1/admin/settings/progress-gaps', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage');
    const input = updateSchema.parse(request.body);
    const known = new Set((await db.select({ code: serviceTypes.code }).from(serviceTypes)).map((row) => row.code));
    const unknown = Object.keys(input.services ?? {}).filter((code) => !known.has(code));
    if (unknown.length) throw new AppError(422, 'VALIDATION_ERROR', 'Layanan tidak dikenal: ' + unknown.join(', ') + '.');
    const before = await stored(db);
    const next = { gaps: input.gaps ?? fill(before.gaps, () => fallback), services: { ...(before.services ?? {}), ...(input.services ?? {}) }, same_spot_radius_m: input.same_spot_radius_m ?? (await loadSameSpotRadius(db)) };
    await db.transaction(async (tx) => {
      await tx.insert(appSettings).values({ key: PROGRESS_GAPS_KEY, value: next, updatedBy: actor.user.id })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: next, updatedBy: actor.user.id, updatedAt: new Date() } });
      await writeAudit(tx, { actorId: actor.user.id, action: 'settings.progress_gaps.updated', entityType: 'app_setting', entityId: null, correlationId: request.id, before, after: next });
    });
    return envelope(request, await view());
  });
}
