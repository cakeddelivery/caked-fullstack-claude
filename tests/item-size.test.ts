import { describe, expect, it } from 'vitest';
import { effectiveSizeCharge } from '../src/modules/pricing/quote.js';
import { computeItemSize, type SizeTier } from '../src/modules/pricing/item-size.js';

const tiers: SizeTier[] = (['DIMENSION', 'WEIGHT'] as const).flatMap((kind) => [
  { kind, minValue: 10, maxValue: 20, amount: 5000 },
  { kind, minValue: 20, maxValue: 30, amount: 10000 },
]);
const cube = (side: number, weight: number) => computeItemSize(tiers, { length_cm: side, width_cm: side, height_cm: side, weight_kg: weight });

describe('Ed Send item size charge (Owner tiers, 28 Sep 2026)', () => {
  it('is free below 10, Rp5.000 for 10-19.99 and Rp10.000 for 20-30, by weight', () => {
    expect(cube(10, 9.9).weight_charge).toBe(0);
    expect(cube(10, 10).weight_charge).toBe(5000);
    expect(cube(10, 19.9).weight_charge).toBe(5000);
    expect(cube(10, 20).weight_charge).toBe(10000);
    expect(cube(10, 30).weight_charge).toBe(10000);
  });

  it('divides length x width x height by 6000 for the dimension tier', () => {
    // 40 x 30 x 60 = 72000 / 6000 = 12 kg volumetric.
    expect(computeItemSize(tiers, { length_cm: 40, width_cm: 30, height_cm: 60, weight_kg: 1 })).toMatchObject({ volumetric_kg: 12, dimension_charge: 5000, charge: 5000, basis: 'DIMENSION' });
    // 60 x 50 x 40 = 120000 / 6000 = 20 kg volumetric -> the second tier starts exactly at 20.
    expect(computeItemSize(tiers, { length_cm: 60, width_cm: 50, height_cm: 40, weight_kg: 1 }).dimension_charge).toBe(10000);
  });

  it('takes the larger of the dimension and weight charge', () => {
    expect(computeItemSize(tiers, { length_cm: 40, width_cm: 30, height_cm: 60, weight_kg: 25 })).toMatchObject({ dimension_charge: 5000, weight_charge: 10000, charge: 10000, basis: 'WEIGHT' });
    expect(computeItemSize(tiers, { length_cm: 20, width_cm: 20, height_cm: 20, weight_kg: 1 })).toMatchObject({ charge: 0, basis: 'NONE' });
  });

  it('refuses anything above the highest tier', () => {
    expect(() => cube(10, 30.01)).toThrow(/melebihi batas/);
    expect(() => computeItemSize(tiers, { length_cm: 60, width_cm: 60, height_cm: 60, weight_kg: 1 })).toThrow(/melebihi batas/);
  });

  it('charges nothing and refuses nothing when no tiers are configured', () => {
    expect(computeItemSize([], { length_cm: 200, width_cm: 200, height_cm: 200, weight_kg: 200 }).charge).toBe(0);
  });

  describe('a side that reaches the SIDE table (Owner, 23 Nov - 1 Dec 2026)', () => {
    const withSide: SizeTier[] = [...tiers, { kind: 'SIDE', minValue: 150, maxValue: 200, amount: 25000 }, { kind: 'SIDE', minValue: 200, maxValue: 300, amount: 50000 }];
    const box = (length_cm: number, width_cm: number, height_cm: number, weight_kg = 1) => computeItemSize(withSide, { length_cm, width_cm, height_cm, weight_kg });

    it('compares the longest-side charge with the dimension and weight charge and takes the largest', () => {
      expect(box(150, 10, 10, 1)).toMatchObject({ charge: 25000, side_charge: 25000, weight_charge: 0, basis: 'SIDE', longest_side_cm: 150 });
      expect(box(20, 210, 20, 1)).toMatchObject({ charge: 50000, basis: 'SIDE', longest_side_cm: 210 });
      // 150 x 40 x 40 = 240000 / 6000 = 40 kg volumetric: over the top dimension tier, so it takes the top amount instead of refusing.
      expect(box(150, 40, 40, 1)).toMatchObject({ dimension_charge: 10000, side_charge: 25000, charge: 25000, basis: 'SIDE' });
    });

    it('keeps the weight charge when it is larger than the side charge', () => {
      const small: SizeTier[] = [...tiers, { kind: 'SIDE', minValue: 150, maxValue: 200, amount: 5000 }];
      expect(computeItemSize(small, { length_cm: 150, width_cm: 10, height_cm: 10, weight_kg: 25 })).toMatchObject({ charge: 10000, basis: 'WEIGHT' });
    });

    it('does not apply below 150 cm', () => {
      expect(box(149, 10, 10, 1)).toMatchObject({ basis: 'NONE', charge: 0, side_charge: 0 });
    });

    it('refuses a side above the highest SIDE tier and a weight above the old limit', () => {
      expect(() => box(301, 10, 10)).toThrow(/melebihi batas/);
      expect(() => box(150, 10, 10, 31)).toThrow(/melebihi batas/);
    });

    it('keeps the old rules until the SIDE table is filled', () => {
      expect(() => computeItemSize(tiers, { length_cm: 150, width_cm: 100, height_cm: 100, weight_kg: 1 })).toThrow(/melebihi batas/);
    });

    it('starts at the lowest "from" of the SIDE table, so 121 cm works too (Owner, 1 Dec 2026)', () => {
      const from121: SizeTier[] = [...tiers, { kind: 'SIDE', minValue: 121, maxValue: 300, amount: 5000 }];
      // 150 x 30 x 20 cm, 5 kg: volumetric 15 kg is Rp5.000 (10-20), side 150 cm is Rp5.000.
      expect(computeItemSize(from121, { length_cm: 150, width_cm: 30, height_cm: 20, weight_kg: 5 })).toMatchObject({ charge: 5000, side_charge: 5000, basis: 'SIDE' });
      expect(computeItemSize(from121, { length_cm: 121, width_cm: 5, height_cm: 5, weight_kg: 1 })).toMatchObject({ charge: 5000, side_charge: 5000 });
      expect(computeItemSize(from121, { length_cm: 120, width_cm: 5, height_cm: 5, weight_kg: 1 })).toMatchObject({ charge: 0, side_charge: 0, basis: 'NONE' });
    });
  });

  describe('ratio of ongkir (Owner, 1 Dec 2026)', () => {
    const ratioTiers: SizeTier[] = [{ kind: 'WEIGHT', minValue: 10, maxValue: 20, amount: 5000, ratioPercent: 25 }];
    it('reports the ratio of the tier that applies', () => {
      const r = computeItemSize(ratioTiers, { length_cm: 10, width_cm: 10, height_cm: 10, weight_kg: 12 });
      expect(r).toMatchObject({ charge: 5000, ratio_percent: 25, basis: 'WEIGHT' });
    });
    it('takes the larger of the fixed charge and the percentage of ongkir', () => {
      const part = { amount: 5000, ratio_percent: 25 };
      expect(effectiveSizeCharge(part, 10000)).toBe(5000);
      expect(effectiveSizeCharge(part, 40000)).toBe(10000);
      expect(effectiveSizeCharge(part, 30500)).toBe(8000);
      expect(effectiveSizeCharge({ amount: 5000, ratio_percent: 0 }, 99000)).toBe(5000);
    });
  });
});
