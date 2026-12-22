import { sql } from 'drizzle-orm';
import { orders } from '../../db/schema.js';

/**
 * What the driver pays the store for a Marketplace order: the shopping minus the store's own promo (Cak Ed, 22 Des 2026: a promo made by the
 * Merchant is paid by the Merchant). The customer's bill is already cut by the promo, so the driver keeps the full ongkir.
 * Null when no Merchant sells through the app.
 */
export const storePayable = (order: { merchantBranchId: string | null; subtotalAmount: number; promoDiscountAmount: number }): number | null =>
  (order.merchantBranchId ? Math.max(0, order.subtotalAmount - order.promoDiscountAmount) : null);

/** The same amount summed over orders of a Merchant: their real sales. */
export const storeSalesSum = sql<number>`coalesce(sum(greatest(${orders.subtotalAmount} - ${orders.promoDiscountAmount}, 0)), 0)::int`;
