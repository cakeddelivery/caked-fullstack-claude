import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { merchantApplications, outletChanges, outletSubmissions, outlets } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { nameSimilarity, SIMILAR_NAME_RATIO } from '../../shared/similar-name.js';
import { cleanOutletName, outletBrand } from '../../web/ui/outlet-name.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { normalizeName } from './service.js';

/**
 * Rapikan Outlet (Cak Ed, 30 Nov 2026): Owner and Admin OPS (catalog.manage) tidy the outlets drivers collected. Duplicates are found by
 * name, merged into one outlet (old orders follow), and an outlet nobody claimed can be deleted. A claimed outlet is never deleted or merged away.
 */
type Store = Database | Transaction;

const mergeSchema = z.object({ target_id: z.string().uuid() }).strict();

const claimedOrPending = async (store: Store, outletId: string): Promise<'CLAIMED' | 'PENDING' | null> => {
  const [row] = await store.select({ claimed: outlets.claimedMerchantId }).from(outlets).where(eq(outlets.id, outletId));
  if (row?.claimed) return 'CLAIMED';
  const [pending] = await store.select({ id: merchantApplications.id }).from(merchantApplications).where(and(eq(merchantApplications.claimOutletId, outletId), eq(merchantApplications.status, 'PENDING'))).limit(1);
  return pending ? 'PENDING' : null;
};

