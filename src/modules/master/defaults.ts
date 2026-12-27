import { and, eq, isNull } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { additionalCharges, areas, cancelReasons, commissionRules, itemSizeTiers, merchantFeeRules, operatingHours, ratingConfigs, rewardRules, serviceTypes, serviceUnits } from '../../db/schema.js';
import { normalizeName } from '../catalog/service.js';

type Store = Database | Transaction;

/** Service catalogue from DATABASE.md §6.3. Ratio and minimum start neutral; the Owner sets real values. */
export const SERVICE_DEFAULTS = [
  { code: 'ED_FOOD', name: 'Ed Food', family: 'MARKETPLACE', sameDirectionSurcharge: 4000, sortOrder: 1 },
  { code: 'ED_BIKE', name: 'Ed Bike', family: 'RIDE', sameDirectionSurcharge: 0, sortOrder: 2 },
  { code: 'ED_SEND', name: 'Ed Send', family: 'DELIVERY', sameDirectionSurcharge: 4000, sortOrder: 3 },
  { code: 'ED_SHOP', name: 'Ed Shop', family: 'MARKETPLACE', sameDirectionSurcharge: 4000, sortOrder: 4 },
  { code: 'ED_CAR', name: 'Ed Car', family: 'RIDE', sameDirectionSurcharge: 0, sortOrder: 5 },
  // Ed-Random (Cak Ed, 9 Des 2026): bantuan harian, ongkir dari wilayah lokasi bantuan, pengali 1x, minimum Rp7.000.
  { code: 'ED_RANDOM', name: 'Ed-Random', family: 'TASK', sameDirectionSurcharge: 0, sortOrder: 6, minimumFare: 7000 },
  // Tarik/Setor Tunai (Cak Ed, 23 Des 2026): one address, ongkir from its region plus the flat Biaya Admin.
  { code: 'ED_CASH', name: 'Tarik/Setor Tunai', family: 'TASK', sameDirectionSurcharge: 0, sortOrder: 7, minimumFare: 7000 },
] as const;

/**
 * Charge and commission starting values carried over from the legacy application's built-in defaults
 * (Transaksi.js). They are data, not code: the Owner can change every one without a release.
 */
export const CHARGE_DEFAULTS = [
  { code: 'ORDER', name: 'Biaya per order', calculation: 'RATIO', ratioPercent: '30', minimumAmount: 4000, fixedAmount: null, thresholdAmount: null },
  { code: 'EXTRA_STOP', name: 'Tambah tempat', calculation: 'FIXED', ratioPercent: null, minimumAmount: 0, fixedAmount: 4000, thresholdAmount: null },
  { code: 'WAITING', name: 'Waktu tunggu (per 30 menit)', calculation: 'FIXED', ratioPercent: null, minimumAmount: 0, fixedAmount: 5000, thresholdAmount: null, thresholdMinutes: 30 },
  { code: 'NIGHT', name: 'Charge malam', calculation: 'RATIO', ratioPercent: '20', minimumAmount: 0, fixedAmount: null, thresholdAmount: 20000 },
  { code: 'RAIN', name: 'Charge hujan', calculation: 'RATIO', ratioPercent: '30', minimumAmount: 3000, fixedAmount: null, thresholdAmount: null },
  { code: 'OUT_OF_OPERATION', name: 'Luar jam operasional', calculation: 'RATIO', ratioPercent: '30', minimumAmount: 5000, fixedAmount: null, thresholdAmount: null },
  { code: 'ROUND_TRIP', name: 'Pulang-pergi (PP)', calculation: 'RATIO', ratioPercent: '50', minimumAmount: 4000, fixedAmount: null, thresholdAmount: null },
  // Fee Khusus Ed-Random (Cak Ed, 9 Des 2026): tetap Rp10.000, Admin bisa mengganti di Master Data.
  { code: 'SPECIAL_FEE', name: 'Biaya Layanan (Ed-Random)', calculation: 'FIXED', ratioPercent: null, minimumAmount: 0, fixedAmount: 10000, thresholdAmount: null },
  { code: 'CASH_ADMIN', name: 'Biaya Admin (Tarik/Setor Tunai)', calculation: 'FIXED', ratioPercent: null, minimumAmount: 0, fixedAmount: 5000, thresholdAmount: null },
] as const;

