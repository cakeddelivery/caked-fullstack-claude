import { describe, expect, it } from 'vitest';
import { createRuleParser } from '../src/adapters/rule-order-parser.js';
import { localOrderDraft, readOrderChat } from '../src/web/ui/order-draft-parser.js';

const layout = '*ED FOOD REGULER*\n*•Nama Pelanggan :* Pelanggan Uji\n*•No. WA :* 0800000000\n*•Alamat Pengantaran (Lengkap) :* Jalan Uji no.111 (TOKO UJI)\n*•Alamat dan Nama tempat pembelian :* Ayam Uji Basrah (Depannya Pegadaian)\n*•Detail pesanan (Nama Pesanan+Jumlah) :*\n1. Paket Kenyang (Nasi Goreng Geprek + Es Teh) = 1\n*Ket. Khusus (optional):*\n_____________________________';
const expected = {
  service_code: 'ED_FOOD', customer_name: 'Pelanggan Uji', customer_whatsapp: '0800000000',
  destination_address: 'Jalan Uji no.111 (TOKO UJI)', pickup_outlet_name: 'Ayam Uji Basrah',
  pickup_address: 'Depannya Pegadaian', item_description: 'Paket Kenyang (Nasi Goreng Geprek + Es Teh) = 1', order_count: '1',
};

describe('supplied WhatsApp layout regression', () => {
  it.each([layout, layout.replace(/\*/g, '')])('extracts bold and plain templates synchronously', text => {
    expect(localOrderDraft(text)).toEqual(expected);
  });
  it('keeps local and rule explicit extraction consistent without requiring a known outlet', async () => {
    const result = await createRuleParser().parse(layout, { services: [{ code: 'ED_FOOD', name: 'Ed Food' }], regions: [], outlets: [], products: [] });
    expect(result).toMatchObject({ ...Object.fromEntries(Object.entries(expected).filter(([key]) => key !== 'order_count')), customer_whatsapp: '+62800000000', notes: null, payment_method: null });
  });
  it.each(['Alamat pengantaran (lengkap)', 'Alamat tujuan', 'Alamat antar'])('preserves legacy explicit destination label %s', label => {
    expect(localOrderDraft(`•${label}: Jalan Uji`)).toEqual({ destination_address: 'Jalan Uji' });
  });
  it.each(['Alamat jemput', 'Alamat ambil', 'Alamat pembelian', 'Alamat tempat pembelian'])('preserves legacy explicit pickup label %s', label => {
    // "Jemput" alone already means Ed Bike; the other labels leave the service open.
    expect(localOrderDraft(`•${label}: Jalan Uji`)).toEqual({ pickup_address: 'Jalan Uji', ...(label === 'Alamat jemput' ? { service_code: 'ED_BIKE' } : {}) });
  });
  it('reads multiline special notes and quantities, not numbering as quantity', () => {
    expect(localOrderDraft('Detail pesanan:\n1. Nasi = 2\n2. Teh = 3\nKet. Khusus (optional):\nJangan pedas\nTanpa es\n_____')).toEqual({ service_code: 'ED_FOOD', item_description: 'Nasi = 2\nTeh = 3', order_count: '5', notes: 'Jangan pedas\nTanpa es' });
    expect(localOrderDraft('Detail pesanan:\n1. Nasi')).toEqual({ service_code: 'ED_FOOD', item_description: 'Nasi' });
  });
  it('reads price, payment and the street after the place name, and nothing from a bare heading', () => {
    expect(localOrderDraft('ED FOOD CEPAT\nHarga: 20000\nBayar: transfer\nAlamat dan Nama tempat pembelian: Bu Siti Jl Melati')).toEqual({ service_code: 'ED_FOOD', purchase_amount: '20000', payment_method: 'BANK_TRANSFER', pickup_outlet_name: 'Bu Siti', pickup_address: 'Jl Melati' });
    expect(localOrderDraft('ED FOOD REGULER')).toEqual({ service_code: 'ED_FOOD' });
  });
  it('separates a menu written in the place field rather than calling a quantity an address', () => {
    expect(localOrderDraft('Alamat dan Nama tempat pembelian : restu bundo - rendang daging(4)')).toEqual({ service_code: 'ED_FOOD', pickup_outlet_name: 'restu bundo', item_description: 'rendang daging(4)', order_count: '4' });
  });
  it('flags conflicting labels and leaves uncertain quantities out', () => {
    const { fields, reading } = readOrderChat('Nama outlet: Siti\nAlamat dan Nama tempat pembelian: Budi (Depan Pasar)');
    expect(fields.pickup_outlet_name).toBe('Siti');
    expect(reading.checks).toContainEqual({ field: 'outlet', reason: 'Di chat juga tertulis "Budi (Depan Pasar)".' });
    expect(localOrderDraft('Detail pesanan:\nNasi = 2\nTeh')).toEqual({ service_code: 'ED_FOOD', item_description: 'Nasi = 2\nTeh' });
  });
});