export function createOutletTidyService(db: Database) {
  const orderCounts = async (store: Store, ids: string[]): Promise<Map<string, number>> => {
    if (!ids.length) return new Map();
    const rows = await store.execute(sql`
      select oid, count(distinct id)::int as total from (
        select o.id, o.pickup_snapshot->>'outlet_id' as oid from orders o where o.pickup_snapshot->>'outlet_id' in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
        union all
        select o.id, e->>'outlet_id' from orders o, jsonb_array_elements(case when jsonb_typeof(o.pickup_snapshot->'additional') = 'array' then o.pickup_snapshot->'additional' else '[]'::jsonb end) e
          where e->>'outlet_id' in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
      ) x group by oid`);
    const list = (Array.isArray(rows) ? rows : (rows as { rows?: unknown[] }).rows ?? []) as { oid: string; total: number }[];
    return new Map(list.map((row) => [row.oid, row.total]));
  };

  return {
    /** Outlets that read alike (same brand words) in one area, and outlets whose name still holds a phone number or a customer's instruction. */
    async duplicates(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'catalog.manage');
      const rows = await db.select().from(outlets).where(and(isNull(outlets.deletedAt), eq(outlets.status, 'ACTIVE'))).orderBy(asc(outlets.name)).limit(5000);
      const words = (value: string) => normalizeName(outletBrand(value)).split(' ').filter((word) => word.length > 1);
      const parent = new Map<string, string>(rows.map((row) => [row.id, row.id]));
      const find = (id: string): string => { let root = id; while (parent.get(root) !== root) root = parent.get(root)!; return root; };
      const byArea = new Map<string, typeof rows>();
      for (const row of rows) byArea.set(row.areaId, [...(byArea.get(row.areaId) ?? []), row]);
      for (const list of byArea.values()) {
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          const a = list[i]!; const b = list[j]!;
          const wa = words(a.name); const wb = words(b.name);
          const [small, large] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
          const contained = small.length > 0 && small.join('').length >= 5 && small.every((word) => large.includes(word));
          if (contained || nameSimilarity(a.name, b.name) >= SIMILAR_NAME_RATIO) parent.set(find(a.id), find(b.id));
        }
      }
      const groups = new Map<string, typeof rows>();
      for (const row of rows) groups.set(find(row.id), [...(groups.get(find(row.id)) ?? []), row]);
      const multi = [...groups.values()].filter((group) => group.length > 1);
      const pasted = rows.filter((row) => { const cleaned = cleanOutletName(row.name); return cleaned.removed.length > 0 || cleaned.anyBranch; });
      const ids = [...new Set([...multi.flat(), ...pasted].map((row) => row.id))];
      const counts = await orderCounts(db, ids);
      const view = (row: (typeof rows)[number]) => ({ id: row.id, name: row.name, address: row.address, region_name: row.regionName, claimed: row.claimedMerchantId !== null, has_point: row.latitude !== null && row.longitude !== null, order_count: counts.get(row.id) ?? 0, suggested_name: cleanOutletName(row.name).name });
      return { groups: multi.map((group) => group.map(view)), pasted: pasted.map(view) };
    },

    /** Where drivers stood when they pressed Tiba at this outlet, newest first: the suggested point for Admin's form. */
    async sightings(principal: Principal, outletId: string) {
      await authorize(db, principal.userId, principal.sessionId, 'catalog.manage');
      const rows = await db.select({ after: outletChanges.after, at: outletChanges.createdAt }).from(outletChanges)
        .where(and(eq(outletChanges.outletId, outletId), sql`${outletChanges.after}->>'source' = 'DRIVER_SIGHTING'`)).orderBy(sql`${outletChanges.createdAt} desc`).limit(5);
      return rows.map((row) => { const after = row.after as { latitude: number; longitude: number; accuracy_m: number | null; order_id: string }; return { latitude: after.latitude, longitude: after.longitude, accuracy_m: after.accuracy_m, order_id: after.order_id, at: row.at }; });
    },

    async remove(principal: Principal, outletId: string, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'catalog.manage');
        const [existing] = await tx.select().from(outlets).where(and(eq(outlets.id, outletId), isNull(outlets.deletedAt))).for('update');
        if (!existing) throw new AppError(404, 'NOT_FOUND', 'Outlet tidak ditemukan.');
        const claim = await claimedOrPending(tx, outletId);
        if (claim === 'CLAIMED') throw new AppError(409, 'OUTLET_CLAIMED', 'Outlet sudah diklaim merchant dan tidak bisa dihapus. Nonaktifkan saja.');
        if (claim === 'PENDING') throw new AppError(409, 'OUTLET_CLAIM_PENDING', 'Ada pendaftaran merchant yang menunggu untuk outlet ini. Proses pendaftarannya dulu.');
        const now = new Date();
        await tx.update(outlets).set({ deletedAt: now, status: 'INACTIVE', updatedAt: now }).where(eq(outlets.id, outletId));
        await tx.insert(outletChanges).values({ outletId, actorUserId: actor.user.id, action: 'UPDATED', before: { name: existing.name, status: existing.status }, after: { deleted: true } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'catalog.outlet.deleted', entityType: 'outlet', entityId: outletId, before: { name: existing.name, address: existing.address, region_name: existing.regionName } });
        return { id: outletId, deleted: true };
      });
    },

    /** Gabungkan: the source outlet is folded into the target; old orders, submissions and history now point to the target. */
    async merge(principal: Principal, sourceId: string, input: z.infer<typeof mergeSchema>, requestId: string) {
      if (sourceId === input.target_id) throw new AppError(422, 'VALIDATION_ERROR', 'Pilih outlet tujuan yang berbeda.');
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'catalog.manage');
        const found = await tx.select().from(outlets).where(and(inArray(outlets.id, [sourceId, input.target_id]), isNull(outlets.deletedAt))).for('update');
        const source = found.find((row) => row.id === sourceId);
        const target = found.find((row) => row.id === input.target_id);
        if (!source || !target) throw new AppError(404, 'NOT_FOUND', 'Outlet tidak ditemukan.');
        if (await claimedOrPending(tx, sourceId)) throw new AppError(409, 'OUTLET_CLAIMED', 'Outlet yang sudah diklaim atau sedang didaftarkan merchant tidak bisa digabung. Jadikan outlet itu sebagai tujuan.');
        const moved = await orderCounts(tx, [sourceId]);
        await tx.execute(sql`update orders set pickup_snapshot = jsonb_set(pickup_snapshot, '{outlet_id}', to_jsonb(${input.target_id}::text)) where pickup_snapshot->>'outlet_id' = ${sourceId}`);
        await tx.execute(sql`update orders set pickup_snapshot = jsonb_set(pickup_snapshot, '{additional}', (
          select jsonb_agg(case when e->>'outlet_id' = ${sourceId} then jsonb_set(e, '{outlet_id}', to_jsonb(${input.target_id}::text)) else e end) from jsonb_array_elements(pickup_snapshot->'additional') e))
          where jsonb_typeof(pickup_snapshot->'additional') = 'array' and exists (select 1 from jsonb_array_elements(pickup_snapshot->'additional') e where e->>'outlet_id' = ${sourceId})`);
        await tx.update(outletSubmissions).set({ outletId: input.target_id }).where(eq(outletSubmissions.outletId, sourceId));
        await tx.update(outletChanges).set({ outletId: input.target_id }).where(eq(outletChanges.outletId, sourceId));
        // What the target lacks is taken from the source, never the other way round.
        const fill = {
          ...(target.address === '-' && source.address !== '-' ? { address: source.address } : {}),
          ...(!target.regionName && source.regionName ? { regionName: source.regionName } : {}),
          ...(target.latitude === null && source.latitude !== null && source.longitude !== null ? { latitude: source.latitude, longitude: source.longitude } : {}),
          ...(!target.mapsUrl && source.mapsUrl ? { mapsUrl: source.mapsUrl } : {}),
          ...(!target.whatsappNumber && source.whatsappNumber ? { whatsappNumber: source.whatsappNumber } : {}),
          ...(!target.ownerWhatsapp && source.ownerWhatsapp ? { ownerWhatsapp: source.ownerWhatsapp } : {}),
          ...(!target.frontPhotoAssetId && source.frontPhotoAssetId ? { frontPhotoAssetId: source.frontPhotoAssetId } : {}),
          ...(!target.menuPhotoAssetId && source.menuPhotoAssetId ? { menuPhotoAssetId: source.menuPhotoAssetId } : {}),
        };
        const now = new Date();
        if (Object.keys(fill).length) await tx.update(outlets).set({ ...fill, updatedAt: now }).where(eq(outlets.id, target.id));
        await tx.update(outlets).set({ deletedAt: now, status: 'INACTIVE', updatedAt: now }).where(eq(outlets.id, sourceId));
        await tx.insert(outletChanges).values({ outletId: target.id, actorUserId: actor.user.id, action: 'UPDATED', before: null, after: { merged_from: source.name, orders_moved: moved.get(sourceId) ?? 0 } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'catalog.outlet.merged', entityType: 'outlet', entityId: target.id, before: { source_id: sourceId, source_name: source.name }, after: { target_name: target.name, orders_moved: moved.get(sourceId) ?? 0, filled: Object.keys(fill) } });
        return { id: target.id, merged_from: sourceId, orders_moved: moved.get(sourceId) ?? 0 };
      });
    },
  };
}