export const DEFAULT_COMMISSION_PERCENT = '15';

/** Owner decision, 27 Sep 2026: Cak Ed keeps a flat Rp500 admin fee from every completed Marketplace transaction. */
export const DEFAULT_MERCHANT_FEE_AMOUNT = 500;

/** Loyalty program values from the legacy app (10 orders in 90 days earns 10% of ongkir). Validity is left open until the Owner sets it. */
export const LOYALTY_DEFAULT = { code: 'FREE_SHIPPING_LOYALTY', name: 'Gratis ongkir pelanggan setia', minOrders: 10, windowDays: 90, rewardPercent: '10', roundTo: 1000 } as const;

/** Units the driver order form offers, grouped by service (Food, Shop, Send, Bike, Car are separate groups; the DB column keeps the name service_family). Owner-managed afterwards via Master Data. */
export const UNIT_DEFAULTS = [
  { family: 'FOOD', name: 'Porsi', sortOrder: 1 }, { family: 'FOOD', name: 'Pcs', sortOrder: 2 }, { family: 'FOOD', name: 'Box', sortOrder: 3 },
  { family: 'SHOP', name: 'Porsi', sortOrder: 1 }, { family: 'SHOP', name: 'Pcs', sortOrder: 2 }, { family: 'SHOP', name: 'Box', sortOrder: 3 },
  { family: 'DELIVERY', name: 'Pcs', sortOrder: 1 }, { family: 'DELIVERY', name: 'Paket', sortOrder: 2 }, { family: 'DELIVERY', name: 'Karton', sortOrder: 3 }, { family: 'DELIVERY', name: 'Dokumen', sortOrder: 4 },
  { family: 'BIKE', name: 'Penumpang', sortOrder: 1 }, { family: 'CAR', name: 'Penumpang', sortOrder: 1 },
] as const;

/** Structured cancellation reasons (AGENTS.md §5.5). Only "Lokasi tidak ditemukan" carries a fee: 100% of the ongkir. */
export const CANCEL_REASON_DEFAULTS = [
  { code: 'LOCATION_NOT_FOUND', label: 'Lokasi tidak ditemukan', feePercent: 100, sortOrder: 1 },
  { code: 'CUSTOMER_NOT_RESPONDING', label: 'Customer tidak merespons', feePercent: 0, sortOrder: 2 },
  { code: 'CUSTOMER_CHANGED_MIND', label: 'Customer membatalkan pesanan', feePercent: 0, sortOrder: 3 },
  { code: 'MERCHANT_CLOSED', label: 'Toko atau merchant tutup', feePercent: 0, sortOrder: 4 },
  // Outlet Menyusul (Cak Ed, 29 Nov 2026): the driver searched and found no outlet; no fee for the customer.
  { code: 'OUTLET_NOT_FOUND', label: 'Outlet tidak ditemukan', feePercent: 0, allowedActors: 'DRIVER,ADMIN', sortOrder: 4 },
  { code: 'PRODUCT_EMPTY', label: 'Semua produk kosong', feePercent: 0, allowedActors: 'DRIVER,ADMIN', sortOrder: 4 },
  { code: 'VEHICLE_ISSUE', label: 'Kendala kendaraan driver', feePercent: 0, sortOrder: 5 },
  { code: 'OTHER', label: 'Alasan lain (wajib dijelaskan)', feePercent: 0, sortOrder: 6 },
  // Owner decision, 27 Sep 2026: Merchant menolak order Marketplace langsung membatalkan order (bukan
  // dikembalikan ke Admin) — tanpa biaya, karena bukan kesalahan Customer atau Driver.
  { code: 'MERCHANT_REJECTED', label: 'Ditolak Merchant', feePercent: 0, allowedActors: 'MERCHANT', sortOrder: 7 },
] as const;

