import { describe, expect, it } from 'vitest';
import { detectOrderService, serviceDraftFields } from '../src/web/ui/order-service-schema.js';
import { DraftGuard, canonicalDraftField, localOrderDraft } from '../src/web/ui/order-draft-parser.js';
import { createRuleParser } from '../src/adapters/rule-order-parser.js';

const services = ['ED_FOOD', 'ED_SEND', 'ED_BIKE', 'ED_CAR', 'ED_SHOP'];
const context = { services: services.map(code => ({ code, name: code.replace('ED_', 'Ed ') })), regions: [], outlets: [], products: [] };
const examples = [
  ['ED_SEND', 'Ambil paket dokumen di Jalan Uji 1, antar ke Jalan Contoh 2'],
  ['ED_BIKE', 'Ojek jemput di Jalan Uji 1, antar ke Jalan Contoh 2, 1 orang'],
  ['ED_CAR', 'Mobil jemput di Jalan Uji 1, antar ke Jalan Contoh 2, 3 penumpang'],
  ['ED_FOOD', 'Order nasi goreng 2 porsi di Warung Uji, antar ke Jalan Contoh 2'],
  ['ED_SHOP', 'Belanja sabun 2 pcs di Toko Uji, antar ke Jalan Contoh 2'],
] as const;

describe('classify before parsing active service fields', () => {
  it.each(examples)('selects %s from an unlabeled chat before field extraction', (code, text) => {
    expect(detectOrderService(text, services).code).toBe(code);
    const draft = localOrderDraft(text, detectOrderService(text, services).code ?? undefined);
    expect(draft.service_code).toBe(code);
    expect(draft.destination_address).toBe('Jalan Contoh 2');
    for (const key of Object.keys(draft)) expect(serviceDraftFields(code)).toContain(key);
    if (code === 'ED_SEND' || code === 'ED_BIKE' || code === 'ED_CAR') {
      expect(draft.pickup_outlet_name).toBeUndefined();
      expect(draft.pickup_address).toBe('Jalan Uji 1');
    }
    if (code === 'ED_BIKE' || code === 'ED_CAR') {
      expect(draft.item_description).toBeUndefined();
      expect(draft.order_count).toBe(code === 'ED_CAR' ? '3' : '1');
    }
    if (code === 'ED_SHOP') expect(draft.pickup_outlet_name).toBe('Toko Uji');
    if (code === 'ED_FOOD') expect(draft.pickup_outlet_name).toBe('Warung Uji');
  });
  it('uses pickup+delivery for Send even if the package contains food', () => {
    expect(detectOrderService('Ambil nasi di Jalan Uji 1, antar ke Jalan Contoh 2', services).code).toBe('ED_SEND');
    const draft = localOrderDraft('Ambil nasi di Jalan Uji 1, antar ke Jalan Contoh 2', 'ED_SEND');
    expect(draft.pickup_outlet_name).toBeUndefined();
    expect(draft.item_description).toBe('nasi');
  });
  it('documents specificity precedence and requires confirmation for conflicting declarations', () => {
    expect(detectOrderService('Jemput pakai mobil 3 penumpang', services).code).toBe('ED_CAR');
    expect(detectOrderService('Ojek jemput 1 penumpang', services).code).toBe('ED_BIKE');
    expect(detectOrderService('ED FOOD / ED SEND', services)).toMatchObject({ code: null, conflict: true });
    expect(detectOrderService('antar ke Jalan Contoh 2', services).code).toBeNull();
    expect(detectOrderService('hai kak tolong bantu', services).code).toBeNull();
    expect(detectOrderService('mobil', ['ED_FOOD']).code).toBeNull();
  });
  it('honors a manually selected active schema even with contradictory food labels', () => {
    const draft = localOrderDraft('ED FOOD\nNama resto: Warung Uji\nDetail pesanan: Nasi = 2\nAlamat jemput: Jalan Uji 1\nAlamat tujuan: Jalan Contoh 2\nJumlah penumpang: 3', 'ED_CAR');
    expect(draft.service_code).toBe('ED_CAR');
    expect(draft.pickup_address).toBe('Jalan Uji 1');
    expect(draft.order_count).toBe('3');
    expect(draft.item_description).toBeUndefined();
    expect(draft.pickup_outlet_name).toBeUndefined();
  });
  it('keeps recipient contact exclusive to Send when the chat mentions another service', () => {
    const text = 'Layanan: Ed Bike\nNama penerima: Budi\nWA penerima: 081298765432';
    expect(localOrderDraft(text, 'ED_BIKE')).not.toHaveProperty('recipient_whatsapp');
    expect(localOrderDraft(text, 'ED_SEND').recipient_whatsapp).toBe('081298765432');
  });
  it.each(['ED_BIKE', 'ED_CAR'])('maps Nama Penumpang to the customer for %s', async (service) => {
    const text = `${service.replace('_', ' ')}\n\nNama Penumpang : Andini\nAlamat jemput : Jalan Contoh 1\nNo. WA : 081234567890\nJam jemput : skrng\n\nAlamat antar : Terminal Contoh`;
    expect(localOrderDraft(text, service)).toMatchObject({ customer_name: 'Andini', customer_whatsapp: '081234567890', pickup_address: 'Jalan Contoh 1', destination_address: 'Terminal Contoh' });
    expect(await createRuleParser().parse(text, context)).toMatchObject({ customer_name: 'Andini' });
  });
  it('does not treat Nama Penumpang as an Ed Send customer', () => {
    expect(localOrderDraft('ED SEND\nNama Penumpang: Andini', 'ED_SEND')).not.toHaveProperty('customer_name');
  });
  it.each(examples)('rule parser also selects %s before catalog matching', async (code, text) => {
    const raw = await createRuleParser().parse(text, { ...context, products: [{ id: 'synthetic-food', name: 'nasi', price: 1 }] });
    expect(raw.service_code).toBe(code);
    if (code !== 'ED_FOOD' && code !== 'ED_SHOP') {
      expect(raw.pickup_outlet_id ?? null).toBeNull();
      expect(raw.pickup_outlet_name ?? null).toBeNull();
      expect(raw.items ?? []).toEqual([]);
    }
    if (code === 'ED_BIKE' || code === 'ED_CAR') expect(raw.item_description ?? null).toBeNull();
  });
  it('invalidates the previous parser generation after a manual service edit', () => {
    const guard = new DraftGuard();
    const generation = guard.begin();
    guard.edit('service_code');
    const next = guard.begin();
    expect(guard.accept(generation, 'destination_address')).toBe(false);
    expect(guard.accept(next, 'destination_address')).toBe(true);
    expect(guard.accept(next, 'service_code')).toBe(false);
  });
  it('protects manual price fields from later parser suggestions', () => {
    const guard = new DraftGuard();
    const generation = guard.begin();
    guard.edit(canonicalDraftField('parking'));
    guard.edit(canonicalDraftField('stop1.purchase'));
    expect(guard.accept(generation, 'parking_amount')).toBe(false);
    expect(guard.accept(generation, 'purchase_amount')).toBe(false);
  });
});
