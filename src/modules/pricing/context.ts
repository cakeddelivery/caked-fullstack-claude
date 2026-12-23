import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { additionalCharges, commissionRules, operatingHours, serviceQuantityTiers, serviceTypes, setupCharges } from '../../db/schema.js';
import { createCache } from '../../shared/cache.js';
import { AppError } from '../../shared/errors.js';
import type { ChargeCode, ChargeRule, PricingRules, QuantityTier, Rate } from './quote.js';
import type { OperatingWindow } from './window.js';

type Store = Database | Transaction;
type PricingContext = { rates: Rate[]; rules: PricingRules; hours: OperatingWindow | null };

// Keyed by (area, service, unit): every write to one of the 6 tables below — service type, setup charge
// (ongkir), commission, operating hours, additional charge, or quantity tier — must call
// invalidatePricingCache(). Call sites: master/service.ts (updateService, createSetupCharge,
// updateSetupCharge, updateCharge, setCommission, createQuantityTier, updateQuantityTier,
// setOperatingHours) and import/sheets.ts (bulk setup-charge import).
const cache = createCache<PricingContext>();

export function invalidatePricingCache(): void { cache.clear(); }

/** Reads the master data a quote needs, at one moment, so the priced order and its snapshot agree. */
export async function loadPricingContext(store: Store, areaId: string, serviceCode: string, unit?: string | null): Promise<PricingContext> {
  return cache.getOrLoad(areaId + '|' + serviceCode + '|' + (unit ?? ''), store, () => loadFreshPricingContext(store, areaId, serviceCode, unit));
}

async function loadFreshPricingContext(store: Store, areaId: string, serviceCode: string, unit?: string | null): Promise<PricingContext> {
  const [service] = await store.select().from(serviceTypes).where(and(eq(serviceTypes.code, serviceCode), isNull(serviceTypes.deletedAt)));
  if (!service) throw new AppError(422, 'SERVICE_UNKNOWN', 'Layanan tidak dikenal.', { service_code: serviceCode });
  const rateRows = await store.select().from(setupCharges).where(and(eq(setupCharges.areaId, areaId), eq(setupCharges.status, 'ACTIVE'), isNull(setupCharges.deletedAt)));
  const [commission] = await store.select().from(commissionRules).where(and(eq(commissionRules.serviceTypeId, service.id), eq(commissionRules.status, 'ACTIVE')));
  const [hoursRow] = await store.select().from(operatingHours).where(eq(operatingHours.areaId, areaId));
  const hours: OperatingWindow | null = hoursRow ? { opensAt: hoursRow.opensAt, closesAt: hoursRow.closesAt, nightStartsAt: hoursRow.nightStartsAt, nightEndsAt: hoursRow.nightEndsAt } : null;
  const chargeRows = await store.select().from(additionalCharges);
  // Tiers of this satuan plus the ones that apply to every satuan (Owner, 6 Okt 2026).
  const tierRows = await store.select().from(serviceQuantityTiers).where(and(eq(serviceQuantityTiers.serviceCode, serviceCode), eq(serviceQuantityTiers.status, 'ACTIVE'), isNull(serviceQuantityTiers.deletedAt), or(isNull(serviceQuantityTiers.unit), unit ? eq(serviceQuantityTiers.unit, unit) : sql`false`)));
  const charges: Partial<Record<ChargeCode, ChargeRule>> = {};
  for (const row of chargeRows) {
    charges[row.code as ChargeCode] = {
      code: row.code as ChargeCode, name: row.name, calculation: row.calculation as 'RATIO' | 'FIXED', ratioPercent: row.ratioPercent === null ? null : Number(row.ratioPercent),
      minimumAmount: row.minimumAmount, fixedAmount: row.fixedAmount, thresholdAmount: row.thresholdAmount, thresholdMinutes: row.thresholdMinutes, active: row.status === 'ACTIVE',
    };
  }
  return {
    rates: rateRows.map((row) => ({ id: row.id, regionKey: row.regionKey, regionName: row.regionName, tariffType: row.tariffType as 'LAMKOT' | 'NO_LAMKOT', amount: row.amount })),
    hours,
    rules: {
      service: { id: service.id, code: service.code, name: service.name, fareRatio: Number(service.fareRatio), minimumFare: service.minimumFare, sameDirectionSurcharge: service.sameDirectionSurcharge, active: service.status === 'ACTIVE' },
      commission: { ruleId: commission?.id ?? null, percent: commission ? Number(commission.percent) : 15 },
      charges,
      quantityTiers: tierRows.map((row) => ({ minQty: row.minQty, maxQty: row.maxQty, ratioPercent: Number(row.ratioPercent), unit: row.unit ?? null, kind: row.kind as 'ORDER' | 'ITEM', amountPerItem: row.amountPerItem })),
    },
  };
}

/** Quantity tiers of several services at once, for an order that mixes services (Owner, 21 Okt 2026). */
export async function loadServiceTiers(store: Store, serviceCodes: readonly string[]): Promise<{ names: Record<string, string>; tiers: Record<string, QuantityTier[]> }> {
  const names: Record<string, string> = {};
  const tiers: Record<string, QuantityTier[]> = {};
  for (const code of new Set(serviceCodes)) {
    const [service] = await store.select({ name: serviceTypes.name }).from(serviceTypes).where(and(eq(serviceTypes.code, code), isNull(serviceTypes.deletedAt)));
    if (!service) throw new AppError(422, 'SERVICE_UNKNOWN', 'Layanan tidak dikenal.', { service_code: code });
    names[code] = service.name;
    const rows = await store.select().from(serviceQuantityTiers).where(and(eq(serviceQuantityTiers.serviceCode, code), eq(serviceQuantityTiers.status, 'ACTIVE'), isNull(serviceQuantityTiers.deletedAt)));
    tiers[code] = rows.map((row) => ({ minQty: row.minQty, maxQty: row.maxQty, ratioPercent: Number(row.ratioPercent), unit: row.unit ?? null, kind: row.kind as 'ORDER' | 'ITEM', amountPerItem: row.amountPerItem }));
  }
  return { names, tiers };
}
