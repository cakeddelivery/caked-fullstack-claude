import { describe, expect, it } from 'vitest';
import { regionIndex } from '../src/shared/order-chat/regions.js';
import { orderChatSummary, readOrderChat } from '../src/web/ui/order-draft-parser.js';

const LAMKOT = ['Made, Lamongan, Lamongan', 'Balun, Turi, Lamongan', 'Sukomulyo, Lamongan, Lamongan'];
const regions = regionIndex([...LAMKOT, 'Sukorejo, Lamongan, Lamongan', 'Sukorejo, Turi, Lamongan', 'Sukorejo, Bungah, Gresik'], LAMKOT);
const read = (text: string, service: string) => readOrderChat(text, service, { regions });

describe('Isi Dari Chat di Order Baru driver', () => {
  it('mengisi region dari nama desa saja, tanpa kecamatan dan kabupaten', () => {
    const { fields } = read('beli geprek 2 di ayam gepuk pak gembus antar ke jl mawar no 3 balun a.n Sari 081200000312', 'ED_FOOD');
    expect(fields).toMatchObject({ pickup_outlet_name: 'ayam gepuk pak gembus', destination_region: 'Balun, Turi, Lamongan', customer_whatsapp: '081200000312' });
  });

  it('menawarkan pilihan region bila namanya dipakai beberapa desa, bukan menebak diam-diam', () => {
    const draft = read('beli bakso 1 di depot sari antar ke jl mawar 2 sukorejo a.n Budi 081200000313', 'ED_FOOD');
    const summary = orderChatSummary(draft, 'ED_FOOD', true);
    expect(summary.regions.map((item) => item.name)).toEqual(expect.arrayContaining(['Sukorejo, Turi, Lamongan']));
    expect(summary.regions.map((item) => item.name)).not.toContain(draft.fields.destination_region);
  });

  it('memberi nama kolom pada setiap keraguan', () => {
    const summary = orderChatSummary(read('Nama: Budi\nWA: 0812\nTempat beli: Depot Sari\nAlamat: Jl Mawar 2 Made\nPesanan: bakso 1', 'ED_FOOD'), 'ED_FOOD', true);
    expect(summary.checks).toContainEqual(expect.objectContaining({ field: 'customer_phone', label: 'WhatsApp Pelanggan' }));
  });

  it('menyebut yang tidak ada di chat dengan nama kolom layanannya', () => {
    expect(orderChatSummary(read('beli bakso 1 di depot sari', 'ED_FOOD'), 'ED_FOOD', true).missing).toEqual(['WhatsApp Pelanggan', 'Nama Pelanggan', 'Alamat Tujuan', 'Region Tujuan']);
    expect(orderChatSummary(read('minta jemput dong, a.n Budi 081200000313', 'ED_BIKE'), 'ED_BIKE', true).missing).toEqual(['Alamat Jemput', 'Alamat Tujuan', 'Region Tujuan']);
    expect(orderChatSummary(read('kirim paket ke Bu Tin jl mawar 2 made, pengirim Budi 081200000313', 'ED_SEND'), 'ED_SEND', true).missing).toEqual(['Alamat Pengambilan']);
  });

  it('tidak menyebut region sebagai kekurangan selama daftar region belum dimuat', () => {
    expect(orderChatSummary(readOrderChat('beli bakso 1 di depot sari antar ke jl mawar 2 made', 'ED_FOOD'), 'ED_FOOD', false).missing).not.toContain('Region Tujuan');
  });

  it('uang parkir di kalimat bebas masuk ke Parkir, bukan ke pesanan', () => {
    expect(read('beli geprek 2 di depot sari antar jl mawar 2 made, parkir 2000', 'ED_FOOD').fields).toMatchObject({ item_description: 'geprek 2', order_count: '2', parking_amount: '2000' });
    expect(read('beli bakso 2 di depot sari, parkirnya 2rb, antar jl mawar 2 made', 'ED_FOOD').fields).toMatchObject({ item_description: 'bakso 2', parking_amount: '2000' });
  });
});
