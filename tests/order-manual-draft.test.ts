import { describe, expect, it } from 'vitest';
import { manualOrderDraft, regionChoices, type ParsedChat } from '../src/web/ui/order-manual-draft.js';

const parsed = (over: Partial<ParsedChat> = {}): ParsedChat => ({
  service_code: 'ED_FOOD', customer_name: 'Rina', customer_whatsapp: '+6281200000401', customer_known: false, recipient_name: null, recipient_whatsapp: null,
  pickup: { outlet_id: null, outlet_name: 'Warung Barokah', address: null, region_name: null }, destination: { address: 'Jl Uji 5', region_name: 'Made, Lamongan, Lamongan', region_candidates: [] },
  item_description: 'nasi goreng 2\nes teh 1', payment_method: null, notes: 'jangan pedas', delivery_fee_payer: null, passenger_count: null, scheduled_at: null, schedule_text: null, purchase_amount: null, map_link: null,
  confidence: 1, warnings: [], missing_fields: [], assumptions: [], read_by: 'LOCAL', checks: [], unread: [], ...over,
});
const now = new Date('2026-12-23T03:00:00Z');
const values = (over: Partial<ParsedChat> = {}) => manualOrderDraft(parsed(over), now).values;

describe('Order Manual: hasil baca chat menjadi isian form', () => {
  it('nama tempat dan alamatnya sama-sama masuk ke Alamat Pembelian', () => {
    expect(values().pickup).toBe('Warung Barokah');
    expect(values({ pickup: { outlet_id: null, outlet_name: 'Warung Barokah', address: 'Jl Pasar 1', region_name: null } }).pickup).toBe('Warung Barokah, Jl Pasar 1');
    expect(values({ pickup: { outlet_id: null, outlet_name: 'Warung Barokah', address: 'warung barokah jl pasar 1', region_name: 'Made' } })).toMatchObject({ pickup: 'warung barokah jl pasar 1', pickup_region: 'Made' });
  });
  it('pesanan Ed Food dan Ed Shop masuk ke Catatan karena form tidak punya kolomnya', () => {
    expect(values()).toMatchObject({ notes: 'Pesanan:\n- nasi goreng 2\n- es teh 1\njangan pedas', item: '' });
    expect(values({ service_code: 'ED_SEND', item_description: 'kue 2 dus', notes: null })).toMatchObject({ item: 'kue 2 dus', notes: '' });
  });
  it('jadwal masuk ke kolomnya bila ada, selain itu ke Catatan', () => {
    expect(values({ service_code: 'ED_CAR', item_description: null, notes: null, scheduled_at: '2026-12-24T07:00', schedule_text: 'besok jam 7 pagi', passenger_count: 3 })).toMatchObject({ schedule: '2026-12-24T07:00', passengers: '3', notes: '' });
    expect(values({ service_code: 'ED_BIKE', item_description: null, notes: null, scheduled_at: '2026-12-24T07:00', schedule_text: 'besok jam 7 pagi', passenger_count: 2 })).toMatchObject({ schedule: '', passengers: '', notes: 'Jam Jemput: besok jam 7 pagi\nPenumpang: 2 Orang' });
    expect(values({ item_description: null, notes: null, schedule_text: 'jam 12' }).notes).toBe('Jam Antar: jam 12');
  });
  it('jadwal yang sudah lewat tidak diisikan supaya order tidak ditolak', () => {
    const draft = manualOrderDraft(parsed({ service_code: 'ED_CAR', item_description: null, notes: null, passenger_count: 1, scheduled_at: '2026-12-23T07:00', schedule_text: 'jam 7 pagi' }), now);
    expect(draft.values).toMatchObject({ schedule: '', notes: 'Jam Jemput: jam 7 pagi' });
    expect(draft.checks).toContainEqual({ field: 'schedule', label: 'Jadwal', reason: 'Waktunya sudah lewat. Tanyakan jam yang baru.' });
  });
  it('penumpang lebih dari 6 tidak muat di Ed Car dan disebutkan', () => {
    const draft = manualOrderDraft(parsed({ service_code: 'ED_CAR', item_description: null, notes: null, passenger_count: 9 }), now);
    expect(draft.values).toMatchObject({ passengers: '', notes: 'Penumpang: 9 Orang' });
    expect(draft.checks).toContainEqual({ field: 'passengers', label: 'Jumlah Penumpang', reason: 'Di chat 9 orang, form hanya sampai 6.' });
  });
  it('penerima Ed Send yang belum lengkap tetap terbawa di Catatan', () => {
    const send = { service_code: 'ED_SEND', item_description: 'dokumen', notes: null } as const;
    expect(values({ ...send, recipient_name: 'Bu Tin', recipient_whatsapp: '+6281200000402' })).toMatchObject({ recipient_name: 'Bu Tin', recipient_whatsapp: '+6281200000402', notes: '' });
    const alone = manualOrderDraft(parsed({ ...send, recipient_name: 'Bu Tin' }), now);
    expect(alone.values).toMatchObject({ recipient_name: 'Bu Tin', notes: 'Penerima: Bu Tin' });
    expect(alone.missing).toContain('WhatsApp Penerima');
  });
  it('pembayar ongkir, nominal belanja, dan link lokasi tidak hilang', () => {
    expect(values({ service_code: 'ED_SEND', item_description: 'dokumen', notes: null, delivery_fee_payer: 'RECIPIENT', map_link: 'https://maps.app.goo.gl/uji' }).notes).toBe('Ongkir Dibayar Penerima\nLokasi: https://maps.app.goo.gl/uji');
    expect(values({ purchase_amount: 45000 }).purchase).toBe('45000');
    expect(values({ service_code: 'ED_SEND', item_description: 'dokumen', notes: null, purchase_amount: 45000 })).toMatchObject({ purchase: '', notes: 'Nominal Di Chat: Rp45.000' });
  });
  it('Ed-Random memakai satu lokasi', () => {
    expect(manualOrderDraft(parsed({ service_code: 'ED_RANDOM', item_description: 'angkat lemari', notes: null, pickup: { outlet_id: null, outlet_name: null, address: null, region_name: null } }), now)).toMatchObject({ values: { pickup: '', item: 'angkat lemari' }, missing: [] });
  });
  it('catatan tidak melebihi batas kolomnya', () => {
    expect(values({ notes: 'x'.repeat(1500) }).notes.length).toBeLessThanOrEqual(1000);
  });
  it('menyebut isian wajib yang tidak ada di chat, sesuai layanannya', () => {
    const empty = { customer_name: null, customer_whatsapp: null, item_description: null, notes: null, pickup: { outlet_id: null, outlet_name: null, address: null, region_name: null }, destination: { address: null, region_name: null, region_candidates: [] } };
    expect(manualOrderDraft(parsed(empty), now).missing).toEqual(['WhatsApp Pelanggan', 'Nama Pelanggan', 'Alamat Pembelian', 'Alamat Tujuan', 'Region Tujuan', 'Pesanan']);
    expect(manualOrderDraft(parsed({ ...empty, service_code: 'ED_CAR' }), now).missing).toEqual(['WhatsApp Pelanggan', 'Nama Pelanggan', 'Alamat Jemput', 'Alamat Tujuan', 'Region Tujuan', 'Jumlah Penumpang']);
    expect(manualOrderDraft(parsed({ ...empty, service_code: null }), now).missing).toContain('Layanan');
  });
  it('peringatan server ikut masuk ke daftar cek', () => {
    expect(manualOrderDraft(parsed({ warnings: ['Nomor WhatsApp pelanggan tidak valid.'], checks: [{ field: 'items', label: 'Pesanan', reason: 'Cek jumlahnya.' }] }), now).checks).toEqual([{ field: 'items', label: 'Pesanan', reason: 'Cek jumlahnya.' }, { field: null, label: 'Isian', reason: 'Nomor WhatsApp pelanggan tidak valid.' }]);
  });
});

describe('Order Manual: pilihan region', () => {
  it('ditulis singkat beserta asalnya', () => {
    expect(regionChoices([{ name: 'Made, Lamongan, Lamongan', source: 'ORDER_LAMA', orders: 3 }, { name: 'Balun, Turi, Lamongan', source: 'AI', orders: 0 }, { name: 'Sukodadi, Sukodadi, Lamongan', source: 'CHAT', orders: 0 }])).toEqual([
      { value: 'Made, Lamongan, Lamongan', label: 'Made, Lamongan', source: '3 Order Sebelumnya' }, { value: 'Balun, Turi, Lamongan', label: 'Balun, Turi', source: 'Saran AI' }, { value: 'Sukodadi, Sukodadi, Lamongan', label: 'Sukodadi, Sukodadi', source: 'Mirip Di Chat' },
    ]);
  });
});
