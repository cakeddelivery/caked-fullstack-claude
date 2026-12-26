import { describe, expect, it } from 'vitest';
import { needsAssistant } from '../src/shared/order-chat/needs-assistant.js';
import { aiChecks, aiFields } from '../src/web/ui/driver-chat-ai.js';
import type { ParsedChat } from '../src/web/ui/order-manual-draft.js';
import { readOrderChat } from '../src/web/ui/order-draft-parser.js';

const answer = (over: Partial<ParsedChat> = {}): ParsedChat => ({
  service_code: 'ED_FOOD', customer_name: null, customer_whatsapp: null, customer_known: false, recipient_name: null, recipient_whatsapp: null,
  pickup: { outlet_id: null, outlet_name: null, address: null, region_name: null }, destination: { address: null, region_name: null, region_candidates: [] },
  item_description: null, payment_method: null, notes: null, delivery_fee_payer: null, passenger_count: null, scheduled_at: null, schedule_text: null, purchase_amount: null, map_link: null,
  confidence: null, warnings: [], missing_fields: [], assumptions: [], read_by: 'LOCAL_AI', checks: [], unread: [], ...over,
});

describe('AI cadangan di Order Baru driver', () => {
  it('hanya diminta bila pembacaan di HP belum lengkap', () => {
    expect(needsAssistant(readOrderChat('pesen nasi goreng 2 di warung barokah, antar ke jl mawar 12, a.n Rina 081200000201', 'ED_FOOD').reading)).toBe(false);
    expect(needsAssistant(readOrderChat('pesen nasi goreng 2 di warung barokah', 'ED_FOOD').reading)).toBe(true);
  });

  it('mengisi yang kosong saja; yang sudah terbaca di HP tidak diganti', () => {
    const local = { customer_name: 'Rina', pickup_outlet_name: 'warung barokah' };
    const added = aiFields(local, answer({ customer_name: 'Orang Lain', customer_whatsapp: '+6281200000309', purchase_amount: 25000, payment_method: 'BANK_TRANSFER',
      pickup: { outlet_id: null, outlet_name: 'Warung Lain', address: 'Jl. Uji 7', region_name: 'Desa A' }, destination: { address: 'gapura biru', region_name: 'Desa B', region_candidates: [] }, item_description: 'nasi goreng 2' }), 'ED_FOOD');
    expect(added).toEqual({ customer_whatsapp: '+6281200000309', purchase_amount: '25000', payment_method: 'BANK_TRANSFER', pickup_address: 'Jl. Uji 7', origin_region: 'Desa A', destination_address: 'gapura biru', destination_region: 'Desa B', item_description: 'nasi goreng 2' });
  });

  it('catatan dari server ditambahkan hanya bila belum tertulis', () => {
    expect(aiFields({ notes: 'Jam antar: jam 7\njangan pedes' }, answer({ notes: 'Jangan pedes' }), 'ED_FOOD')).toEqual({});
    expect(aiFields({ notes: 'jangan pedes' }, answer({ notes: 'jangan pedes\npagar hijau' }), 'ED_FOOD')).toEqual({ notes: 'jangan pedes\npagar hijau' });
  });

  it('Ed Bike dan Ed Car tidak menerima detail barang, dan pembayar ongkir hanya untuk Ed Send', () => {
    const data = answer({ item_description: 'tas 1', delivery_fee_payer: 'RECIPIENT', recipient_name: 'Bu Tin' });
    expect(aiFields({}, data, 'ED_BIKE')).toEqual({});
    expect(aiFields({}, data, 'ED_SEND')).toEqual({ item_description: 'tas 1', delivery_fee_payer: 'RECIPIENT', recipient_name: 'Bu Tin' });
  });

  it('catatan AI dan peringatan server ikut tampil tanpa mengulang yang sudah ada', () => {
    const same = { field: 'destination' as const, label: 'Alamat Tujuan', reason: 'Dua pilihan.' };
    const fresh = { field: 'pickup' as const, label: 'Alamat Jemput', reason: 'Dibaca oleh AI. Cocokkan dengan chat.' };
    expect(aiChecks([same], answer({ checks: [same, fresh], warnings: ['Nomor WhatsApp pelanggan tidak valid.'] }))).toEqual([same, fresh, { field: null, label: 'Isian', reason: 'Nomor WhatsApp pelanggan tidak valid.' }]);
  });
});
