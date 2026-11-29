import { describe, expect, it } from 'vitest';
import { computeQuote, type ChargeRule, type PricingRules, type QuoteInput, type Rate } from '../src/modules/pricing/quote.js';
import { priceRoutePlan } from '../src/modules/orders/route-plan.js';
import { rainFromForecast, rainFromMinutely15 } from '../src/modules/orders/rain.js';
import { regionKey } from '../src/modules/master/region.js';

/** Revisi Cak Ed 22 Nov 2026, tahap 2: charge hujan per 15 menit, Ed Bike NO LAMKOT, rute NO LAMKOT. */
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

describe('Revisi 22 Nov tahap 2: rain from 15-minute data', () => {
  const now = new Date('2026-11-22T10:07:00Z');
  // Lamongan answers in WIB (UTC+7): 17:00 local is 10:00 UTC.
  const body = (slots: [string, number][]) => ({ utc_offset_seconds: 25200, minutely_15: { time: slots.map(([time]) => time), precipitation: slots.map(([, mm]) => mm) } });

  it('reads the newest finished slot and turns it into mm per hour', () => {
    const reading = rainFromMinutely15(body([['2026-11-22T16:45', 0], ['2026-11-22T17:00', 0.2], ['2026-11-22T17:15', 3]]), now);
    expect(reading).toEqual({ available: true, mm: 0.2, mm_per_hour: 0.8, raining: true });
  });
  it('calls a drizzle under 0,1 mm per hour not raining, and old or broken data unavailable', () => {
    expect(rainFromMinutely15(body([['2026-11-22T17:00', 0.02]]), now)).toMatchObject({ available: true, mm_per_hour: 0.08, raining: false });
    expect(rainFromMinutely15(body([['2026-11-22T15:45', 2]]), now)).toEqual({ available: false });
    expect(rainFromMinutely15({ current: { precipitation: 2 } }, now)).toEqual({ available: false });
  });
});

describe('Revisi 29 Nov: rain also from the second slot, the running hour and the weather code', () => {
  const now = new Date('2026-11-29T00:07:00Z');
  const base = (over: Record<string, unknown>) => ({ utc_offset_seconds: 25200, ...over });
  const slots = (list: [string, number][]) => ({ time: list.map(([time]) => time), precipitation: list.map(([, mm]) => mm) });
  it('rain in the second newest slot or in the running hour counts even when the newest slot is dry', () => {
    expect(rainFromForecast(base({ minutely_15: slots([['2026-11-29T07:00', 0.3], ['2026-11-29T07:15', 0]]) }), now)).toMatchObject({ available: true, raining: true, mm_per_hour: 1.2 });
    expect(rainFromForecast(base({ minutely_15: slots([['2026-11-29T07:00', 0]]), hourly: { time: ['2026-11-29T07:00', '2026-11-29T08:00'], precipitation: [0, 0.8] } }), now)).toMatchObject({ raining: true, mm_per_hour: 0.8 });
  });
  it('a rain weather code counts as rain without any measured mm; a dry answer is not rain', () => {
    expect(rainFromForecast(base({ minutely_15: slots([['2026-11-29T07:00', 0]]), current: { weather_code: 80 } }), now)).toMatchObject({ available: true, raining: true });
    expect(rainFromForecast(base({ minutely_15: slots([['2026-11-29T07:00', 0]]), current: { weather_code: 3 } }), now)).toMatchObject({ available: true, raining: false, mm_per_hour: 0 });
    expect(rainFromForecast({}, now)).toEqual({ available: false });
  });
});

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
