import { describe, expect, it } from 'vitest';
import { computeQuote, ceilToThousand, type ChargeRule, type PricingRules, type QuoteInput, type Rate } from '../src/modules/pricing/quote.js';
import { regionKey } from '../src/modules/master/region.js';

const rate = (name: string, type: 'LAMKOT' | 'NO_LAMKOT', amount: number): Rate => ({ id: name + '-' + type, regionKey: regionKey(name), regionName: name, tariffType: type, amount });
const RATES: Rate[] = [
  rate('Lamongan Kota', 'LAMKOT', 10000), rate('Deket', 'LAMKOT', 12000), rate('Babat', 'NO_LAMKOT', 15000), rate('Paciran', 'NO_LAMKOT', 20000),
  rate('Sukodadi', 'NO_LAMKOT', 8000), rate('Sukodono Barat', 'LAMKOT', 9000), rate('Sukodono Timur', 'LAMKOT', 9500),
];

const charge = (code: ChargeRule['code'], over: Partial<ChargeRule> = {}): ChargeRule => ({ code, name: code, calculation: 'RATIO', ratioPercent: 0, minimumAmount: 0, fixedAmount: null, thresholdAmount: null, active: true, ...over });
const CHARGES: PricingRules['charges'] = {
  ORDER: charge('ORDER', { name: 'Biaya per order', ratioPercent: 30, minimumAmount: 4000 }),
  EXTRA_STOP: charge('EXTRA_STOP', { name: 'Tambah tempat', calculation: 'FIXED', fixedAmount: 4000 }),
  WAITING: charge('WAITING', { name: 'Waktu tunggu', calculation: 'FIXED', fixedAmount: 5000 }),
  NIGHT: charge('NIGHT', { name: 'Charge malam', ratioPercent: 20, thresholdAmount: 20000 }),
  RAIN: charge('RAIN', { name: 'Charge hujan', ratioPercent: 30, minimumAmount: 3000 }),
  OUT_OF_OPERATION: charge('OUT_OF_OPERATION', { name: 'Luar operasional', ratioPercent: 30, minimumAmount: 5000 }),
  ROUND_TRIP: charge('ROUND_TRIP', { name: 'Pulang-pergi', ratioPercent: 50, minimumAmount: 4000 }),
};
const rules = (over: Partial<PricingRules['service']> = {}, commission = 15): PricingRules => ({
  service: { id: 's1', code: 'ED_SEND', name: 'Ed Send', fareRatio: 1, minimumFare: 0, sameDirectionSurcharge: 4000, active: true, ...over },
  commission: { ruleId: 'c1', percent: commission }, charges: { ...CHARGES }, quantityTiers: [],
});
const input = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: 'Lamongan Kota', order_count: 0, extra_stops: 0, waiting_minutes: 0, night: false, rain: false, out_of_operation: false, round_trip: false, ...over,
});

describe('pricing: region names', () => {
  it('ignores case, accents, punctuation and a trailing tariff label', () => {
    expect(regionKey('  Lamongan   Kôta ')).toBe('lamongan kota');
    expect(regionKey('Babat - No Lamkot')).toBe('babat');
    expect(regionKey('Babat (Lamkot)')).toBe('babat');
    expect(regionKey('Sub-Distrik/Timur')).toBe('sub distrik timur');
  });
  it('rounds any positive amount up to the next thousand', () => {
    expect([ceilToThousand(0), ceilToThousand(1), ceilToThousand(1000), ceilToThousand(1001), ceilToThousand(12500)]).toEqual([0, 1000, 1000, 2000, 13000]);
  });
});