/**
 * Titik dan region dari order yang berjalan (Cak Ed, 30 Nov 2026): when a driver presses Tiba or Pesanan Diambil at the single pickup of an order, the
 * phone's position (accurate to 50 m or better) fills an outlet that has no point yet, and the order's region fills an outlet with no region. A point
 * or region already in the master is never overwritten here; Admin changes those by hand.
 */
export const OUTLET_LEARN_MAX_ACCURACY_M = 50;
export async function learnOutletPosition(store: Store, pickup: unknown, point: { latitude: number; longitude: number; accuracy_m?: number | undefined } | null, driver: { userId: string; driverId: string | null }, orderId?: string): Promise<void> {
  const place = pickup as { outlet_id?: string | null; region_name?: string | null; additional?: unknown[] } | null;
  if (!place?.outlet_id || (place.additional?.length ?? 0) > 0) return;
  const [outlet] = await store.select().from(outlets).where(and(eq(outlets.id, place.outlet_id), isNull(outlets.deletedAt)));
  if (!outlet) return;
  const goodPoint = point && (point.accuracy_m === undefined || point.accuracy_m <= OUTLET_LEARN_MAX_ACCURACY_M) ? point : null;
  const set = {
    ...(outlet.latitude === null && goodPoint ? { latitude: goodPoint.latitude.toFixed(6), longitude: goodPoint.longitude.toFixed(6) } : {}),
    ...(!outlet.regionName && place.region_name ? { regionName: place.region_name } : {}),
  };
  // Saran titik (Cak Ed, 1 Des 2026): every accurate arrival is kept once per order, so Admin sees where drivers really stood and can take that point for the outlet.
  if (goodPoint && orderId) {
    const [seen] = await store.select({ id: outletChanges.id }).from(outletChanges).where(and(eq(outletChanges.outletId, outlet.id), sql`${outletChanges.after}->>'source' = 'DRIVER_SIGHTING'`, sql`${outletChanges.after}->>'order_id' = ${orderId}`)).limit(1);
    if (!seen) await store.insert(outletChanges).values({ outletId: outlet.id, actorUserId: driver.userId, actorDriverId: driver.driverId, action: 'UPDATED', before: null, after: { source: 'DRIVER_SIGHTING', order_id: orderId, latitude: goodPoint.latitude, longitude: goodPoint.longitude, accuracy_m: goodPoint.accuracy_m ?? null } });
  }
  if (!Object.keys(set).length) return;
  await store.update(outlets).set({ ...set, updatedAt: new Date() }).where(eq(outlets.id, outlet.id));
  await store.insert(outletChanges).values({ outletId: outlet.id, actorUserId: driver.userId, actorDriverId: driver.driverId, action: 'UPDATED', before: { latitude: outlet.latitude, longitude: outlet.longitude, region_name: outlet.regionName }, after: { ...set, source: 'ORDER_GPS' } });
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerOutletTidyRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate): void {
  const service = createOutletTidyService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const id = (params: unknown): string => z.object({ outlet_id: z.string().uuid() }).parse(params).outlet_id;
  app.get('/api/v1/admin/outlet-duplicates', async (request) => envelope(request, await service.duplicates(await authenticate(request))));
  app.get('/api/v1/admin/outlets/:outlet_id/sightings', async (request) => envelope(request, await service.sightings(await authenticate(request), id(request.params))));
  app.delete('/api/v1/admin/outlets/:outlet_id', async (request) => envelope(request, await service.remove(await authenticate(request), id(request.params), request.id)));
  app.post('/api/v1/admin/outlets/:outlet_id/merge', async (request) => envelope(request, await service.merge(await authenticate(request), id(request.params), mergeSchema.parse(request.body), request.id)));
}
