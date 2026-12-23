import { describe, expect, it } from 'vitest';
import { localOrderDraft, readOrderChat } from '../src/web/ui/order-draft-parser.js';
const example = 'Belikan wedang ronde 2 porsi di Ronder Uji 234 . Antar ke alamat jalan uji no 23 ,, rumah warna biru. Atas nama pelanggan uji 0800000000';
describe('explicit unlabeled Indonesian order clauses', () => {
  it('extracts explicit purchase, quantity/unit, destination landmark and named phone without guesses', () => {
    expect(localOrderDraft(example)).toEqual({ service_code: 'ED_FOOD', pickup_outlet_name: 'Ronder Uji 234', item_description: 'wedang ronde 2 porsi', order_count: '2', order_unit: 'Porsi', destination_address: 'jalan uji no 23, rumah warna biru', customer_name: 'pelanggan uji', customer_whatsapp: '0800000000' });
  });
  it('handles case, whitespace, line breaks, polite prefix and punctuation variations', () => {
    expect(localOrderDraft('Tolong BELIKAN nasi goreng 3 PORSI di Warung Uji.\nAntarkan ke alamat Jalan Uji no. 15, pagar hijau.\nAtas nama Rina Uji +628000000000')).toEqual({ service_code: 'ED_FOOD', pickup_outlet_name: 'Warung Uji', item_description: 'nasi goreng 3 PORSI', order_count: '3', order_unit: 'Porsi', destination_address: 'Jalan Uji no. 15, pagar hijau', customer_name: 'Rina Uji', customer_whatsapp: '08000000000' });
  });
  it('recognizes another explicit item/unit and keeps address comma segments', () => {
    expect(localOrderDraft('Beli kue 4 box di Toko Uji; antar ke Jalan Uji 8, RT 02, rumah biru; atas nama Pemesan Uji')).toEqual({ service_code: 'ED_FOOD', pickup_outlet_name: 'Toko Uji', item_description: 'kue 4 box', order_count: '4', order_unit: 'Box', destination_address: 'Jalan Uji 8, RT 02, rumah biru', customer_name: 'Pemesan Uji' });
  });
  it('does not infer unknown quantity/unit, prices, payment, street or phone', () => {
    expect(localOrderDraft('Belikan kopi di Kedai Uji. Antar ke Jalan Uji 5. Atas nama Pemesan Uji')).toEqual({ service_code: 'ED_FOOD', pickup_outlet_name: 'Kedai Uji', item_description: 'kopi', destination_address: 'Jalan Uji 5', customer_name: 'Pemesan Uji' });
    expect(localOrderDraft('Belikan kopi beberapa gelas di Kedai Uji')).toEqual({ service_code: 'ED_FOOD', pickup_outlet_name: 'Kedai Uji', item_description: 'kopi beberapa gelas' });
  });
  // Cak Ed, 22 Des 2026: chat dengan beberapa barang dulu dibiarkan kosong; sekarang tiap barang dibaca, dan yang meragukan diminta dicek.
  it('reads several items from one sentence and flags alternatives for review', () => {
    expect(localOrderDraft('Belikan nasi 2 porsi dan teh 3 pcs di Warung Uji')).toEqual({ service_code: 'ED_FOOD', pickup_outlet_name: 'Warung Uji', item_description: 'nasi 2 porsi\nteh 3 pcs', order_count: '5' });
    expect(readOrderChat('Belikan nasi 2 porsi di Warung Uji atau Warung Lain').reading.checks).toContainEqual({ field: 'outlet', reason: expect.stringContaining('dua pilihan') });
    expect(readOrderChat('Antar ke Jalan Uji 1 atau Jalan Lain 2').reading.checks).toContainEqual({ field: 'destination', reason: expect.stringContaining('dua pilihan') });
    expect(localOrderDraft('Belikan nasi 0 porsi di Warung Uji').order_count).toBeUndefined();
    // Nomor kedua tidak hilang: ditulis di catatan.
    expect(localOrderDraft('Atas nama Pemesan Uji 0800000000 atau 0811111111')).toMatchObject({ customer_whatsapp: '0800000000', notes: 'Nomor lain: 0811111111' });
  });
  it('keeps the first of two conflicting clauses and names the other one for review', () => {
    const { fields, reading } = readOrderChat('Antar ke Jalan Uji 1. Antar ke Jalan Uji 2. Atas nama Pemesan Uji. Atas nama Pemesan Lain');
    expect(fields).toMatchObject({ destination_address: 'Jalan Uji 1', customer_name: 'Pemesan Uji' });
    expect(reading.checks).toEqual([{ field: 'destination', reason: 'Di chat juga tertulis "Jalan Uji 2".' }, { field: 'customer_name', reason: 'Di chat juga tertulis "Pemesan Lain".' }]);
  });
});