describe('pricing: delivery fee', () => {
  it('uses the destination LAMKOT tariff as is', () => {
    const quote = computeQuote(input(), RATES, rules());
    expect(quote.deliveryFee).toBe(10000);
    expect(quote.additionalCharge).toBe(0);
    expect(quote.lines).toEqual([{ kind: 'DELIVERY_FEE', code: 'DELIVERY_FEE', label: 'Ongkos kirim', amount: 10000 }]);
  });
  it('applies the service ratio, then the minimum, then rounds up', () => {
    expect(computeQuote(input(), RATES, rules({ fareRatio: 1.25, minimumFare: 8000 })).deliveryFee).toBe(13000);
    expect(computeQuote(input(), RATES, rules({ fareRatio: 0.5, minimumFare: 8000 })).deliveryFee).toBe(8000);
  });
  it('keeps Ed Bike on a LAMKOT region flat at the tariff, whatever the ratio', () => {
    expect(computeQuote(input(), RATES, rules({ code: 'ED_BIKE', fareRatio: 1.05 })).deliveryFee).toBe(10000);
  });
  it('prices NO LAMKOT by route: SEARAH, SEJALAN (with service surcharge) and BEDA ARAH', () => {
    const base = { tariff_type: 'NO_LAMKOT' as const, origin_region: 'Sukodadi', destination_region: 'Babat' };
    expect(computeQuote(input({ ...base, route: 'SEARAH' }), RATES, rules()).deliveryFee).toBe(19000);
    expect(computeQuote(input({ ...base, route: 'SEJALAN' }), RATES, rules()).deliveryFee).toBe(19000);
    expect(computeQuote(input({ ...base, route: 'SEJALAN' }), RATES, rules({ sameDirectionSurcharge: 0 })).deliveryFee).toBe(15000);
    expect(computeQuote(input({ ...base, route: 'BEDA_ARAH' }), RATES, rules()).deliveryFee).toBe(23000);
  });
  it('applies the Pengali to each region first and rounds to Rp1.000, then combines by Rute (Cak Ed, 24 Nov 2026)', () => {
    const rs = [...RATES, rate('Tanjung', 'NO_LAMKOT', 9000)];
    const bike = (over: Partial<PricingRules['service']> = {}) => rules({ code: 'ED_BIKE', fareRatio: 1.5, ...over });
    const same = { tariff_type: 'NO_LAMKOT' as const, origin_region: 'Tanjung', destination_region: 'Tanjung' };
    // 9.000 x 1,5 = 13.500 -> 14.000 per region, so Beda arah is 28.000 (not 27.000).
    expect(computeQuote(input({ ...same, route: 'BEDA_ARAH' }), rs, bike()).deliveryFee).toBe(28000);
    expect(computeQuote(input({ ...same, route: 'SEARAH' }), rs, bike()).deliveryFee).toBe(19000);
    expect(computeQuote(input({ ...same, route: 'SEJALAN' }), rs, bike({ sameDirectionSurcharge: 0 })).deliveryFee).toBe(14000);
  });
  it('uses a lone NO LAMKOT side as the basis while the order stays LAMKOT', () => {
    expect(computeQuote(input({ destination_region: 'Paciran' }), RATES, rules()).deliveryFee).toBe(20000);
    expect(computeQuote(input({ origin_region: 'Paciran', destination_region: 'Lamongan Kota' }), RATES, rules()).deliveryFee).toBe(20000);
    expect(computeQuote(input({ origin_region: 'Paciran', destination_region: 'Babat', route: 'BEDA_ARAH' }), RATES, rules()).deliveryFee).toBe(35000);
  });
  it('honours an explicit tariff type hint when a region has both', () => {
    const both = [...RATES, rate('Deket', 'NO_LAMKOT', 30000)];
    expect(computeQuote(input({ destination_region: 'Deket' }), both, rules()).deliveryFee).toBe(12000);
    expect(computeQuote(input({ destination_region: 'Deket', destination_tariff_type: 'NO_LAMKOT' }), both, rules()).deliveryFee).toBe(30000);
  });
  it('matches partial names only when exactly one tariff fits', () => {
    expect(computeQuote(input({ destination_region: 'Sukodadi Timur' }), RATES, rules({}, 15)).deliveryFee).toBe(8000);
    expect(() => computeQuote(input({ destination_region: 'Sukodono' }), RATES, rules())).toThrowError(expect.objectContaining({ code: 'REGION_AMBIGUOUS' }));
  });
  it('refuses to price what it cannot price', () => {
    expect(() => computeQuote(input({ destination_region: 'Surabaya' }), RATES, rules())).toThrowError(expect.objectContaining({ code: 'REGION_NOT_PRICED' }));
    expect(() => computeQuote(input({ tariff_type: 'NO_LAMKOT', destination_region: 'Babat' }), RATES, rules())).toThrowError(expect.objectContaining({ code: 'ORIGIN_REGION_REQUIRED' }));
    expect(() => computeQuote(input({ tariff_type: 'NO_LAMKOT', origin_region: 'Lamongan Kota', destination_region: 'Babat' }), RATES, rules())).toThrowError(expect.objectContaining({ code: 'ORIGIN_REGION_REQUIRED' }));
    expect(() => computeQuote(input(), RATES, rules({ active: false }))).toThrowError(expect.objectContaining({ code: 'SERVICE_INACTIVE' }));
  });
});

