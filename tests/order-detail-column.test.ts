import { joinPlaceDetails } from '../src/shared/order-detail.js';
import { describe, expect, it } from 'vitest';
import { adminOrderSchema } from '../src/modules/orders/contracts.js';
import { orderDetailLabel, orderDetailText } from '../src/shared/order-detail.js';
import { manualOrderDraft, type ParsedChat } from '../src/web/ui/order-manual-draft.js';
import { readOrderChat } from '../src/web/ui/order-draft-parser.js';

/** Detail pesanan dari chat tidak hilang (Cak Ed, 1 Jan 2027). Nama, nomor, dan alamat karangan. */
const form = (detail: string, kind = 'FOOD') => `ED ${kind} REGULER
•Nama Pelanggan : sari
•No. WA : 081200000000
•Alamat Pengantaran (Lengkap) : jl melati gang 3 nomer 2
•Alamat dan Nama tempat pembelian : berlian cafe
•Detail pesanan (Nama Pesanan+Jumlah) : ${detail}
Ket. Khusus (optional):`;
const read = (text: string, code = 'ED_FOOD') => readOrderChat(text, code, { available: ['ED_FOOD', 'ED_SHOP', 'ED_SEND'], regions: null });
const items = (text: string, code?: string) => (read(text, code).fields.item_description ?? '').split('\n');

describe('pesanan bentuk paragraf', () => {
  it('keeps the whole detail when it names the outlet again ("pecel di berlian …")', () => {
    const result = read(form('pecel di berlian 1 porsi lauk e dadar jagung dan telur dadar'));
    expect(result.fields.item_description).toBe('pecel di berlian 1 porsi lauk e dadar jagung dan telur dadar');
    expect(result.fields.pickup_outlet_name).toBe('berlian cafe');
    expect(result.reading.unread).toEqual([]);
  });
  it('splits several orders in one sentence and keeps lauk with its order', () => {
    expect(items(form('saya pesan di warung melati nasi campur 2 lauk ayam dan telur, sama es teh 2 jangan manis')))
      .toEqual([expect.stringContaining('nasi campur 2 lauk ayam dan telur'), 'es teh 2 jangan manis']);
    expect(items(form('bakso 2 mangkok yang satu tanpa mie, mie ayam satu di pisah sambelnya lalu kerupuk 3')))
      .toEqual(['bakso 2 mangkok yang satu tanpa mie', 'mie ayam satu di pisah sambelnya', 'kerupuk 3']);
    expect(items(form('martabak manis coklat keju satu kotak lalu terang bulan 2 sama jus alpukat 2 gelas jangan terlalu manis')))
      .toEqual(['martabak manis coklat keju satu kotak', 'terang bulan 2', 'jus alpukat 2 gelas jangan terlalu manis']);
  });
  it('reads Shop and Send paragraphs completely', () => {
    expect(items(form('beli beras 5kg sama minyak goreng 2 liter dan gula setengah kilo sekalian telur 1kg ya mas', 'SHOP'), 'ED_SHOP'))
      .toEqual(['beras 5kg', 'minyak goreng 2 liter', 'gula setengah kilo', 'telur 1kg']);
    const send = read('ED SEND\nNama Pengirim: sari\nWA: 081200000000\nAlamat ambil: jl mawar 1\nNama Penerima: budi\nAlamat antar: jl melati 2\nBarang yang dikirim: satu kardus baju sama 2 kotak kue jangan dibalik', 'ED_SEND');
    expect(send.fields.item_description).toContain('satu kardus baju');
    expect(send.fields.item_description).toContain('2 kotak kue jangan dibalik');
  });
  it('ends the outlet name where the quantity starts in a free sentence', () => {
    const result = read('mas tolong belikan pecel di warung berlian satu porsi lauknya tempe sama tahu terus es teh 2, kirim ke jl melati no 3');
    expect(result.fields.pickup_outlet_name).toBe('warung berlian');
    expect((result.fields.item_description ?? '').split('\n')).toEqual([expect.stringMatching(/pecel.*satu porsi lauknya tempe sama tahu/), 'es teh 2']);
  });
});

describe('kolom detail per layanan', () => {
  it('names the column after the service', () => {
    expect(['ED_FOOD', 'ED_SHOP', 'ED_SEND', 'ED_BIKE', 'ED_CAR', 'ED_RANDOM', 'ED_CASH'].map((code) => orderDetailLabel(code)))
      .toEqual(['Detail Pesanan', 'Detail Belanja', 'Barang Yang Dikirim', 'Jumlah Penumpang', 'Jumlah Penumpang', 'Bantuan', 'Transaksi']);
    expect(orderDetailText('ED_BIKE', null)).toBe('1 penumpang');
    expect(orderDetailText('ED_FOOD', null)).toBe('—');
  });
  it('fills the Order Manual detail column for Food and Shop instead of hiding it in Catatan', () => {
    const parsed: ParsedChat = {
      service_code: 'ED_FOOD', customer_name: 'Sari', customer_whatsapp: '081200000000', customer_known: false, recipient_name: null, recipient_whatsapp: null,
      pickup: { outlet_id: null, outlet_name: 'Berlian Cafe', address: null, region_name: null }, destination: { address: 'Jl Melati 3', region_name: null, region_candidates: [] },
      item_description: 'pecel 1 porsi lauk dadar', payment_method: null, notes: null, delivery_fee_payer: null, passenger_count: null, scheduled_at: null, schedule_text: null, purchase_amount: null, map_link: null,
      confidence: null, warnings: [], missing_fields: [], assumptions: [], read_by: 'LOCAL', checks: [], unread: [],
    };
    const { values } = manualOrderDraft(parsed);
    expect(values.item).toBe('pecel 1 porsi lauk dadar');
    expect(values.notes).not.toContain('pecel');
  });
  it('accepts the detail column of Food and Shop orders, and Bike passengers, from Order Manual', () => {
    const base = { customer_name: 'Sari', customer_whatsapp: '081200000000', pickup: { address: 'Warung Melati' }, destination: { address: 'Jl Melati 3', region_name: 'Made, Lamongan, Lamongan' }, payment_method: 'CASH_COD' };
    for (const service_code of ['ED_FOOD', 'ED_SHOP']) expect(adminOrderSchema.safeParse({ ...base, service_code, item_description: 'pecel 1 porsi' }).success).toBe(true);
    expect(adminOrderSchema.safeParse({ ...base, service_code: 'ED_BIKE', passenger_count: 2 }).success).toBe(true);
    expect(adminOrderSchema.safeParse({ ...base, service_code: 'ED_BIKE', item_description: 'kardus' }).success).toBe(false);
  });
});

