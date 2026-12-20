import { describe, expect, it } from 'vitest';
import { computeQuote, ceilToThousand, type PricingRules, type Rate } from '../src/modules/pricing/quote.js';
import { SERVICE_CODES } from '../src/modules/orders/contracts.js';

// Owner rules (6 Okt 2026): ongkir and every ratio charge are rounded up to the next Rp1.000, and the quantity tier is picked
// by the order's satuan (a tier without a satuan applies to all of them).
const RATE: Rate = { id: 'r1', regionKey: 'tanjung', regionName: 'Tanjung', tariffType: 'LAMKOT', amount: 14000 };
const rules = (quantityTiers: PricingRules['quantityTiers']): PricingRules => ({
  service: { id: 's1', code: 'ED_SHOP', name: 'Ed Shop', fareRatio: 1, minimumFare: 0, sameDirectionSurcharge: 0, active: true },
  commission: { ruleId: 'c1', percent: 15 }, charges: {}, quantityTiers,
});
const input = { tariff_type: 'LAMKOT' as const, route: 'BEDA_ARAH' as const, destination_region: 'Tanjung', order_count: 4, extra_stops: 0, waiting_minutes: 0, night: false, rain: false, out_of_operation: false, round_trip: false, parking_amount: 0 };

describe('Biaya jumlah order: rasio × ongkir, dibulatkan ke atas per Rp1.000 (Owner, 6 Okt 2026)', () => {
  it('7.700 becomes 8.000 (55% of 14.000)', () => {
    const quote = computeQuote({ ...input, order_unit: 'Porsi' }, [RATE], rules([{ minQty: 1, maxQty: null, ratioPercent: 55, unit: null }]));
    expect(quote.lines.find((line) => line.code === 'QUANTITY_CHARGE')?.amount).toBe(8000);
  });

  it('never charges less than Rp5.000 (Owner, 1 Nov 2026): 2.100 becomes 5.000', () => {
    const quote = computeQuote({ ...input, order_unit: 'Porsi' }, [RATE], rules([{ minQty: 1, maxQty: null, ratioPercent: 15, unit: null }]));
    expect(quote.lines.find((line) => line.code === 'QUANTITY_CHARGE')?.amount).toBe(5000);
  });

  it('an exact thousand stays as it is', () => {
    expect(ceilToThousand(3000)).toBe(3000);
    expect(ceilToThousand(2001)).toBe(3000);
    expect(ceilToThousand(0)).toBe(0);
  });

  it('a tier with the order\'s satuan wins over the tier for every satuan', () => {
    const tiers = [
      { minQty: 1, maxQty: null, ratioPercent: 50, unit: null },
      { minQty: 1, maxQty: null, ratioPercent: 70, unit: 'Porsi' },
    ];
    const withPorsi = computeQuote({ ...input, order_unit: 'Porsi' }, [RATE], rules(tiers));
    const withPcs = computeQuote({ ...input, order_unit: 'Pcs' }, [RATE], rules(tiers));
    expect(withPorsi.lines.find((line) => line.code === 'QUANTITY_CHARGE')?.amount).toBe(10000);
    expect(withPcs.lines.find((line) => line.code === 'QUANTITY_CHARGE')?.amount).toBe(7000);
  });

  it('no tier for the qty means no charge', () => {
    const quote = computeQuote({ ...input, order_count: 0, order_unit: 'Porsi' }, [RATE], rules([{ minQty: 1, maxQty: null, ratioPercent: 15, unit: null }]));
    expect(quote.lines.find((line) => line.code === 'QUANTITY_CHARGE')).toBeUndefined();
  });
});