describe('pricing: additional charges', () => {
  it('charges per order at the ratio, with the minimum and rounding up', () => {
    expect(computeQuote(input({ destination_region: 'Paciran', order_count: 1 }), RATES, rules()).additionalCharge).toBe(6000);
    expect(computeQuote(input({ destination_region: 'Sukodadi', order_count: 1 }), RATES, rules()).additionalCharge).toBe(4000);
    expect(computeQuote(input({ destination_region: 'Babat', order_count: 1 }), RATES, rules()).additionalCharge).toBe(5000);
    expect(computeQuote(input({ order_count: 0 }), RATES, rules()).additionalCharge).toBe(0);
  });
  it('charges extra stops and waiting time per started 30 minute block after the free first 30 minutes', () => {
    expect(computeQuote(input({ extra_stops: 2 }), RATES, rules()).additionalCharge).toBe(8000);
    const waiting = (minutes: number) => computeQuote(input({ waiting_minutes: minutes }), RATES, rules()).additionalCharge;
    expect([waiting(0), waiting(29), waiting(30), waiting(31), waiting(59), waiting(60), waiting(61), waiting(95)]).toEqual([0, 0, 0, 5000, 5000, 5000, 10000, 15000]);
    // Ed Car has no waiting charge (Cak Ed, 22 Nov 2026).
    expect(computeQuote(input({ waiting_minutes: 95 }), RATES, rules({ code: 'ED_CAR' })).additionalCharge).toBe(0);
  });
  it('applies the night charge only from the ongkir threshold', () => {
    expect(computeQuote(input({ destination_region: 'Paciran', night: true }), RATES, rules()).additionalCharge).toBe(4000);
    expect(computeQuote(input({ destination_region: 'Babat', night: true }), RATES, rules()).additionalCharge).toBe(0);
  });
  it('applies rain, out-of-operation and round-trip charges with their own ratio and minimum', () => {
    const quote = computeQuote(input({ destination_region: 'Paciran', rain: true, out_of_operation: true, round_trip: true }), RATES, rules());
    expect(quote.lines.filter((line) => line.kind === 'ADDITIONAL_CHARGE').map((line) => [line.code, line.amount])).toEqual([['RAIN', 6000], ['OUT_OF_OPERATION', 6000], ['ROUND_TRIP', 10000]]);
    expect(computeQuote(input({ destination_region: 'Sukodadi', rain: true, out_of_operation: true, round_trip: true }), RATES, rules()).additionalCharge).toBe(3000 + 5000 + 4000);
  });
  it('skips a charge the Owner switched off and lists only what was applied', () => {
    const off = rules();
    off.charges.RAIN = { ...off.charges.RAIN!, active: false };
    const quote = computeQuote(input({ destination_region: 'Paciran', rain: true, extra_stops: 1 }), RATES, off);
    expect(quote.additionalCharge).toBe(4000);
    expect(quote.lines.map((line) => line.code)).toEqual(['DELIVERY_FEE', 'EXTRA_STOP']);
  });
  it('adds everything up for a full order', () => {
    const quote = computeQuote(input({ destination_region: 'Paciran', order_count: 2, extra_stops: 1, waiting_minutes: 95, night: true, rain: true, round_trip: true }), RATES, rules());
    expect(quote.deliveryFee).toBe(20000);
    expect(quote.additionalCharge).toBe(6000 + 4000 + 15000 + 4000 + 6000 + 10000);
    expect(quote.lines.reduce((sum, line) => sum + line.amount, 0)).toBe(quote.deliveryFee + quote.additionalCharge);
  });
});

