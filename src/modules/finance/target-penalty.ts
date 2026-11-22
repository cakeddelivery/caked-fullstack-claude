/**
 * Denda target harian (Cak Ed, 22 Nov 2026, poin 14). "Ongkir" here is the day's omset: ongkir + charge (without parkir and purchases).
 *   - 6 order or more: free.
 *   - 4–5 order: free when the omset reaches Rp50.000, otherwise the fine.
 *   - 0–3 order: free when the omset reaches Rp150.000, otherwise the fine.
 * The fine amount stays in the master (Denda Target Harian, Rp3.000).
 */
export const TARGET_FREE_FROM_ORDERS = 6;
export const TARGET_MID_FROM_ORDERS = 4;
export const TARGET_MID_MIN_OMSET = 50_000;
export const TARGET_LOW_MIN_OMSET = 150_000;

export function targetPenaltyDue(orders: number, omset: number): boolean {
  if (orders >= TARGET_FREE_FROM_ORDERS) return false;
  if (orders >= TARGET_MID_FROM_ORDERS) return omset < TARGET_MID_MIN_OMSET;
  return omset < TARGET_LOW_MIN_OMSET;
}

/** The same rule in words, for the driver's Saldo page and the Admin master. */
export const TARGET_RULE_TEXT = 'Order 6+: Bebas. Order 4-5: Bebas Bila Ongkir+Charge Minimal Rp50.000. Order 1-3: Bebas Bila Ongkir+Charge Minimal Rp150.000.';
