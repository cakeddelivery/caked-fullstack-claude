import { and, asc, desc, eq, ilike, isNull, lt, or } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { additionalCharges, areas, commissionRules, geofenceConfigs, operatingHours, serviceTypes, setupCharges } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeCursor, pageOf } from '../../shared/pagination.js';
import type { Principal } from '../auth/service.js';
import { accessContext, authorize } from '../rbac/policy.js';
import { regionKey } from './region.js';

type Store = Database | Transaction;
const changed = <T extends object>(before: T, after: T): { before: Partial<T>; after: Partial<T> } => {
  const from: Partial<T> = {}; const to: Partial<T> = {};
  for (const key of Object.keys(after) as (keyof T)[]) if (before[key] !== after[key]) { from[key] = before[key]; to[key] = after[key]; }
  return { before: from, after: to };
};

export function createMasterService(db: Database) {
  const read = (principal: Principal) => authorize(db, principal.userId, principal.sessionId, 'masterdata.read');
  /** Tariff, service and commission changes are CRITICAL (APPROVAL_MATRIX.md §3.1): Owner authority plus fresh verification. */
  const write = (tx: Transaction, principal: Principal) => authorize(tx, principal.userId, principal.sessionId, 'masterdata.manage', true);

  const serviceView = (row: typeof serviceTypes.$inferSelect) => ({
    id: row.id, code: row.code, name: row.name, description: row.description, service_family: row.serviceFamily, fare_ratio: Number(row.fareRatio), minimum_fare: row.minimumFare,
    same_direction_surcharge: row.sameDirectionSurcharge, status: row.status, sort_order: row.sortOrder,
  });
  const chargeView = (row: typeof additionalCharges.$inferSelect) => ({
    id: row.id, code: row.code, name: row.name, calculation: row.calculation, ratio_percent: row.ratioPercent === null ? null : Number(row.ratioPercent), minimum_amount: row.minimumAmount,
    fixed_amount: row.fixedAmount, threshold_amount: row.thresholdAmount, status: row.status,
  });
  const setupView = (row: typeof setupCharges.$inferSelect) => ({ id: row.id, area_id: row.areaId, region_name: row.regionName, tariff_type: row.tariffType, amount: row.amount, status: row.status, effective_start: row.effectiveStart, updated_at: row.updatedAt });

  async function activeArea(store: Store, areaId: string) {
    const [area] = await store.select().from(areas).where(and(eq(areas.id, areaId), isNull(areas.deletedAt)));
    if (!area) throw new AppError(404, 'NOT_FOUND', 'Area tidak ditemukan.');
    return area;
  }

  return {
    // ---- Areas ---------------------------------------------------------------------------------
    async listAreas(principal: Principal) {
      const context = await accessContext(db, principal.userId!, principal.sessionId);
      if (!context.permissionKeys.some((key) => key === 'masterdata.read' || key === 'drivers.applications.review')) throw new AppError(403, 'FORBIDDEN', 'Permission yang sesuai diperlukan.');
      return db.select({ id: areas.id, code: areas.code, name: areas.name, status: areas.status }).from(areas).where(isNull(areas.deletedAt)).orderBy(areas.name);
    },
    async createArea(principal: Principal, input: { code: string; name: string }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const [duplicate] = await tx.select({ id: areas.id }).from(areas).where(eq(areas.code, input.code));
        if (duplicate) throw new AppError(409, 'AREA_CODE_TAKEN', 'Kode area sudah dipakai.');
        const [created] = await tx.insert(areas).values({ code: input.code, name: input.name }).returning();
        await tx.insert(operatingHours).values({ areaId: created!.id }).onConflictDoNothing({ target: operatingHours.areaId });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.area.created', entityType: 'area', entityId: created!.id, after: input });
        return { id: created!.id, code: created!.code, name: created!.name, status: created!.status };
      });
    },
    async updateArea(principal: Principal, areaId: string, input: { name?: string | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const area = await activeArea(tx, areaId);
        const next = { name: input.name ?? area.name, status: input.status ?? area.status };
        const [updated] = await tx.update(areas).set({ ...next, updatedAt: new Date() }).where(eq(areas.id, areaId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.area.updated', entityType: 'area', entityId: areaId, ...changed({ name: area.name, status: area.status }, next) });
        return { id: updated!.id, code: updated!.code, name: updated!.name, status: updated!.status };
      });
    },

    // ---- Services ------------------------------------------------------------------------------
    async listServices(principal: Principal) {
      await read(principal);
      const rows = await db.select().from(serviceTypes).where(isNull(serviceTypes.deletedAt)).orderBy(asc(serviceTypes.sortOrder), asc(serviceTypes.name));
      const rules = await db.select().from(commissionRules).where(eq(commissionRules.status, 'ACTIVE'));
      const percentOf = new Map(rules.map((rule) => [rule.serviceTypeId, Number(rule.percent)]));
      return rows.map((row) => ({ ...serviceView(row), commission_percent: percentOf.get(row.id) ?? null }));
    },
    async updateService(principal: Principal, serviceId: string, input: { name?: string | undefined; description?: string | undefined; fare_ratio?: number | undefined; minimum_fare?: number | undefined; same_direction_surcharge?: number | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const [row] = await tx.select().from(serviceTypes).where(and(eq(serviceTypes.id, serviceId), isNull(serviceTypes.deletedAt))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Layanan tidak ditemukan.');
        const next = {
          name: input.name ?? row.name, description: input.description ?? row.description, fareRatio: input.fare_ratio === undefined ? row.fareRatio : String(input.fare_ratio),
          minimumFare: input.minimum_fare ?? row.minimumFare, sameDirectionSurcharge: input.same_direction_surcharge ?? row.sameDirectionSurcharge, status: input.status ?? row.status,
        };
        const [updated] = await tx.update(serviceTypes).set({ ...next, updatedAt: new Date() }).where(eq(serviceTypes.id, serviceId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.service.updated', entityType: 'service_type', entityId: serviceId, ...changed({ name: row.name, description: row.description, fareRatio: row.fareRatio, minimumFare: row.minimumFare, sameDirectionSurcharge: row.sameDirectionSurcharge, status: row.status }, next) });
        return serviceView(updated!);
      });
    },

    // ---- Setup charges (ongkir per region) -------------------------------------------------------
    async listSetupCharges(principal: Principal, query: { q?: string | undefined; tariff_type?: 'LAMKOT' | 'NO_LAMKOT' | undefined; status: 'ACTIVE' | 'INACTIVE'; area_id?: string | undefined; limit: number; cursor?: string | undefined }) {
      await read(principal);
      const cursor = decodeCursor(query.cursor);
      const term = query.q ? '%' + query.q.replace(/[%_\\]/g, '\\$&') + '%' : null;
      const rows = await db.select().from(setupCharges).where(and(
        isNull(setupCharges.deletedAt), eq(setupCharges.status, query.status), query.tariff_type ? eq(setupCharges.tariffType, query.tariff_type) : undefined, query.area_id ? eq(setupCharges.areaId, query.area_id) : undefined,
        term ? ilike(setupCharges.regionName, term) : undefined,
        cursor ? or(lt(setupCharges.updatedAt, new Date(cursor.t)), and(eq(setupCharges.updatedAt, new Date(cursor.t)), lt(setupCharges.id, cursor.id))) : undefined,
      )).orderBy(desc(setupCharges.updatedAt), desc(setupCharges.id)).limit(query.limit + 1);
      return pageOf(rows.map(setupView), query.limit, (row) => ({ t: new Date(row.updated_at).toISOString(), id: row.id }));
    },
    async createSetupCharge(principal: Principal, input: { area_id: string; region_name: string; tariff_type: 'LAMKOT' | 'NO_LAMKOT'; amount: number }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        await activeArea(tx, input.area_id);
        const key = regionKey(input.region_name);
        if (!key) throw new AppError(400, 'VALIDATION_ERROR', 'Nama region tidak valid.', [{ field: 'region_name', code: 'invalid_string' }]);
        const [duplicate] = await tx.select({ id: setupCharges.id }).from(setupCharges)
          .where(and(eq(setupCharges.areaId, input.area_id), eq(setupCharges.regionKey, key), eq(setupCharges.tariffType, input.tariff_type), eq(setupCharges.status, 'ACTIVE'), isNull(setupCharges.deletedAt)));
        if (duplicate) throw new AppError(409, 'TARIFF_ALREADY_EXISTS', 'Tarif aktif untuk region dan tipe ini sudah ada. Ubah tarif yang ada.');
        const [created] = await tx.insert(setupCharges).values({ areaId: input.area_id, regionName: input.region_name, regionKey: key, tariffType: input.tariff_type, amount: input.amount, createdBy: actor.user.id }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.setup_charge.created', entityType: 'setup_charge', entityId: created!.id, after: { region: input.region_name, tariff_type: input.tariff_type, amount: input.amount } });
        return setupView(created!);
      });
    },
    async updateSetupCharge(principal: Principal, chargeId: string, input: { region_name?: string | undefined; amount?: number | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const [row] = await tx.select().from(setupCharges).where(and(eq(setupCharges.id, chargeId), isNull(setupCharges.deletedAt))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Tarif tidak ditemukan.');
        const next = { regionName: input.region_name ?? row.regionName, amount: input.amount ?? row.amount, status: input.status ?? row.status };
        const key = regionKey(next.regionName);
        if (next.status === 'ACTIVE') {
          const [clash] = await tx.select({ id: setupCharges.id }).from(setupCharges)
            .where(and(eq(setupCharges.areaId, row.areaId), eq(setupCharges.regionKey, key), eq(setupCharges.tariffType, row.tariffType), eq(setupCharges.status, 'ACTIVE'), isNull(setupCharges.deletedAt)));
          if (clash && clash.id !== chargeId) throw new AppError(409, 'TARIFF_ALREADY_EXISTS', 'Tarif aktif untuk region dan tipe ini sudah ada.');
        }
        const [updated] = await tx.update(setupCharges).set({ ...next, regionKey: key, updatedAt: new Date(), ...(next.status === 'INACTIVE' && row.status === 'ACTIVE' ? { effectiveEnd: new Date() } : {}) }).where(eq(setupCharges.id, chargeId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.setup_charge.updated', entityType: 'setup_charge', entityId: chargeId, ...changed({ regionName: row.regionName, amount: row.amount, status: row.status }, next) });
        return setupView(updated!);
      });
    },

    // ---- Additional charges ----------------------------------------------------------------------
    async listCharges(principal: Principal) {
      await read(principal);
      return (await db.select().from(additionalCharges).orderBy(asc(additionalCharges.code))).map(chargeView);
    },
    async updateCharge(principal: Principal, code: string, input: { name?: string | undefined; ratio_percent?: number | undefined; minimum_amount?: number | undefined; fixed_amount?: number | undefined; threshold_amount?: number | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const [row] = await tx.select().from(additionalCharges).where(eq(additionalCharges.code, code)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Biaya tambahan tidak ditemukan.');
        if (row.calculation === 'FIXED' && (input.ratio_percent !== undefined || input.minimum_amount !== undefined)) throw new AppError(422, 'CHARGE_KIND_MISMATCH', 'Biaya ini bernilai tetap; ubah nominal tetapnya.');
        if (row.calculation === 'RATIO' && input.fixed_amount !== undefined) throw new AppError(422, 'CHARGE_KIND_MISMATCH', 'Biaya ini berbasis persentase; ubah persentase dan minimumnya.');
        const next = {
          name: input.name ?? row.name, ratioPercent: input.ratio_percent === undefined ? row.ratioPercent : String(input.ratio_percent), minimumAmount: input.minimum_amount ?? row.minimumAmount,
          fixedAmount: input.fixed_amount ?? row.fixedAmount, thresholdAmount: input.threshold_amount ?? row.thresholdAmount, status: input.status ?? row.status,
        };
        const [updated] = await tx.update(additionalCharges).set({ ...next, updatedAt: new Date() }).where(eq(additionalCharges.code, code)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.additional_charge.updated', entityType: 'additional_charge', entityId: row.id, ...changed({ name: row.name, ratioPercent: row.ratioPercent, minimumAmount: row.minimumAmount, fixedAmount: row.fixedAmount, thresholdAmount: row.thresholdAmount, status: row.status }, next) });
        return chargeView(updated!);
      });
    },

    // ---- Commission (versioned: a change supersedes, never overwrites) --------------------------
    async commissionHistory(principal: Principal, serviceId: string) {
      await read(principal);
      const rows = await db.select().from(commissionRules).where(eq(commissionRules.serviceTypeId, serviceId)).orderBy(desc(commissionRules.effectiveStart));
      return rows.map((row) => ({ id: row.id, percent: Number(row.percent), status: row.status, effective_start: row.effectiveStart, effective_end: row.effectiveEnd }));
    },
    async setCommission(principal: Principal, serviceId: string, percent: number, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const [service] = await tx.select({ id: serviceTypes.id }).from(serviceTypes).where(and(eq(serviceTypes.id, serviceId), isNull(serviceTypes.deletedAt))).for('update');
        if (!service) throw new AppError(404, 'NOT_FOUND', 'Layanan tidak ditemukan.');
        const [current] = await tx.select().from(commissionRules).where(and(eq(commissionRules.serviceTypeId, serviceId), eq(commissionRules.status, 'ACTIVE')));
        if (current && Number(current.percent) === percent) return { id: current.id, percent, status: current.status, unchanged: true };
        const now = new Date();
        if (current) await tx.update(commissionRules).set({ status: 'SUPERSEDED', effectiveEnd: now }).where(eq(commissionRules.id, current.id));
        const [created] = await tx.insert(commissionRules).values({ serviceTypeId: serviceId, percent: String(percent), effectiveStart: now, createdBy: actor.user.id }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.commission.changed', entityType: 'commission_rule', entityId: created!.id, before: { percent: current ? Number(current.percent) : null }, after: { percent } });
        return { id: created!.id, percent, status: created!.status, unchanged: false };
      });
    },

    // ---- Operating hours and geofence (one record per area) --------------------------------------
    async getAreaSettings(principal: Principal, areaId: string) {
      await read(principal);
      await activeArea(db, areaId);
      const [hours] = await db.select().from(operatingHours).where(eq(operatingHours.areaId, areaId));
      const [fence] = await db.select().from(geofenceConfigs).where(and(eq(geofenceConfigs.areaId, areaId), eq(geofenceConfigs.status, 'ACTIVE'), isNull(geofenceConfigs.deletedAt)));
      return {
        operating_hours: hours ? { opens_at: hours.opensAt, closes_at: hours.closesAt, night_starts_at: hours.nightStartsAt, night_ends_at: hours.nightEndsAt } : null,
        geofence: fence ? { name: fence.name, latitude: Number(fence.latitude), longitude: Number(fence.longitude), radius_m: fence.radiusM, enforced: fence.enforced } : null,
      };
    },
    async setOperatingHours(principal: Principal, areaId: string, input: { opens_at: string; closes_at: string; night_starts_at: string; night_ends_at: string }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        await activeArea(tx, areaId);
        const [before] = await tx.select().from(operatingHours).where(eq(operatingHours.areaId, areaId));
        const values = { opensAt: input.opens_at, closesAt: input.closes_at, nightStartsAt: input.night_starts_at, nightEndsAt: input.night_ends_at, updatedBy: actor.user.id, updatedAt: new Date() };
        await tx.insert(operatingHours).values({ areaId, ...values }).onConflictDoUpdate({ target: operatingHours.areaId, set: values });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.operating_hours.updated', entityType: 'area', entityId: areaId, before: before ? { opens_at: before.opensAt, closes_at: before.closesAt, night_starts_at: before.nightStartsAt, night_ends_at: before.nightEndsAt } : null, after: input });
        return input;
      });
    },
    async setGeofence(principal: Principal, areaId: string, input: { name: string; latitude: number; longitude: number; radius_m: number; enforced: boolean }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        await activeArea(tx, areaId);
        const [current] = await tx.select().from(geofenceConfigs).where(and(eq(geofenceConfigs.areaId, areaId), eq(geofenceConfigs.status, 'ACTIVE'), isNull(geofenceConfigs.deletedAt))).for('update');
        const values = { name: input.name, latitude: input.latitude.toFixed(6), longitude: input.longitude.toFixed(6), radiusM: input.radius_m, enforced: input.enforced, updatedAt: new Date() };
        if (current) await tx.update(geofenceConfigs).set(values).where(eq(geofenceConfigs.id, current.id));
        else await tx.insert(geofenceConfigs).values({ areaId, ...values });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.geofence.updated', entityType: 'area', entityId: areaId, before: current ? { name: current.name, radius_m: current.radiusM, enforced: current.enforced } : null, after: { name: input.name, radius_m: input.radius_m, enforced: input.enforced } });
        return input;
      });
    },
  };
}
