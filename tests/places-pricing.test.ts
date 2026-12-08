import { describe, expect, it } from 'vitest';
import { computeQuote, extraPlaceAmount, type PricingRules, type Rate } from '../src/modules/pricing/quote.js';
import { placesPricing } from '../src/modules/orders/places-pricing.js';
import { resolveDriverOrderParties } from '../src/modules/orders/parties.js';
import { driverOrderPartyPayload } from '../src/web/ui/order-party-form.js';

const rates: Rate[] = [
  { id: 'a', regionKey: 'lamongan', regionName: 'Lamongan', tariffType: 'LAMKOT', amount: 7000 },
  { id: 'b', regionKey: 'babat', regionName: 'Babat', tariffType: 'NO_LAMKOT', amount: 20000 },
  { id: 'c', regionKey: 'paciran', regionName: 'Paciran', tariffType: 'NO_LAMKOT', amount: 30000 },
];
const rules = (tiers: PricingRules['quantityTiers'] = []): PricingRules => ({
  service: { id: 's', code: 'ED_SEND', name: 'Ed Send', fareRatio: 0.5, minimumFare: 7000, sameDirectionSurcharge: 4000, active: true },
  commission: { ruleId: 'c', percent: 15 },
  charges: { EXTRA_STOP: { code: 'EXTRA_STOP', name: 'Tambah tempat', calculation: 'FIXED', ratioPercent: null, minimumAmount: 0, fixedAmount: 4000, thresholdAmount: null, active: true } },
  quantityTiers: tiers,
});

describe('Tambah tempat NO LAMKOT (Owner, 22 Okt 2026)', () => {
  it('two NO LAMKOT places in a row are priced between them by the route, not a flat 4.000', () => {
    const base = { tariff_type: 'NO_LAMKOT' as const, previous_regions: ['Babat'], region: 'Paciran' };
    expect(extraPlaceAmount({ ...base, route: 'BEDA_ARAH' }, rates, rules())).toBe(25000);
    // Cak Ed, 22 Nov 2026: Searah = tertinggi x Pengali + terkecil x 50%; Sejalan adds nothing for an added place.
    expect(extraPlaceAmount({ ...base, route: 'SEARAH' }, rates, rules())).toBe(25000);
    expect(extraPlaceAmount({ ...base, route: 'SEJALAN' }, rates, rules())).toBe(0);
  });

  it('a LAMKOT order with two NO LAMKOT addresses still pairs them (any number of addresses)', () => {
    expect(extraPlaceAmount({ tariff_type: 'LAMKOT', route: 'BEDA_ARAH', previous_regions: ['Lamongan', 'Babat'], region: 'Paciran' }, rates, rules())).toBe(25000);
  });

  it('a LAMKOT place keeps the master fixed amount', () => {
    expect(extraPlaceAmount({ tariff_type: 'LAMKOT', route: 'BEDA_ARAH', previous_regions: ['Lamongan'], region: 'Lamongan' }, rates, rules())).toBe(4000);
  });

  it('a NO LAMKOT place after a LAMKOT place pays its own region ongkir (6 Okt rule)', () => {
    expect(extraPlaceAmount({ tariff_type: 'LAMKOT', route: 'BEDA_ARAH', previous_regions: ['Lamongan'], region: 'Babat' }, rates, rules())).toBe(20000);
  });

  it('adds every extra place by its own regions and the order total of porsi over all places', async () => {
    const pricing = await placesPricing({} as never, {
      service_code: 'ED_FOOD', tariff_type: 'NO_LAMKOT', route: 'BEDA_ARAH', order_count: 0, rates, rules: rules(),
      stops: [{ region: 'Babat', extra: false }, { region: 'Paciran', extra: true }, { region: 'Babat', extra: false }],
      quantities: [{ quantity: 5 }, { quantity: 7 }],
    });
    expect(pricing).toMatchObject({ order_count: 12, extra_stops: 1, extra_stop_amount: 25000, stop_amounts: [25000] });
    expect(pricing.parts).toBeUndefined();
  });

  it('5 + 7 porsi reaches the jumlah order tier that starts at 10', () => {
    const tiers = [{ minQty: 10, maxQty: null, ratioPercent: 50, unit: null }];
    const quote = (order_count: number) => computeQuote({ tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: 'Lamongan', order_count, extra_stops: 0, waiting_minutes: 0, night: false, rain: false, out_of_operation: false, round_trip: false }, rates, rules(tiers));
    expect(quote(7).lines.some((line) => line.code === 'QUANTITY_CHARGE')).toBe(false);
    expect(quote(12).lines.some((line) => line.code === 'QUANTITY_CHARGE')).toBe(true);
  });
});

