import type { Database, Transaction } from '../../db/client.js';
import type { orders } from '../../db/schema.js';
import { loadPricingContext } from '../pricing/context.js';
import { ceilToThousand, rateInfo, type QuoteInput } from '../pricing/quote.js';

type Store = Database | Transaction;
type OrderRow = typeof orders.$inferSelect;

/**
 * One rule for billing a cancelled order by where the driver was (Cak Ed, 16 Nov 2026, poin 8, 17 and 19):
 * - FREE: the driver has not left yet, nothing is billed.
 * - TRANSIT: on the way to the pickup. The bill follows the driver's last region, which the driver confirms.
 * - AT_PICKUP: at the pickup or later. The full ongkir of the origin region is billed.
 * A LAMKOT order, or a driver still in a LAMKOT region, is never billed this way (Rp0).
 */
export type CancelStage = 'FREE' | 'TRANSIT' | 'AT_PICKUP';

export function cancelStage(status: string): CancelStage {
  if (status === 'GOING_TO_PICKUP') return 'TRANSIT';
  if (['ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER'].includes(status)) return 'AT_PICKUP';
  return 'FREE';
}

type Snapshot = { inputs?: Partial<QuoteInput>; service?: { code?: string } } | null;

export const isNoLamkotOrder = (order: OrderRow): boolean => (order.pricingSnapshot as Snapshot)?.inputs?.tariff_type === 'NO_LAMKOT';

/** The region the order starts from: the pickup place's own region, else the one the ongkir was priced with. */
export function originRegionOf(order: OrderRow): string | null {
  const pickup = order.pickupSnapshot as { region_name?: string | null } | null;
  return pickup?.region_name ?? (order.pricingSnapshot as Snapshot)?.inputs?.origin_region ?? null;
}

async function context(store: Store, order: OrderRow) {
  return loadPricingContext(store, order.areaId, (order.pricingSnapshot as Snapshot)?.service?.code ?? 'ED_SEND');
}

/** The NO LAMKOT regions a driver can name as the last place passed. */
export async function positionRegions(store: Store, order: OrderRow): Promise<string[]> {
  if (!isNoLamkotOrder(order)) return [];
  const { rates } = await context(store, order);
  return [...new Set(rates.filter((rate) => rate.tariffType === 'NO_LAMKOT').map((rate) => rate.regionName))].sort((a, b) => a.localeCompare(b));
}

/** True when the region is a priced NO LAMKOT region of the order's area. */
export async function isPositionRegion(store: Store, order: OrderRow, region: string): Promise<boolean> {
  const { rates } = await context(store, order);
  return Boolean(rateInfo(rates, region, 'NO_LAMKOT').noLamkot);
}

/** Ongkir billed when the order stops with the driver in `region`; never more than the order's own ongkir. */
export async function positionFee(store: Store, order: OrderRow, region: string | null): Promise<number> {
  if (!region || !isNoLamkotOrder(order)) return 0;
  const { rates, rules } = await context(store, order);
  const info = rateInfo(rates, region, 'NO_LAMKOT');
  if (!info.noLamkot) return 0;
  const fee = ceilToThousand(Math.max(rules.service.minimumFare, info.noLamkot.amount * rules.service.fareRatio));
  return Math.min(fee, order.deliveryFeeAmount);
}

/** What a customer sees before confirming a cancellation. `fee` is null while the bill still depends on the driver's confirmation. */
export async function cancelPreview(store: Store, order: OrderRow): Promise<{ stage: CancelStage; fee: number | null; needs_driver: boolean; message: string }> {
  const stage = cancelStage(order.status);
  if (stage === 'FREE' || !isNoLamkotOrder(order)) return { stage, fee: 0, needs_driver: false, message: 'Pembatalan ini tidak dikenakan biaya.' };
  if (stage === 'AT_PICKUP') {
    const fee = await positionFee(store, order, originRegionOf(order));
    return { stage, fee, needs_driver: false, message: fee > 0 ? 'Driver sudah di lokasi pickup, ongkir region asal dikenakan penuh.' : 'Pembatalan ini tidak dikenakan biaya.' };
  }
  return { stage, fee: null, needs_driver: true, message: 'Driver sedang dalam perjalanan. Biaya ditentukan dari posisi terakhir driver dan dikonfirmasi driver.' };
}
