import { describe, expect, it } from 'vitest';
import { computeQuote, type ChargeRule, type PricingRules, type QuoteInput, type Rate } from '../src/modules/pricing/quote.js';
import { priceRoutePlan } from '../src/modules/orders/route-plan.js';
import { regionKey } from '../src/modules/master/region.js';

/** Revisi Cak Ed 22 Nov 2026, tahap 2: Ed Bike NO LAMKOT, rute NO LAMKOT. Rain is covered by rain-satellite.test.ts and charge-hujan.test.ts. */
const rate = (name: string, type: 'LAMKOT' | 'NO_LAMKOT', amount: number): Rate => ({ id: name + '-' + type, regionKey: regionKey(name), regionName: name, tariffType: type, amount });
const RATES: Rate[] = [rate('Lamongan Kota', 'LAMKOT', 10000), rate('Babat', 'NO_LAMKOT', 15000), rate('Sukodadi', 'NO_LAMKOT', 8000), rate('Paciran', 'NO_LAMKOT', 20000)];
const stop: ChargeRule = { code: 'EXTRA_STOP', name: 'Tambah tempat', calculation: 'FIXED', ratioPercent: 0, minimumAmount: 0, fixedAmount: 4000, thresholdAmount: null, active: true };
const rules = (over: Partial<PricingRules['service']> = {}): PricingRules => ({
  service: { id: 's1', code: 'ED_SEND', name: 'Ed Send', fareRatio: 1, minimumFare: 0, sameDirectionSurcharge: 0, active: true, ...over },
  commission: { ruleId: 'c1', percent: 15 }, charges: { EXTRA_STOP: stop }, quantityTiers: [],
});
const input = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: 'Lamongan Kota', order_count: 0, extra_stops: 0, waiting_minutes: 0, night: false, rain: false, out_of_operation: false, round_trip: false, ...over,
});
const bike = { code: 'ED_BIKE', fareRatio: 1.5 };

describe('Revisi 22 Nov tahap 2: Ed Bike and Rute NO LAMKOT', () => {
  const noLamkot = { tariff_type: 'NO_LAMKOT' as const, origin_region: 'Sukodadi', destination_region: 'Babat' };
  it('Ed Bike to a NO LAMKOT region pays its Pengali 1,5x on a LAMKOT order too', () => {
    expect(computeQuote(input({ destination_region: 'Babat' }), RATES, rules(bike)).deliveryFee).toBe(23000);
  });
  it('Beda arah = (asal + tujuan) x Pengali; Searah = tertinggi x Pengali + terkecil x 50%', () => {
    expect(computeQuote(input({ ...noLamkot, route: 'BEDA_ARAH' }), RATES, rules(bike)).deliveryFee).toBe(35000);
    expect(computeQuote(input({ ...noLamkot, route: 'SEARAH' }), RATES, rules(bike)).deliveryFee).toBe(27000);
    expect(computeQuote(input({ ...noLamkot, route: 'SEARAH' }), RATES, rules()).deliveryFee).toBe(19000);
  });
  it('Ed Car keeps its Searah rule: (tertinggi + terkecil x 50%) x Pengali', () => {
    expect(computeQuote(input({ ...noLamkot, route: 'SEARAH' }), RATES, rules({ code: 'ED_CAR', fareRatio: 2 })).deliveryFee).toBe(38000);
  });
  it('an added NO LAMKOT place costs nothing on Sejalan and the pair rule on Searah', () => {
    const price = (route: 'SEJALAN' | 'SEARAH') => priceRoutePlan({
      pickup: { address: 'Sukodadi', region_name: 'Sukodadi', additional: [{ address: 'Babat', region_name: 'Babat' }] },
      destination: { address: 'Paciran', region_name: 'Paciran' },
      plan: { order: ['P0', 'P1', 'D0'], links: { 'P0>P1': route } }, orderTariff: 'NO_LAMKOT', orderRoute: 'BEDA_ARAH', rates: RATES, rules: rules(),
    }).amounts['P1'];
    expect(price('SEJALAN')).toBe(0);
    expect(price('SEARAH')).toBe(19000);
  });
});