describe('WhatsApp penerima opsional (Owner, 22 Okt 2026)', () => {
  const sender = { name: 'Pengirim', whatsapp: '081234567890' };
  it('the form accepts a recipient with a name only when the recipient is not the customer', () => {
    const payload = driverOrderPartyPayload({ service_code: 'ED_SEND', customer_role: 'SENDER', sender, service_recipient: { name: 'Penerima', whatsapp: '' }, delivery_fee_payer: 'SENDER' });
    expect(payload.parties.service_recipient).toEqual({ name: 'Penerima', whatsapp: '' });
  });
  it('but the recipient who owns the invoice needs a number, and a typed number must be valid', () => {
    expect(() => driverOrderPartyPayload({ service_code: 'ED_SEND', customer_role: 'RECIPIENT', sender, service_recipient: { name: 'Penerima', whatsapp: '' }, delivery_fee_payer: 'SENDER' })).toThrow(/whatsapp/i);
    expect(() => driverOrderPartyPayload({ service_code: 'ED_SEND', customer_role: 'SENDER', sender, service_recipient: { name: 'Penerima', whatsapp: '12' }, delivery_fee_payer: 'SENDER' })).toThrow(/tidak valid/i);
  });
  it('the server keeps a recipient without a number and still requires one for the customer', () => {
    const ok = resolveDriverOrderParties({ service_code: 'ED_SEND', customer_role: 'SENDER', sender, service_recipient: { name: 'Penerima' }, delivery_fee_payer: 'SENDER' });
    expect(ok.snapshot.service_recipient).toEqual({ name: 'Penerima', whatsapp: '' });
    expect(() => resolveDriverOrderParties({ service_code: 'ED_SEND', customer_role: 'RECIPIENT', sender, service_recipient: { name: 'Penerima' }, delivery_fee_payer: 'SENDER' })).toThrow();
  });
});

describe('Tambah tempat dalam 25 meter (Owner, 8 Nov 2026)', () => {
  it('a place declared within 25 m is free and a place over 25 m keeps the usual charge', async () => {
    const { priceRoutePlan, normalizePlan, stopKeys } = await import('../src/modules/orders/route-plan.js');
    const pickup = { region_name: 'Lamongan', additional: [{ outlet_name: 'Dekat', region_name: 'Lamongan', over_25m: false }, { outlet_name: 'Jauh', region_name: 'Lamongan', over_25m: true }, { outlet_name: 'Lama', region_name: 'Lamongan' }] };
    const destination = { region_name: 'Lamongan' };
    const plan = normalizePlan(undefined, stopKeys(pickup, destination));
    const view = priceRoutePlan({ pickup, destination, plan, orderTariff: 'LAMKOT', orderRoute: 'BEDA_ARAH', rates, rules: rules() });
    expect(view.amounts).toEqual({ P1: 0, P2: 4000, P3: 4000 });
    expect(view.total).toBe(8000);
  });
});

