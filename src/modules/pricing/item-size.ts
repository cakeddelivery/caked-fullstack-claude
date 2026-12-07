import { and, eq, isNull } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { itemSizeTiers } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';

export const VOLUMETRIC_DIVISOR = 6000;
export type SizeTier = { kind: 'DIMENSION' | 'WEIGHT' | 'SIDE'; minValue: number; maxValue: number; amount: number };
export type ItemSizeInput = { length_cm: number; width_cm: number; height_cm: number; weight_kg: number };
export type ItemSizeResult = { volumetric_kg: number; dimension_charge: number; weight_charge: number; side_charge: number; charge: number; basis: 'DIMENSION' | 'WEIGHT' | 'SIDE' | 'NONE'; longest_side_cm: number };

const round2 = (value: number) => Math.round(value * 100) / 100;

export async function loadItemSizeTiers(store: Database | Transaction): Promise<SizeTier[]> {
  const rows = await store.select().from(itemSizeTiers).where(and(eq(itemSizeTiers.status, 'ACTIVE'), isNull(itemSizeTiers.deletedAt)));
  return rows.map((row) => ({ kind: row.kind as SizeTier['kind'], minValue: Number(row.minValue), maxValue: Number(row.maxValue), amount: row.amount }));
}

function chargeFor(tiers: readonly SizeTier[], kind: SizeTier['kind'], value: number, label: string, clampToTop = false): number {
  const own = tiers.filter((tier) => tier.kind === kind);
  if (!own.length) return 0;
  const ceiling = Math.max(...own.map((tier) => tier.maxValue));
  if (value > ceiling && clampToTop) return Math.max(...own.filter((tier) => tier.maxValue === ceiling).map((tier) => tier.amount));
  if (value > ceiling) throw new AppError(422, 'ITEM_TOO_LARGE', label + ' melebihi batas ' + ceiling + ' untuk order Ed Send. Hubungi Admin untuk penanganan khusus.', { kind, value, limit: ceiling });
  const tier = own.find((row) => value >= row.minValue && (value < row.maxValue || (value === ceiling && row.maxValue === ceiling)));
  return tier?.amount ?? 0;
}

/** The merchant's own sizes of everything in one order (Cak Ed, 7 Des 2026): weights add up, volumes add up (volumetric = total cm3 / 6.000, the same divisor as Validasi Barang)
 * and the longest side is the longest of all. A product without its size makes the total incomplete. Recorded for the driver, never charged on Ed Shop (Cak Ed, 23 Nov 2026). */
export type GoodsSizeLine = { quantity: number; length_cm: number | null; width_cm: number | null; height_cm: number | null; weight_gram: number | null };
export function combineGoodsSizes(lines: readonly GoodsSizeLine[]): { weight_kg: number; volumetric_kg: number; longest_side_cm: number; incomplete: boolean } {
  let volume = 0; let grams = 0; let longest = 0; let incomplete = false;
  for (const line of lines) {
    const { length_cm: l, width_cm: w, height_cm: h, weight_gram: g } = line;
    if (l && w && h) { volume += l * w * h * line.quantity; longest = Math.max(longest, l, w, h); } else incomplete = true;
    if (g) grams += g * line.quantity; else incomplete = true;
  }
  return { weight_kg: round2(grams / 1000), volumetric_kg: round2(volume / VOLUMETRIC_DIVISOR), longest_side_cm: longest, incomplete };
}

/** Ed Send validation: the larger of the dimension charge and the weight charge applies (Owner decision, 28 Sep 2026). */
export function computeItemSize(tiers: readonly SizeTier[], input: ItemSizeInput): ItemSizeResult {
  const longest = Math.max(input.length_cm, input.width_cm, input.height_cm);
  const volumetric = round2((input.length_cm * input.width_cm * input.height_cm) / VOLUMETRIC_DIVISOR);
  // Owner, 24 Nov 2026: the old dimension and weight rules stay. A side that reaches the SIDE table adds the SIDE table (longest side in cm -> amount)
  // and the largest of the three charges applies. Such a long item can exceed the volumetric ceiling, so only then the dimension charge
  // takes the top tier instead of refusing the order; the weight limit and the SIDE ceiling still refuse. Until the SIDE table is filled nothing changes.
  // The threshold is the lowest 'from' of the SIDE table (Owner, 1 Dec 2026: 121 cm), so the Owner sets it in Master Data instead of the code.
  const sideFrom = Math.min(...tiers.filter((tier) => tier.kind === 'SIDE').map((tier) => tier.minValue));
  const sideApplies = longest >= sideFrom;
  const side = sideApplies ? chargeFor(tiers, 'SIDE', longest, 'Sisi terpanjang (' + longest + ' cm)') : 0;
  const dimension = chargeFor(tiers, 'DIMENSION', volumetric, 'Berat volumetrik (' + volumetric + ' kg)', sideApplies);
  const weight = chargeFor(tiers, 'WEIGHT', input.weight_kg, 'Berat barang (' + input.weight_kg + ' kg)');
  const charge = Math.max(dimension, weight, side);
  const basis = charge === 0 ? 'NONE' : side >= dimension && side >= weight ? 'SIDE' : dimension >= weight ? 'DIMENSION' : 'WEIGHT';
  return { volumetric_kg: volumetric, dimension_charge: dimension, weight_charge: weight, side_charge: side, charge, basis, longest_side_cm: longest };
}