/** Idempotent: creates whatever is missing and never overwrites what an admin has edited. */
/** Owner decision, 28 Sep 2026: volumetric kg and real kg 10-19 cost Rp5.000, 20-30 cost Rp10.000; editable in Master Data. */
const ITEM_SIZE_DEFAULTS = (['DIMENSION', 'WEIGHT'] as const).flatMap((kind) => [
  { kind, minValue: '10', maxValue: '20', amount: 5000 },
  { kind, minValue: '20', maxValue: '30', amount: 10000 },
]);

export async function ensureMasterDefaults(store: Store): Promise<void> {
  for (const item of SERVICE_DEFAULTS) {
    await store.insert(serviceTypes).values({ code: item.code, name: item.name, serviceFamily: item.family, sameDirectionSurcharge: item.sameDirectionSurcharge, sortOrder: item.sortOrder, ...('minimumFare' in item ? { minimumFare: item.minimumFare } : {}) }).onConflictDoNothing({ target: serviceTypes.code });
  }
  for (const item of CHARGE_DEFAULTS) await store.insert(additionalCharges).values(item).onConflictDoNothing({ target: additionalCharges.code });
  for (const item of UNIT_DEFAULTS) {
    const normalized = normalizeName(item.name);
    const [existing] = await store.select({ id: serviceUnits.id }).from(serviceUnits).where(and(eq(serviceUnits.serviceFamily, item.family), eq(serviceUnits.nameNormalized, normalized), isNull(serviceUnits.deletedAt)));
    if (!existing) await store.insert(serviceUnits).values({ serviceFamily: item.family, name: item.name, nameNormalized: normalized, sortOrder: item.sortOrder });
  }
  await store.insert(rewardRules).values(LOYALTY_DEFAULT).onConflictDoNothing({ target: rewardRules.code });
  for (const item of CANCEL_REASON_DEFAULTS) await store.insert(cancelReasons).values(item).onConflictDoNothing({ target: cancelReasons.code });
  const services = await store.select({ id: serviceTypes.id }).from(serviceTypes);
  for (const service of services) {
    const [active] = await store.select({ id: commissionRules.id }).from(commissionRules).where(and(eq(commissionRules.serviceTypeId, service.id), eq(commissionRules.status, 'ACTIVE')));
    if (!active) await store.insert(commissionRules).values({ serviceTypeId: service.id, percent: DEFAULT_COMMISSION_PERCENT });
  }
  for (const area of await store.select({ id: areas.id }).from(areas).where(isNull(areas.deletedAt))) {
    await store.insert(operatingHours).values({ areaId: area.id }).onConflictDoNothing({ target: operatingHours.areaId });
  }
  const [anySizeTier] = await store.select({ id: itemSizeTiers.id }).from(itemSizeTiers).limit(1);
  if (!anySizeTier) await store.insert(itemSizeTiers).values(ITEM_SIZE_DEFAULTS);
  const [activeFee] = await store.select({ id: merchantFeeRules.id }).from(merchantFeeRules).where(eq(merchantFeeRules.status, 'ACTIVE'));
  if (!activeFee) await store.insert(merchantFeeRules).values({ amount: DEFAULT_MERCHANT_FEE_AMOUNT });
  // Was only ever created lazily, on first read, by insights/service.ts's own `config()` — this just does the same
  // `.values({})` (every column keeps its schema default) up front, so a fresh environment never has to hit that
  // path first for the row to exist (bulk import's rating sheet, for one, reads it directly without going through insights).
  const [anyRatingConfig] = await store.select({ id: ratingConfigs.id }).from(ratingConfigs).limit(1);
  if (!anyRatingConfig) await store.insert(ratingConfigs).values({});
}