describe('pricing: quantity tiers (biaya jumlah order per layanan)', () => {
  it("applies the tier matching order_count, ratio times the delivery fee rounded up to the nearest Rp1,000", () => {
    const withTiers = rules();
    withTiers.charges.ORDER = { ...withTiers.charges.ORDER!, active: false };
    withTiers.quantityTiers = [{ minQty: 1, maxQty: 10, ratioPercent: 0 }, { minQty: 11, maxQty: 20, ratioPercent: 30 }];
    // Sukodadi delivery fee is 8000 already a multiple of 1000; 30% of it is 2400, rounded up to the next Rp1.000 (Owner, 6 Okt 2026): 5000 (minimum Rp5.000, Owner 1 Nov 2026).
    expect(computeQuote(input({ destination_region: 'Sukodadi', order_count: 5 }), RATES, withTiers).additionalCharge).toBe(0);
    const quote = computeQuote(input({ destination_region: 'Sukodadi', order_count: 15 }), RATES, withTiers);
    expect(quote.lines.find((line) => line.code === 'QUANTITY_CHARGE')).toMatchObject({ amount: 5000 });
    expect(quote.additionalCharge).toBe(5000);
  });
  it('charges nothing when no tier matches the order count', () => {
    const withTiers = rules();
    withTiers.charges.ORDER = { ...withTiers.charges.ORDER!, active: false };
    withTiers.quantityTiers = [{ minQty: 1, maxQty: 10, ratioPercent: 20 }];
    const quote = computeQuote(input({ destination_region: 'Sukodadi', order_count: 25 }), RATES, withTiers);
    expect(quote.lines.find((line) => line.code === 'QUANTITY_CHARGE')).toBeUndefined();
    expect(quote.additionalCharge).toBe(0);
  });
});

describe('pricing: Ed Shop two charges (Owner, 21 Okt 2026)', () => {
  const shop = () => {
    const withTiers = rules();
    withTiers.charges.ORDER = { ...withTiers.charges.ORDER!, active: false };
    withTiers.quantityTiers = [
      { minQty: 1, maxQty: 20, ratioPercent: 0, unit: 'Kg', kind: 'ORDER' },
      { minQty: 21, maxQty: null, ratioPercent: 30, unit: 'Kg', kind: 'ORDER' },
      { minQty: 6, maxQty: null, ratioPercent: 0, kind: 'ITEM', amountPerItem: 1000 },
    ];
    return withTiers;
  };
  it('charges the order-count tier on total kg and the item tier on kinds of product, as separate lines', () => {
    // 3 products (beras 10 kg + telur 5 kg + tepung 6 kg): 21 kg hits the 30% tier, 3 items stay under the limit of 5.
    const quote = computeQuote(input({ destination_region: 'Sukodadi', order_count: 21, order_unit: 'Kg', item_count: 3 }), RATES, shop());
    expect(quote.lines.find((line) => line.code === 'QUANTITY_CHARGE')).toMatchObject({ amount: 5000 });
    expect(quote.lines.find((line) => line.code === 'ITEM_COUNT_CHARGE')).toBeUndefined();
    expect(quote.additionalCharge).toBe(5000);
  });
  it('charges Rp1.000 per item from the 6th item: 8 items = Rp3.000, 5 items = nothing', () => {
    const eight = computeQuote(input({ destination_region: 'Sukodadi', order_count: 5, order_unit: 'Kg', item_count: 8 }), RATES, shop());
    expect(eight.lines.find((line) => line.code === 'ITEM_COUNT_CHARGE')).toMatchObject({ amount: 3000, label: 'Biaya jumlah item (8 item)' });
    expect(eight.additionalCharge).toBe(3000);
    const five = computeQuote(input({ destination_region: 'Sukodadi', order_count: 5, order_unit: 'Kg', item_count: 5 }), RATES, shop());
    expect(five.additionalCharge).toBe(0);
  });
  it('adds both charges together and includes them in the commission base', () => {
    const quote = computeQuote(input({ destination_region: 'Sukodadi', order_count: 21, order_unit: 'Kg', item_count: 8 }), RATES, shop());
    expect(quote.additionalCharge).toBe(8000);
    expect(quote.commissionAmount).toBe(Math.round((8000 + 8000) * 0.15));
  });
});

