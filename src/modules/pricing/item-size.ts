import { and, eq, isNull } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { itemSizeTiers } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';

export const VOLUMETRIC_DIVISOR = 6000;
/** Owner, 23 Nov 2026: once any side (length, width or height) reaches this, the SIDE table replaces the dimension and weight charge. */
export const SIDE_THRESHOLD_CM = 150;
export type SizeTier = { kind: 'DIMENSION' | 'WEIGHT' | 'SIDE'; minValue: number; maxValue: number; amount: number };
export type ItemSizeInput = { length_cm: number; width_cm: number; height_cm: number; weight_kg: number };
export type ItemSizeResult = { volumetric_kg: number; dimension_charge: number; weight_charge: number; charge: number; basis: 'DIMENSION' | 'WEIGHT' | 'SIDE' | 'NONE'; longest_side_cm: number };

const round2 = (value: number) => Math.round(value * 100) / 100;

export async function loadItemSizeTiers(store: Database | Transaction): Promise<SizeTier[]> {
  const rows = await store.select().from(itemSizeTiers).where(and(eq(itemSizeTiers.status, 'ACTIVE'), isNull(itemSizeTiers.deletedAt)));
  return rows.map((row) => ({ kind: row.kind as SizeTier['kind'], minValue: Number(row.minValue), maxValue: Number(row.maxValue), amount: row.amount }));
}

function chargeFor(tiers: readonly SizeTier[], kind: SizeTier['kind'], value: number, label: string): number {
  const own = tiers.filter((tier) => tier.kind === kind);
  if (!own.length) return 0;
  const ceiling = Math.max(...own.map((tier) => tier.maxValue));
  if (value > ceiling) throw new AppError(422, 'ITEM_TOO_LARGE', label + ' melebihi batas ' + ceiling + ' untuk order Ed Send. Hubungi Admin untuk penanganan khusus.', { kind, value, limit: ceiling });
  const tier = own.find((row) => value >= row.minValue && (value < row.maxValue || (value === ceiling && row.maxValue === ceiling)));
  return tier?.amount ?? 0;
}

/** Ed Send validation: the larger of the dimension charge and the weight charge applies (Owner decision, 28 Sep 2026). */
export function computeItemSize(tiers: readonly SizeTier[], input: ItemSizeInput): ItemSizeResult {
  const longest = Math.max(input.length_cm, input.width_cm, input.height_cm);
  const volumetric = round2((input.length_cm * input.width_cm * input.height_cm) / VOLUMETRIC_DIVISOR);
  // A side of 150 cm or more voids the dimension and weight rules: the charge comes from the Master table of longest side (cm) -> amount.
  // Until Owner fills that table (no SIDE tier), the dimension and weight rules still apply.
  if (longest >= SIDE_THRESHOLD_CM && tiers.some((tier) => tier.kind === 'SIDE')) {
    const side = chargeFor(tiers, 'SIDE', longest, 'Sisi terpanjang (' + longest + ' cm)');
    return { volumetric_kg: volumetric, dimension_charge: side, weight_charge: 0, charge: side, basis: side === 0 ? 'NONE' : 'SIDE', longest_side_cm: longest };
  }
  const dimension = chargeFor(tiers, 'DIMENSION', volumetric, 'Berat volumetrik (' + volumetric + ' kg)');
  const weight = chargeFor(tiers, 'WEIGHT', input.weight_kg, 'Berat barang (' + input.weight_kg + ' kg)');
  const charge = Math.max(dimension, weight);
  return { volumetric_kg: volumetric, dimension_charge: dimension, weight_charge: weight, charge, basis: charge === 0 ? 'NONE' : dimension >= weight ? 'DIMENSION' : 'WEIGHT', longest_side_cm: longest };
}
