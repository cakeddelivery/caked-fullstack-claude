import { and, asc, desc, eq, ilike, isNull, lt, or } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { additionalCharges, areas, commissionRules, customerAddresses, customers, geofenceConfigs, itemSizeTiers, merchantBranches, merchantFeeRules, operatingHours, outlets, regionBoundaries, serviceQuantityTiers, serviceTypes, serviceUnits, setupCharges } from '../../db/schema.js';
import { normalizeName } from '../catalog/service.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { countByColumn, decodeCursor, pageOf, withStats, pageOffset } from '../../shared/pagination.js';
import type { Principal } from '../auth/service.js';
import { accessContext, authorize } from '../rbac/policy.js';
import { invalidatePricingCache } from '../pricing/context.js';
import { regionKey } from './region.js';

type Store = Database | Transaction;
const changed = <T extends object>(before: T, after: T): { before: Partial<T>; after: Partial<T> } => {
  const from: Partial<T> = {}; const to: Partial<T> = {};
  for (const key of Object.keys(after) as (keyof T)[]) if (before[key] !== after[key]) { from[key] = before[key]; to[key] = after[key]; }
  return { before: from, after: to };
};

const shapeSizeTier = (row: typeof itemSizeTiers.$inferSelect) => ({ id: row.id, kind: row.kind as 'DIMENSION' | 'WEIGHT' | 'SIDE', min_value: Number(row.minValue), max_value: Number(row.maxValue), amount: row.amount, ratio_percent: Number(row.ratioPercent), status: row.status });