describe('Order campuran LAMKOT + NO LAMKOT (Cak Ed, 22 Nov 2026)', () => {
  it('the first added NO LAMKOT place becomes the ongkir utama and the LAMKOT destination is not a charge (Cak Ed, 8 Des 2026)', async () => {
    const { priceRoutePlan, normalizePlan, stopKeys, applyAmounts } = await import('../src/modules/orders/route-plan.js');
    const pickup = { region_name: 'Lamongan', additional: [{ outlet_name: 'Rocket', region_name: 'Babat' }] };
    const destination = { region_name: 'Lamongan' };
    const plan = normalizePlan(undefined, stopKeys(pickup, destination));
    const view = priceRoutePlan({ pickup, destination, plan, orderTariff: 'LAMKOT', orderRoute: 'BEDA_ARAH', rates, rules: rules() });
    expect(view.base_region).toBe('Babat');
    expect(view.amounts).toEqual({ P1: 0 });
    expect(view.total).toBe(0);
    expect(view.lamkot_count).toBe(0);
    const saved = applyAmounts(pickup, destination, plan, view.amounts, view.base_region);
    expect(saved.destination).toMatchObject({ base_region: 'Babat' });
    // The quote takes the NO LAMKOT region as its basis: 20.000 x 0,5 = 10.000, plus the LAMKOT destination as one place.
    const quote = computeQuote({ tariff_type: 'LAMKOT', route: 'BEDA_ARAH', destination_region: 'Lamongan', origin_region: 'Lamongan', base_region: 'Babat', order_count: 0, extra_stops: 0, extra_stop_amount: 0, waiting_minutes: 0, night: false, rain: false, out_of_operation: false, round_trip: false }, rates, rules());
    expect(quote.deliveryFee).toBe(10000);
    expect(quote.deliveryFee + quote.additionalCharge).toBe(10000);
    // A second LAMKOT place adds another Rp4.000. With two NO LAMKOT places the highest (Paciran 30.000) is the ongkir utama and the
    // smaller one (Babat) is charged by its Rute against it: Beda arah = 20.000 x 0,5, Searah = 50% x 20.000, Sejalan = Tambahan Sejalan.
    const more = { ...pickup, additional: [...pickup.additional, { outlet_name: 'Toko', region_name: 'Lamongan' }, { outlet_name: 'Jauh', region_name: 'Paciran' }] };
    const priceWith = (route: 'BEDA_ARAH' | 'SEARAH' | 'SEJALAN') => priceRoutePlan({ pickup: more, destination, plan: { ...normalizePlan(undefined, stopKeys(more, destination)), links: { 'P1>P3': route } }, orderTariff: 'LAMKOT', orderRoute: 'BEDA_ARAH', rates, rules: rules() });
    const second = priceWith('BEDA_ARAH');
    expect(second.base_region).toBe('Paciran');
    expect(second.amounts).toEqual({ P1: 10000, P2: 4000, P3: 0 });
    expect(priceWith('SEARAH').amounts.P1).toBe(10000);
    expect(priceWith('SEJALAN').amounts.P1).toBe(4000);
  });

  it('a NO LAMKOT main destination stays the ongkir utama when it is the highest, and is charged by its Rute when it is not', async () => {
    const { priceRoutePlan, normalizePlan, stopKeys } = await import('../src/modules/orders/route-plan.js');
    const lower = { region_name: 'Lamongan', additional: [{ outlet_name: 'Babat', region_name: 'Babat' }] };
    const high = priceRoutePlan({ pickup: lower, destination: { region_name: 'Paciran' }, plan: normalizePlan(undefined, stopKeys(lower, { region_name: 'Paciran' })), orderTariff: 'LAMKOT', orderRoute: 'BEDA_ARAH', rates, rules: rules() });
    expect(high.base_region).toBeNull();
    expect(high.amounts).toEqual({ P1: 10000 });
    const higher = { region_name: 'Lamongan', additional: [{ outlet_name: 'Paciran', region_name: 'Paciran' }] };
    const low = priceRoutePlan({ pickup: higher, destination: { region_name: 'Babat' }, plan: normalizePlan(undefined, stopKeys(higher, { region_name: 'Babat' })), orderTariff: 'LAMKOT', orderRoute: 'BEDA_ARAH', rates, rules: rules() });
    expect(low.base_region).toBe('Paciran');
    expect(low.amounts).toEqual({ P1: 0, D0: 10000 });
  });

  it('the driver order form prices the same way before the order exists', async () => {
    const pricing = await placesPricing({} as never, {
      service_code: 'ED_SEND', tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 0, rates, rules: rules(),
      stops: [{ region: 'Lamongan', extra: false }, { region: 'Babat', extra: true }, { region: 'Paciran', extra: true }, { region: 'Lamongan', extra: false }],
      quantities: [],
    });
    expect(pricing).toMatchObject({ base_region: 'Paciran', stop_amounts: [10000, 0], extra_stops: 2, extra_stop_amount: 10000 });
    expect(pricing.main_stop_amount).toBeUndefined();
  });

  it('a fully LAMKOT order and the plan without NO LAMKOT places clear the promotion', async () => {
    const { priceRoutePlan, normalizePlan, stopKeys, applyAmounts } = await import('../src/modules/orders/route-plan.js');
    const pickup = { region_name: 'Lamongan', additional: [{ outlet_name: 'Toko', region_name: 'Lamongan' }] };
    const destination = { region_name: 'Lamongan', base_region: 'Babat', stop_amount: 4000 };
    const plan = normalizePlan(undefined, stopKeys(pickup, destination));
    const view = priceRoutePlan({ pickup, destination, plan, orderTariff: 'LAMKOT', orderRoute: 'BEDA_ARAH', rates, rules: rules() });
    expect(view.base_region).toBeNull();
    expect(view.amounts).toEqual({ P1: 4000 });
    const saved = applyAmounts(pickup, destination, plan, view.amounts, view.base_region);
    expect(saved.destination).not.toHaveProperty('base_region');
    expect(saved.destination).not.toHaveProperty('stop_amount');
  });
});