describe('pricing: order that mixes services (Owner, 21 Okt 2026)', () => {
  const mixedRules = () => {
    const base = rules();
    base.charges.ORDER = { ...base.charges.ORDER!, active: false };
    base.partTiers = {
      ED_FOOD: [{ minQty: 11, maxQty: 29, ratioPercent: 30, unit: 'Porsi', kind: 'ORDER' }],
      ED_SHOP: [{ minQty: 21, maxQty: null, ratioPercent: 30, unit: 'Kg', kind: 'ORDER' }, { minQty: 6, maxQty: null, ratioPercent: 0, kind: 'ITEM', amountPerItem: 1000 }],
    };
    return base;
  };
  const parts = [
    { service_code: 'ED_FOOD', service_name: 'Ed Food', order_count: 11, order_unit: 'Porsi', item_count: 0 },
    { service_code: 'ED_SHOP', service_name: 'Ed Shop', order_count: 21, order_unit: 'Kg', item_count: 8 },
  ];
  it('prices each service with its own tiers and satuan, then sums them as separate lines', () => {
    const quote = computeQuote(input({ destination_region: 'Sukodadi', parts }), RATES, mixedRules());
    const lines = quote.lines.filter((line) => line.kind === 'ADDITIONAL_CHARGE');
    expect(lines.map((line) => [line.label, line.amount])).toEqual([
      ['Biaya jumlah order — Ed Food (11)', 5000], ['Biaya jumlah order — Ed Shop (21)', 5000], ['Biaya jumlah item — Ed Shop (8 item)', 3000],
    ]);
    expect(quote.additionalCharge).toBe(13000);
  });
  it('charges only the service whose tier matches (11 porsi hits Food, 3 kg hits nothing in Shop)', () => {
    const quote = computeQuote(input({ destination_region: 'Sukodadi', parts: [parts[0]!, { ...parts[1]!, order_count: 3, item_count: 2 }] }), RATES, mixedRules());
    expect(quote.additionalCharge).toBe(5000);
  });
  it('Send/Shop (Cak Ed, 14 Des 2026): ukuran/berat dibandingkan hanya dengan jumlah order bagian Shop; Food dan jumlah item tetap', () => {
    const quote = computeQuote(input({ destination_region: 'Sukodadi', parts, item_size_charge: 7000, item_size_parts: [{ amount: 7000, ratio_percent: 0 }] }), RATES, mixedRules());
    const lines = quote.lines.filter((line) => line.kind === 'ADDITIONAL_CHARGE');
    expect(lines.map((line) => [line.label, line.amount])).toEqual([
      ['Biaya jumlah order — Ed Food (11)', 5000], ['Biaya jumlah item — Ed Shop (8 item)', 3000], ['Charge ukuran/berat barang', 7000],
    ]);
    expect(quote.additionalCharge).toBe(15000);
  });
});

describe('pricing: commission and snapshot', () => {
  it('takes the commission from the delivery fee plus biaya tambahan, never from parking (Owner, 4 Okt 2026)', () => {
    // Paciran Rp20.000 + biaya per order Rp6.000 = Rp26.000 x 15%.
    expect(computeQuote(input({ destination_region: 'Paciran', order_count: 1 }), RATES, rules({}, 15)).commissionAmount).toBe(3900);
    expect(computeQuote(input({ destination_region: 'Babat' }), RATES, rules({}, 12.5)).commissionAmount).toBe(1875);
    expect(computeQuote(input(), RATES, rules({}, 0)).commissionAmount).toBe(0);
  });
  it('records the rules used so later edits never change a priced order', () => {
    const quote = computeQuote(input({ destination_region: 'Babat', order_count: 1 }), RATES, rules({ fareRatio: 1.1 }, 15));
    expect(quote.snapshot).toMatchObject({
      service: { code: 'ED_SEND', fare_ratio: 1.1 }, base_amount: 15000, delivery_fee: 17000,
      rates: { destination: { region: 'Babat', tariff_type: 'NO_LAMKOT', amount: 15000 } }, commission: { percent: 15, amount: 3450 },
    });
    expect((quote.snapshot.charges as { code: string }[]).map((item) => item.code)).toEqual(['ORDER']);
  });
});