export function createMasterService(db: Database) {
  const read = (principal: Principal) => authorize(db, principal.userId, principal.sessionId, 'masterdata.read');
  /** Lists shown only on the Pengaturan menu; Admin OPS has no access to them (Cak Ed, 27 Des 2026). */
  const readSettings = (principal: Principal) => authorize(db, principal.userId, principal.sessionId, 'settings.tariff.read');
  /** Tariff, service and commission changes are CRITICAL (APPROVAL_MATRIX.md §3.1): Owner authority plus fresh verification. */
  const write = (tx: Transaction, principal: Principal) => authorize(tx, principal.userId, principal.sessionId, 'masterdata.manage', true);

  const serviceView = (row: typeof serviceTypes.$inferSelect) => ({
    id: row.id, code: row.code, name: row.name, description: row.description, service_family: row.serviceFamily, fare_ratio: Number(row.fareRatio), minimum_fare: row.minimumFare,
    same_direction_surcharge: row.sameDirectionSurcharge, status: row.status, sort_order: row.sortOrder,
  });
  const chargeView = (row: typeof additionalCharges.$inferSelect) => ({
    id: row.id, code: row.code, name: row.name, calculation: row.calculation, ratio_percent: row.ratioPercent === null ? null : Number(row.ratioPercent), minimum_amount: row.minimumAmount,
    fixed_amount: row.fixedAmount, threshold_amount: row.thresholdAmount, threshold_minutes: row.thresholdMinutes, status: row.status,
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
      if (!context.permissionKeys.some((key) => key === 'masterdata.read' || key === 'drivers.applications.review' || key === 'merchant.manage.own')) throw new AppError(403, 'FORBIDDEN', 'Permission yang sesuai diperlukan.');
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
      await readSettings(principal);
      const rows = await db.select().from(serviceTypes).where(isNull(serviceTypes.deletedAt)).orderBy(asc(serviceTypes.sortOrder), asc(serviceTypes.name));
      const rules = await db.select().from(commissionRules).where(eq(commissionRules.status, 'ACTIVE'));
      const percentOf = new Map(rules.map((rule) => [rule.serviceTypeId, Number(rule.percent)]));
      return rows.map((row) => ({ ...serviceView(row), commission_percent: percentOf.get(row.id) ?? null }));
    },
    async updateService(principal: Principal, serviceId: string, input: { name?: string | undefined; description?: string | undefined; fare_ratio?: number | undefined; minimum_fare?: number | undefined; same_direction_surcharge?: number | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
      const result = await db.transaction(async (tx) => {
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
      invalidatePricingCache();
      return result;
    },

    // ---- Setup charges (ongkir per region) -------------------------------------------------------
    async listSetupCharges(principal: Principal, query: { q?: string | undefined; tariff_type?: 'LAMKOT' | 'NO_LAMKOT' | undefined; status: 'ACTIVE' | 'INACTIVE'; area_id?: string | undefined; limit: number; cursor?: string | undefined }) {
      await readSettings(principal);
      const cursor = decodeCursor(query.cursor);
      const term = query.q ? '%' + query.q.replace(/[%_\\]/g, '\\$&') + '%' : null;
      const rows = await db.select().from(setupCharges).where(and(
        isNull(setupCharges.deletedAt), eq(setupCharges.status, query.status), query.tariff_type ? eq(setupCharges.tariffType, query.tariff_type) : undefined, query.area_id ? eq(setupCharges.areaId, query.area_id) : undefined,
        term ? ilike(setupCharges.regionName, term) : undefined,
        cursor ? or(lt(setupCharges.updatedAt, new Date(cursor.t)), and(eq(setupCharges.updatedAt, new Date(cursor.t)), lt(setupCharges.id, cursor.id))) : undefined,
      )).orderBy(desc(setupCharges.updatedAt), desc(setupCharges.id)).limit(query.limit + 1).offset(pageOffset(query));
      const scope = and(isNull(setupCharges.deletedAt), query.tariff_type ? eq(setupCharges.tariffType, query.tariff_type) : undefined, query.area_id ? eq(setupCharges.areaId, query.area_id) : undefined, term ? ilike(setupCharges.regionName, term) : undefined);
      return withStats(pageOf(rows.map(setupView), query.limit, (row) => ({ t: new Date(row.updated_at).toISOString(), id: row.id })), { counts: await countByColumn(db, setupCharges, setupCharges.status, scope) });
    },
    async createSetupCharge(principal: Principal, input: { area_id: string; region_name: string; tariff_type: 'LAMKOT' | 'NO_LAMKOT'; amount: number }, requestId: string) {
      const result = await db.transaction(async (tx) => {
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
      invalidatePricingCache();
      return result;
    },
    async updateSetupCharge(principal: Principal, chargeId: string, input: { region_name?: string | undefined; amount?: number | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
      const result = await db.transaction(async (tx) => {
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
        if (!key) throw new AppError(400, 'VALIDATION_ERROR', 'Nama region tidak valid.', [{ field: 'region_name', code: 'invalid_string' }]);
        const [updated] = await tx.update(setupCharges).set({ ...next, regionKey: key, updatedAt: new Date(), ...(next.status === 'INACTIVE' && row.status === 'ACTIVE' ? { effectiveEnd: new Date() } : {}) }).where(eq(setupCharges.id, chargeId)).returning();
        if (key !== row.regionKey) await renameRegionReferences(tx, row.areaId, row.regionKey, next.regionName, key);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.setup_charge.updated', entityType: 'setup_charge', entityId: chargeId, ...changed({ regionName: row.regionName, amount: row.amount, status: row.status }, next) });
        return setupView(updated!);
      });
      invalidatePricingCache();
      return result;
    },

    // ---- Additional charges ----------------------------------------------------------------------
    async listCharges(principal: Principal) {
      await readSettings(principal);
      return (await db.select().from(additionalCharges).orderBy(asc(additionalCharges.code))).map(chargeView);
    },
    async updateCharge(principal: Principal, code: string, input: { name?: string | undefined; ratio_percent?: number | undefined; minimum_amount?: number | undefined; fixed_amount?: number | undefined; threshold_amount?: number | undefined; threshold_minutes?: number | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
      const result = await db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const [row] = await tx.select().from(additionalCharges).where(eq(additionalCharges.code, code)).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Biaya tambahan tidak ditemukan.');
        if (row.calculation === 'FIXED' && (input.ratio_percent !== undefined || input.minimum_amount !== undefined)) throw new AppError(422, 'CHARGE_KIND_MISMATCH', 'Biaya ini bernilai tetap; ubah nominal tetapnya.');
        if (row.calculation === 'RATIO' && input.fixed_amount !== undefined) throw new AppError(422, 'CHARGE_KIND_MISMATCH', 'Biaya ini berbasis persentase; ubah persentase dan minimumnya.');
        const next = {
          name: input.name ?? row.name, ratioPercent: input.ratio_percent === undefined ? row.ratioPercent : String(input.ratio_percent), minimumAmount: input.minimum_amount ?? row.minimumAmount,
          fixedAmount: input.fixed_amount ?? row.fixedAmount, thresholdAmount: input.threshold_amount ?? row.thresholdAmount, thresholdMinutes: input.threshold_minutes ?? row.thresholdMinutes, status: input.status ?? row.status,
        };
        const [updated] = await tx.update(additionalCharges).set({ ...next, updatedAt: new Date() }).where(eq(additionalCharges.code, code)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.additional_charge.updated', entityType: 'additional_charge', entityId: row.id, ...changed({ name: row.name, ratioPercent: row.ratioPercent, minimumAmount: row.minimumAmount, fixedAmount: row.fixedAmount, thresholdAmount: row.thresholdAmount, thresholdMinutes: row.thresholdMinutes, status: row.status }, next) });
        return chargeView(updated!);
      });
      invalidatePricingCache();
      return result;
    },

    // ---- Commission (versioned: a change supersedes, never overwrites) --------------------------
    async commissionHistory(principal: Principal, serviceId: string) {
      await readSettings(principal);
      const rows = await db.select().from(commissionRules).where(eq(commissionRules.serviceTypeId, serviceId)).orderBy(desc(commissionRules.effectiveStart));
      return rows.map((row) => ({ id: row.id, percent: Number(row.percent), status: row.status, effective_start: row.effectiveStart, effective_end: row.effectiveEnd }));
    },
    async setCommission(principal: Principal, serviceId: string, percent: number, requestId: string) {
      const result = await db.transaction(async (tx) => {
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
      if (!result.unchanged) invalidatePricingCache();
      return result;
    },

    // ---- Merchant admin fee (Owner-only, versioned like commission above — AGENTS.md §6.1) ------
    async merchantFeeHistory(principal: Principal) {
      await readSettings(principal);
      const rows = await db.select().from(merchantFeeRules).orderBy(desc(merchantFeeRules.effectiveStart));
      return rows.map((row) => ({ id: row.id, amount: row.amount, status: row.status, effective_start: row.effectiveStart, effective_end: row.effectiveEnd }));
    },
    async setMerchantFee(principal: Principal, amount: number, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const [current] = await tx.select().from(merchantFeeRules).where(eq(merchantFeeRules.status, 'ACTIVE')).for('update');
        if (current && current.amount === amount) return { id: current.id, amount, status: current.status, unchanged: true };
        const now = new Date();
        if (current) await tx.update(merchantFeeRules).set({ status: 'SUPERSEDED', effectiveEnd: now }).where(eq(merchantFeeRules.id, current.id));
        const [created] = await tx.insert(merchantFeeRules).values({ amount, effectiveStart: now, createdBy: actor.user.id }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.merchant_fee.changed', entityType: 'merchant_fee_rule', entityId: created!.id, before: { amount: current?.amount ?? null }, after: { amount } });
        return { id: created!.id, amount, status: created!.status, unchanged: false };
      });
    },

    // ---- Service units (Satuan per Layanan, driver order form) ----------------------------------
    async listUnits(principal: Principal) {
      await read(principal);
      const rows = await db.select().from(serviceUnits).where(isNull(serviceUnits.deletedAt)).orderBy(asc(serviceUnits.serviceFamily), asc(serviceUnits.sortOrder), asc(serviceUnits.name));
      return rows.map((row) => ({ id: row.id, service_family: row.serviceFamily, name: row.name, sort_order: row.sortOrder, status: row.status }));
    },
    async createUnit(principal: Principal, input: { service_family: 'FOOD' | 'SHOP' | 'DELIVERY' | 'BIKE' | 'CAR' | 'HEWAN' | 'RANDOM_SARAN' | 'RANDOM_LARANG'; name: string; sort_order: number }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const normalized = normalizeName(input.name);
        const [duplicate] = await tx.select({ id: serviceUnits.id }).from(serviceUnits).where(and(eq(serviceUnits.serviceFamily, input.service_family), eq(serviceUnits.nameNormalized, normalized), isNull(serviceUnits.deletedAt)));
        if (duplicate) throw new AppError(409, 'UNIT_NAME_TAKEN', 'Satuan ini sudah ada untuk keluarga layanan tersebut.');
        const [created] = await tx.insert(serviceUnits).values({ serviceFamily: input.service_family, name: input.name, nameNormalized: normalized, sortOrder: input.sort_order }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.unit.created', entityType: 'service_unit', entityId: created!.id, after: input });
        return { id: created!.id, service_family: created!.serviceFamily, name: created!.name, sort_order: created!.sortOrder, status: created!.status };
      });
    },
    async updateUnit(principal: Principal, unitId: string, input: { name?: string | undefined; sort_order?: number | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const [row] = await tx.select().from(serviceUnits).where(and(eq(serviceUnits.id, unitId), isNull(serviceUnits.deletedAt))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Satuan tidak ditemukan.');
        const next = { name: input.name ?? row.name, sortOrder: input.sort_order ?? row.sortOrder, status: input.status ?? row.status };
        const normalized = normalizeName(next.name);
        if (normalized !== row.nameNormalized) {
          const [clash] = await tx.select({ id: serviceUnits.id }).from(serviceUnits).where(and(eq(serviceUnits.serviceFamily, row.serviceFamily), eq(serviceUnits.nameNormalized, normalized), isNull(serviceUnits.deletedAt)));
          if (clash) throw new AppError(409, 'UNIT_NAME_TAKEN', 'Satuan ini sudah ada untuk keluarga layanan tersebut.');
        }
        const [updated] = await tx.update(serviceUnits).set({ ...next, nameNormalized: normalized, updatedAt: new Date() }).where(eq(serviceUnits.id, unitId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.unit.updated', entityType: 'service_unit', entityId: unitId, ...changed({ name: row.name, sortOrder: row.sortOrder, status: row.status }, next) });
        return { id: updated!.id, service_family: updated!.serviceFamily, name: updated!.name, sort_order: updated!.sortOrder, status: updated!.status };
      });
    },

    // ---- Quantity-based charge tiers (per service, "biaya jumlah order") ------------------------
    async listQuantityTiers(principal: Principal) {
      await readSettings(principal);
      const rows = await db.select().from(serviceQuantityTiers).where(isNull(serviceQuantityTiers.deletedAt)).orderBy(asc(serviceQuantityTiers.serviceCode), asc(serviceQuantityTiers.minQty));
      return rows.map((row) => ({ id: row.id, service_code: row.serviceCode, unit: row.unit, min_qty: row.minQty, max_qty: row.maxQty, ratio_percent: Number(row.ratioPercent), kind: row.kind, amount_per_item: row.amountPerItem, status: row.status }));
    },
    async createQuantityTier(principal: Principal, input: { service_code: string; unit?: string | null | undefined; min_qty: number; max_qty: number | null; ratio_percent: number; kind?: 'ORDER' | 'ITEM' | undefined; amount_per_item?: number | undefined }, requestId: string) {
      const result = await db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const [service] = await tx.select({ id: serviceTypes.id }).from(serviceTypes).where(and(eq(serviceTypes.code, input.service_code), isNull(serviceTypes.deletedAt)));
        if (!service) throw new AppError(404, 'NOT_FOUND', 'Layanan tidak ditemukan.');
        if (input.max_qty !== null && input.max_qty < input.min_qty) throw new AppError(422, 'VALIDATION_ERROR', 'Qty sampai harus lebih besar atau sama dengan qty dari.');
        if (input.kind === 'ITEM' && !((input.amount_per_item ?? 0) > 0)) throw new AppError(422, 'VALIDATION_ERROR', 'Biaya per item wajib diisi untuk tingkatan jumlah item.');
        const [created] = await tx.insert(serviceQuantityTiers).values({ serviceCode: input.service_code, unit: input.unit ?? null, minQty: input.min_qty, maxQty: input.max_qty, ratioPercent: String(input.ratio_percent), kind: input.kind ?? 'ORDER', amountPerItem: input.amount_per_item ?? 0 }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.quantity_tier.created', entityType: 'service_quantity_tier', entityId: created!.id, after: input });
        return { id: created!.id, service_code: created!.serviceCode, unit: created!.unit, min_qty: created!.minQty, max_qty: created!.maxQty, ratio_percent: Number(created!.ratioPercent), kind: created!.kind, amount_per_item: created!.amountPerItem, status: created!.status };
      });
      invalidatePricingCache();
      return result;
    },
    async updateQuantityTier(principal: Principal, tierId: string, input: { unit?: string | null | undefined; min_qty?: number | undefined; max_qty?: number | null | undefined; ratio_percent?: number | undefined; amount_per_item?: number | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
      const result = await db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const [row] = await tx.select().from(serviceQuantityTiers).where(and(eq(serviceQuantityTiers.id, tierId), isNull(serviceQuantityTiers.deletedAt))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Tingkatan tidak ditemukan.');
        const next = { unit: input.unit === undefined ? row.unit : input.unit, minQty: input.min_qty ?? row.minQty, maxQty: input.max_qty === undefined ? row.maxQty : input.max_qty, ratioPercent: input.ratio_percent === undefined ? row.ratioPercent : String(input.ratio_percent), amountPerItem: input.amount_per_item ?? row.amountPerItem, status: input.status ?? row.status };
        if (next.maxQty !== null && next.maxQty < next.minQty) throw new AppError(422, 'VALIDATION_ERROR', 'Qty sampai harus lebih besar atau sama dengan qty dari.');
        const [updated] = await tx.update(serviceQuantityTiers).set({ ...next, updatedAt: new Date() }).where(eq(serviceQuantityTiers.id, tierId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.quantity_tier.updated', entityType: 'service_quantity_tier', entityId: tierId, ...changed({ unit: row.unit, minQty: row.minQty, maxQty: row.maxQty, ratioPercent: row.ratioPercent, amountPerItem: row.amountPerItem, status: row.status }, next) });
        return { id: updated!.id, service_code: updated!.serviceCode, unit: updated!.unit, min_qty: updated!.minQty, max_qty: updated!.maxQty, ratio_percent: Number(updated!.ratioPercent), kind: updated!.kind, amount_per_item: updated!.amountPerItem, status: updated!.status };
      });
      invalidatePricingCache();
      return result;
    },

    // ---- Ed Send item validation tiers (volumetric kg / real kg -> charge) ---------------------
    async listItemSizeTiers(principal: Principal) {
      await readSettings(principal);
      const rows = await db.select().from(itemSizeTiers).where(isNull(itemSizeTiers.deletedAt)).orderBy(asc(itemSizeTiers.kind), asc(itemSizeTiers.minValue));
      return rows.map(shapeSizeTier);
    },
    async createItemSizeTier(principal: Principal, input: { kind: 'DIMENSION' | 'WEIGHT' | 'SIDE'; min_value: number; max_value: number; amount: number; ratio_percent?: number | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const [created] = await tx.insert(itemSizeTiers).values({ kind: input.kind, minValue: String(input.min_value), maxValue: String(input.max_value), amount: input.amount, ratioPercent: String(input.ratio_percent ?? 0) }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.item_size_tier.created', entityType: 'item_size_tier', entityId: created!.id, after: input });
        return shapeSizeTier(created!);
      });
    },
    async updateItemSizeTier(principal: Principal, tierId: string, input: { min_value?: number | undefined; max_value?: number | undefined; amount?: number | undefined; ratio_percent?: number | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        const [row] = await tx.select().from(itemSizeTiers).where(and(eq(itemSizeTiers.id, tierId), isNull(itemSizeTiers.deletedAt))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Tingkatan tidak ditemukan.');
        const next = { minValue: input.min_value === undefined ? row.minValue : String(input.min_value), maxValue: input.max_value === undefined ? row.maxValue : String(input.max_value), amount: input.amount ?? row.amount, ratioPercent: input.ratio_percent === undefined ? row.ratioPercent : String(input.ratio_percent), status: input.status ?? row.status };
        if (Number(next.maxValue) <= Number(next.minValue)) throw new AppError(422, 'VALIDATION_ERROR', 'Batas atas harus lebih besar dari batas bawah.');
        const [updated] = await tx.update(itemSizeTiers).set({ ...next, updatedAt: new Date() }).where(eq(itemSizeTiers.id, tierId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.item_size_tier.updated', entityType: 'item_size_tier', entityId: tierId, ...changed({ minValue: row.minValue, maxValue: row.maxValue, amount: row.amount, ratioPercent: row.ratioPercent, status: row.status }, next) });
        return shapeSizeTier(updated!);
      });
    },

    // ---- Operating hours and geofence (one record per area) --------------------------------------
    async getAreaSettings(principal: Principal, areaId: string) {
      await readSettings(principal);
      await activeArea(db, areaId);
      const [hours] = await db.select().from(operatingHours).where(eq(operatingHours.areaId, areaId));
      const [fence] = await db.select().from(geofenceConfigs).where(and(eq(geofenceConfigs.areaId, areaId), eq(geofenceConfigs.status, 'ACTIVE'), isNull(geofenceConfigs.deletedAt)));
      return {
        operating_hours: hours ? { opens_at: hours.opensAt, closes_at: hours.closesAt, night_starts_at: hours.nightStartsAt, night_ends_at: hours.nightEndsAt } : null,
        geofence: fence ? { name: fence.name, latitude: Number(fence.latitude), longitude: Number(fence.longitude), radius_m: fence.radiusM, enforced: fence.enforced } : null,
      };
    },
    async setOperatingHours(principal: Principal, areaId: string, input: { opens_at: string; closes_at: string; night_starts_at: string; night_ends_at: string }, requestId: string) {
      const result = await db.transaction(async (tx) => {
        const actor = await write(tx, principal);
        await activeArea(tx, areaId);
        const [before] = await tx.select().from(operatingHours).where(eq(operatingHours.areaId, areaId));
        const values = { opensAt: input.opens_at, closesAt: input.closes_at, nightStartsAt: input.night_starts_at, nightEndsAt: input.night_ends_at, updatedBy: actor.user.id, updatedAt: new Date() };
        await tx.insert(operatingHours).values({ areaId, ...values }).onConflictDoUpdate({ target: operatingHours.areaId, set: values });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'master.operating_hours.updated', entityType: 'area', entityId: areaId, before: before ? { opens_at: before.opensAt, closes_at: before.closesAt, night_starts_at: before.nightStartsAt, night_ends_at: before.nightEndsAt } : null, after: input });
        return input;
      });
      invalidatePricingCache();
      return result;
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

/** Internal lookup for Marketplace checkout (orders/service.ts) — no RBAC, since the caller there is snapshotting
 * the current rate onto a Customer's own order, not reading Owner-only master data for display. */
export async function loadActiveMerchantFee(store: Database | Transaction): Promise<number> {
  const [row] = await store.select({ amount: merchantFeeRules.amount }).from(merchantFeeRules).where(eq(merchantFeeRules.status, 'ACTIVE'));
  return row?.amount ?? 0;
}

/**
 * Cak Ed, 23 Nov 2026: fixing a misspelt region name in Master Ongkir must not orphan what points at it. Once no tariff uses the old name any
 * more, saved addresses, outlets and merchant branches follow the new name, and the Peta Region boundary moves along (unless the new name
 * already has one). Orders keep their snapshot.
 */
async function renameRegionReferences(tx: Transaction, areaId: string, oldKey: string, newName: string, newKey: string): Promise<void> {
  const [stillUsed] = await tx.select({ id: setupCharges.id }).from(setupCharges).where(and(eq(setupCharges.areaId, areaId), eq(setupCharges.regionKey, oldKey), isNull(setupCharges.deletedAt))).limit(1);
  if (stillUsed) return;
  const hint = '%' + oldKey.split(' ')[0]!.replace(/[%_\\]/g, '') + '%';
  for (const table of [customers, customerAddresses, outlets, merchantBranches] as const) {
    const rows = await tx.select({ id: table.id, name: table.regionName }).from(table).where(ilike(table.regionName, hint));
    const ids = rows.filter((item) => item.name && regionKey(item.name) === oldKey).map((item) => item.id);
    for (const rowId of ids) await tx.update(table).set({ regionName: newName }).where(eq(table.id, rowId));
  }
  const [taken] = await tx.select({ id: regionBoundaries.id }).from(regionBoundaries).where(and(eq(regionBoundaries.areaId, areaId), eq(regionBoundaries.regionKey, newKey), isNull(regionBoundaries.deletedAt))).limit(1);
  if (!taken) await tx.update(regionBoundaries).set({ regionKey: newKey, regionName: newName }).where(and(eq(regionBoundaries.areaId, areaId), eq(regionBoundaries.regionKey, oldKey), isNull(regionBoundaries.deletedAt)));
}
