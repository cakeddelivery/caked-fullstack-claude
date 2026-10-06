import { describe, expect, it } from 'vitest';
import { computeQuote, ceilToThousand, type PricingRules, type Rate } from '../src/modules/pricing/quote.js';

// Owner rules (6 Okt 2026): ongkir and every ratio charge are rounded up to the next Rp1.000, and the quantity tier is picked
// by the order's satuan (a tier without a satuan applies to all of them).
const RATE: Rate = { id: 'r1', regionKey: 'tanjung', regionName: 'Tanjung', tariffType: 'LAMKOT', amount: 14000 };
const rules = (quantityTiers: PricingRules['quantityTiers']): PricingRules => ({
  service: { id: 's1', code: 'ED_SHOP', name: 'Ed Shop', fareRatio: 1, minimumFare: 0, sameDirectionSurcharge: 0, active: true },
  commission: { ruleId: 'c1', percent: 15 }, charges: {}, quantityTiers,
});
const input = { tariff_type: 'LAMKOT' as const, route: 'BEDA_ARAH' as const, destination_region: 'Tanjung', order_count: 4, extra_stops: 0, waiting_minutes: 0, night: false, rain: false, out_of_operation: false, round_trip: false, parking_amount: 0 };

describe('Biaya jumlah order: rasio × ongkir, dibulatkan ke atas per Rp1.000 (Owner, 6 Okt 2026)', () => {
  it('2.100 becomes 3.000 (15% of 14.000)', () => {
    const quote = computeQuote({ ...input, order_unit: 'Porsi' }, [RATE], rules([{ minQty: 1, maxQty: null, ratioPercent: 15, unit: null }]));
    expect(quote.lines.find((line) => line.code === 'QUANTITY_CHARGE')?.amount).toBe(3000);
  });

  it('an exact thousand stays as it is', () => {
    expect(ceilToThousand(3000)).toBe(3000);
    expect(ceilToThousand(2001)).toBe(3000);
    expect(ceilToThousand(0)).toBe(0);
  });

  it('a tier with the order\'s satuan wins over the tier for every satuan', () => {
    const tiers = [
      { minQty: 1, maxQty: null, ratioPercent: 10, unit: null },
      { minQty: 1, maxQty: null, ratioPercent: 20, unit: 'Porsi' },
    ];
    const withPorsi = computeQuote({ ...input, order_unit: 'Porsi' }, [RATE], rules(tiers));
    const withPcs = computeQuote({ ...input, order_unit: 'Pcs' }, [RATE], rules(tiers));
    expect(withPorsi.lines.find((line) => line.code === 'QUANTITY_CHARGE')?.amount).toBe(3000);
    expect(withPcs.lines.find((line) => line.code === 'QUANTITY_CHARGE')?.amount).toBe(2000);
  });

  it('no tier for the qty means no charge', () => {
    const quote = computeQuote({ ...input, order_count: 0, order_unit: 'Porsi' }, [RATE], rules([{ minQty: 1, maxQty: null, ratioPercent: 15, unit: null }]));
    expect(quote.lines.find((line) => line.code === 'QUANTITY_CHARGE')).toBeUndefined();
  });
});