describe('pricing: charges follow the ongkir subtotal and Boncengan rules (Owner, 1 Nov 2026)', () => {
  it('computes rain and out-of-operation charges from the ongkir after the service Pengali, never the base tariff', () => {
    const quote = computeQuote(input({ destination_region: 'Paciran', rain: true }), RATES, rules({ fareRatio: 2 }));
    expect(quote.deliveryFee).toBe(40000);
    expect(quote.lines.find((line) => line.code === 'RAIN')?.amount).toBe(12000);
  });
  it('Boncengan: charges follow the 2,5x ongkir subtotal and the charge of every extra place is doubled', () => {
    const regular = computeQuote(input({ rain: true, extra_stops: 2, extra_stop_amount: 8000 }), RATES, rules());
    const boncengan = computeQuote(input({ rain: true, extra_stops: 2, extra_stop_amount: 8000, ongkir_multiplier: 2.5 }), RATES, rules());
    expect(boncengan.deliveryFee).toBe(25000);
    expect(boncengan.lines.find((line) => line.code === 'RAIN')?.amount).toBe(Math.ceil(25000 * 0.3 / 1000) * 1000);
    expect(regular.lines.find((line) => line.code === 'EXTRA_STOP')?.amount).toBe(8000);
    expect(boncengan.lines.find((line) => line.code === 'EXTRA_STOP')?.amount).toBe(16000);
  });
  it('Biaya luar operasional starts at Rp5.000', () => {
    const quote = computeQuote(input({ out_of_operation: true }), RATES, rules());
    expect(quote.lines.find((line) => line.code === 'OUT_OF_OPERATION')?.amount).toBeGreaterThanOrEqual(5000);
  });
});

describe('pricing: Ed-Random (bantuan harian)', () => {
  const random = (over: Partial<PricingRules['service']> = {}): PricingRules => {
    const base = rules({ code: 'ED_RANDOM', name: 'Ed-Random', fareRatio: 1, minimumFare: 7000, sameDirectionSurcharge: 0, ...over });
    return { ...base, charges: { ...base.charges, SPECIAL_FEE: charge('SPECIAL_FEE', { name: 'Biaya Layanan', calculation: 'FIXED', fixedAmount: 10000 }) } };
  };
  it('prices the region of the place at 1x, minimum Rp7.000, plus Fee Khusus', () => {
    const quote = computeQuote(input({ destination_region: 'Deket' }), RATES, random());
    expect(quote.deliveryFee).toBe(12000);
    expect(quote.additionalCharge).toBe(10000);
    expect(quote.lines.map((line) => [line.label, line.amount])).toEqual([['Ongkos kirim', 12000], ['Biaya Layanan', 10000]]);
    expect(computeQuote(input({ destination_region: 'Sukodadi', tariff_type: 'LAMKOT' }), [rate('Sukodadi', 'LAMKOT', 3000)], random()).deliveryFee).toBe(7000);
  });
  it('lets Admin change Fee Khusus and keeps it out of other services', () => {
    const changed = random();
    changed.charges.SPECIAL_FEE = charge('SPECIAL_FEE', { name: 'Biaya Layanan', calculation: 'FIXED', fixedAmount: 15000 });
    expect(computeQuote(input(), RATES, changed).additionalCharge).toBe(15000);
    expect(computeQuote(input(), RATES, { ...rules(), charges: { ...CHARGES, SPECIAL_FEE: charge('SPECIAL_FEE', { calculation: 'FIXED', fixedAmount: 10000 }) } }).additionalCharge).toBe(0);
  });
  it('charges Biaya Tambahan Durasi only after the first 30 minutes of work, per started 30 minute block', () => {
    const duration = (minutes: number) => computeQuote(input({ waiting_minutes: minutes }), RATES, random()).lines.find((line) => line.code === 'WAITING');
    expect([duration(30), duration(31)?.amount, duration(61)?.amount]).toEqual([undefined, 5000, 10000]);
    expect(duration(31)?.label).toBe('Biaya tambahan durasi (1 blok)');
  });
  it('takes commission on ongkir plus Fee Khusus plus duration like every biaya tambahan', () => {
    expect(computeQuote(input({ waiting_minutes: 31 }), RATES, random()).commissionAmount).toBe(Math.round((10000 + 10000 + 5000) * 0.15));
  });
});
