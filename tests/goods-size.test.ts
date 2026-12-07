import { describe, expect, it } from 'vitest';
import { combineGoodsSizes } from '../src/modules/pricing/item-size.js';

describe('combineGoodsSizes (total ukuran beberapa produk Shop)', () => {
  it('adds weights and volumes and keeps the longest side', () => {
    const total = combineGoodsSizes([
      { quantity: 2, length_cm: 40, width_cm: 30, height_cm: 20, weight_gram: 3000 },
      { quantity: 1, length_cm: 10, width_cm: 10, height_cm: 10, weight_gram: 500 },
    ]);
    expect(total).toEqual({ weight_kg: 6.5, volumetric_kg: 8.17, longest_side_cm: 40, incomplete: false });
  });
  it('marks the total incomplete when a product has no size', () => {
    const total = combineGoodsSizes([{ quantity: 1, length_cm: 10, width_cm: 10, height_cm: 10, weight_gram: 1000 }, { quantity: 3, length_cm: null, width_cm: null, height_cm: null, weight_gram: null }]);
    expect(total.incomplete).toBe(true);
    expect(total.weight_kg).toBe(1);
  });
});