const many = `ED SHOP

•Nama Pelanggan : Admin Uji
•No. WA : 081200000000
•Alamat Pengantaran  (Lengkap) : Jl. Melati 2, Lamongan

Alamat dan Nama Tempat
* Toko depan kali Jl. Mawar
* Alfamart
* Joya Plastik


Detail pesanan (Nama Pesanan + jumlah)

Toko depan kali, Jl. Mawar
* knor rostip (1)
* gula merah (1 kg)

Alfamart
* madu tj 500 gr (1)

Joya Plastik
* Papper bowl 800 ml + tutup warna coklat (2 slop)
* Lunch box L, tebal (1 pack)


Ket. Khusus (optional) :`;

describe('order banyak tempat', () => {
  it('reads every place with its own order lines, losing nothing', () => {
    const { fields, reading } = read(many, 'ED_SHOP');
    expect(reading.places).toEqual([
      { name: 'Toko depan kali Jl. Mawar', items: ['knor rostip (1)', 'gula merah (1 kg)'] },
      { name: 'Alfamart', items: ['madu tj 500 gr (1)'] },
      { name: 'Joya Plastik', items: ['Papper bowl 800 ml + tutup warna coklat (2 slop)', 'Lunch box L, tebal (1 pack)'] },
    ]);
    expect(fields.pickup_outlet_name).toBe('Toko depan kali');
    expect(fields.pickup_address).toBe('Jl. Mawar');
    expect(fields.destination_address).toBe('Jl. Melati 2, Lamongan');
    expect(fields.customer_name).toContain('Uji');
    expect(fields.item_description).toContain('Alfamart:\n- madu tj 500 gr (1)');
    expect(reading.unread).toEqual([]);
    expect(reading.checks.map((item) => item.reason)).toEqual(['Chat menyebut 3 tempat. Periksa pesanan dan alamat tiap tempat.']);
  });
  // Yang disalin dari WhatsApp kehilangan tanda butirnya (temuan Cak Ed, 1 Jan 2027); baris barunya tetap.
  it('reads the places when the copied chat has lost its bullets', () => {
    const { fields, reading } = read(many.replace(/^\* /gm, ''), 'ED_SHOP');
    expect(reading.places).toEqual(read(many, 'ED_SHOP').reading.places);
    expect(fields.pickup_outlet_name).toBe('Toko depan kali');
    expect(fields.pickup_address).toBe('Jl. Mawar');
    expect(reading.unread).toEqual([]);
    expect(reading.checks).toHaveLength(1);
  });
  it('reads headed blocks without a list of places or bullets', () => {
    const chat = 'ED SHOP\nDetail pesanan\n\nToko Sumber Rejeki\ngula (1 kg)\nkopi (2)\n\nJoya Plastik\ncup 25ml (2)\n\nKet: -';
    expect(read(chat, 'ED_SHOP').reading.places).toEqual([{ name: 'Toko Sumber Rejeki', items: ['gula (1 kg)', 'kopi (2)'] }, { name: 'Joya Plastik', items: ['cup 25ml (2)'] }]);
  });
  it('keeps the whole name of the only listed place', () => {
    const chat = 'ED SHOP\nAlamat Pengantaran : Jl. Melati 2\nAlamat dan Nama Tempat\nToko depan kali Jl. Mawar\n\nDetail pesanan\n\nToko depan kali, Jl. Mawar\ngula (1 kg)\n\nKet. Khusus :';
    const { fields } = read(chat, 'ED_SHOP');
    expect(fields.pickup_outlet_name).toBe('Toko depan kali');
    expect(fields.pickup_address).toBe('Jl. Mawar');
    expect(fields.item_description).toBe('gula (1 kg)');
  });
  it('joins the detail of several places under their names, and leaves one place as written', () => {
    expect(joinPlaceDetails([{ name: 'Alfamart', detail: 'madu (1)\nskm (2)' }, { name: '', detail: '- dawet (5)' }])).toBe('Alfamart:\n- madu (1)\n- skm (2)\nTempat 2:\n- dawet (5)');
    expect(joinPlaceDetails([{ name: 'Alfamart', detail: ' madu (1) ' }])).toBe('madu (1)');
    expect(joinPlaceDetails([{ name: 'A', detail: '' }, { name: 'B', detail: '' }])).toBe('');
  });
  it('leaves a one-place form as it was', () => {
    expect(read(form('pecel 1 porsi')).reading.places).toBeUndefined();
  });
});