// Item 8 (7 Okt 2026): computeQuote() is the one shared function behind every service (ED_FOOD, ED_SHOP, ED_SEND, ED_BIKE,
// ED_CAR) — there is no per-service rounding code path, only per-service master data (fare_ratio, charge ratios). This
// proves the Rp1.000 ceiling holds for ongkir itself AND a ratio charge (not just the quantity charge above) on every
// one of the 5 services, so a service-specific fare_ratio can never produce an unrounded amount.
describe('Pembulatan ongkir ke atas Rp1.000 berlaku sama di kelima layanan, bukan cuma biaya jumlah order', () => {
  const nightRules = (serviceCode: string, fareRatio: number): PricingRules => ({
    service: { id: 's1', code: serviceCode, name: serviceCode, fareRatio, minimumFare: 0, sameDirectionSurcharge: 0, active: true },
    commission: { ruleId: 'c1', percent: 15 },
    charges: { NIGHT: { code: 'NIGHT', name: 'Charge malam', calculation: 'RATIO', ratioPercent: 12, minimumAmount: 0, fixedAmount: null, thresholdAmount: 0, active: true } },
    quantityTiers: [],
  });
  const baseInput = { tariff_type: 'LAMKOT' as const, route: 'BEDA_ARAH' as const, destination_region: 'Tanjung', order_count: 0, extra_stops: 0, waiting_minutes: 0, night: true, rain: false, out_of_operation: false, round_trip: false, parking_amount: 0 };

  for (const serviceCode of SERVICE_CODES) {
    it(serviceCode + ': ongkir and the night charge both land on a round thousand', () => {
      // fareRatio 1.07 on a 14.000 base rate is deliberately not a round thousand (14.980) to exercise the ceiling.
      const quote = computeQuote(baseInput, [RATE], nightRules(serviceCode, 1.07));
      // Ed Bike on a LAMKOT region is flat (Owner, 1 Nov 2026): 14.000, the ratio is not applied.
      expect(quote.deliveryFee).toBe(serviceCode === 'ED_BIKE' ? 14000 : 15000);
      expect(quote.deliveryFee % 1000).toBe(0);
      const night = quote.lines.find((line) => line.code === 'NIGHT');
      // 12% of 15.000 = 1.800 (14.000 for Bike: 1.680), both ceiled to 2.000.
      expect(night?.amount).toBe(2000);
      expect(night!.amount % 1000).toBe(0);
    });
  }
});

// Cak Ed, 14 Des 2026: on Ed Send and Ed Shop the Biaya jumlah order and the Charge ukuran/berat are not added; only the larger one is billed.
describe('Send/Shop: Biaya jumlah order dan Charge ukuran/berat ambil yang terbesar', () => {
  const tiers = [{ minQty: 1, maxQty: null, ratioPercent: 30, unit: null }];
  const base = { ...input, order_unit: 'Porsi', order_count: 2 };
  const codes = (lines: { code: string }[]) => lines.map((line) => line.code);
  const rulesFor = (code: string) => ({ ...rules(tiers), service: { ...rules(tiers).service, code } });

  it('jumlah order lebih besar: ukuran/berat tidak ditagih', () => {
    // 60% of 14.000 = 8.400, rounded up to Rp9.000
    const quote = computeQuote({ ...base, item_size_charge: 5000, item_size_parts: [{ amount: 5000, ratio_percent: 0 }] }, [RATE], { ...rulesFor('ED_SEND'), quantityTiers: [{ minQty: 1, maxQty: null, ratioPercent: 60, unit: null }] });
    expect(quote.lines.find((line) => line.code === 'QUANTITY_CHARGE')?.amount).toBe(9000);
    expect(codes(quote.lines)).not.toContain('ITEM_SIZE');
    expect(quote.additionalCharge).toBe(9000);
  });

  it('ukuran/berat lebih besar: jumlah order tidak ditagih', () => {
    const quote = computeQuote({ ...base, item_size_charge: 12000, item_size_parts: [{ amount: 12000, ratio_percent: 0 }] }, [RATE], rulesFor('ED_SHOP'));
    expect(codes(quote.lines)).not.toContain('QUANTITY_CHARGE');
    expect(quote.lines.find((line) => line.code === 'ITEM_SIZE')?.amount).toBe(12000);
    expect(quote.additionalCharge).toBe(12000);
    expect(quote.commissionAmount).toBe(Math.round((quote.deliveryFee + 12000) * 0.15));
  });

  it('sama besar: yang dipakai jumlah order', () => {
    const quote = computeQuote({ ...base, item_size_charge: 5000, item_size_parts: [{ amount: 5000, ratio_percent: 0 }] }, [RATE], rulesFor('ED_SEND'));
    expect(quote.lines.find((line) => line.code === 'QUANTITY_CHARGE')?.amount).toBe(5000);
    expect(codes(quote.lines)).not.toContain('ITEM_SIZE');
    expect(quote.additionalCharge).toBe(5000);
  });

  it('hanya salah satu ada: tetap ditagih apa adanya', () => {
    const onlySize = computeQuote({ ...base, order_count: 0, item_size_charge: 7000, item_size_parts: [{ amount: 7000, ratio_percent: 0 }] }, [RATE], rulesFor('ED_SEND'));
    expect(onlySize.additionalCharge).toBe(7000);
    const onlyCount = computeQuote(base, [RATE], rulesFor('ED_SEND'));
    expect(onlyCount.additionalCharge).toBe(5000);
  });

  it('layanan lain (Ed Bike) tidak berubah: tetap dijumlah', () => {
    const quote = computeQuote({ ...base, item_size_charge: 12000, item_size_parts: [{ amount: 12000, ratio_percent: 0 }] }, [RATE], rulesFor('ED_BIKE'));
    expect(quote.additionalCharge).toBe(17000);
  });
});
