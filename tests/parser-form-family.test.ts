import { describe, expect, it } from 'vitest';
import { detectOrderService, marketplaceServiceFromOutlets } from '../src/web/ui/order-service-schema.js';
import { localOrderDraft } from '../src/web/ui/order-draft-parser.js';

const marketplace = (place: string, item: string, notes = '') => `•Nama Pelanggan : Budi\n•No. WA : 081234567890\n•Alamat Pengantaran (Lengkap) : Jl Mawar 3\n\n•Alamat dan Nama tempat pembelian : ${place}\n•Detail pesanan (Nama Pesanan+Jumlah) : ${item}\n\nKet. Khusus (optional): ${notes}`;

describe('layanan dibaca dari kolom form tanpa judul (Cak Ed, 24 Nov 2026)', () => {
  it('Ed Send dikenali dari kolom pengirim/penerima', () => {
    const text = 'Nama Pengirim : A\nAlamat ambil : Jl A\nNo. WA : 0812345678\n\nNama Penerima : B\nAlamat antar : Jl B\nNo. WA : 0813456789\n\nBarang yg dikirim : Seblak\nPembayaran Ongkir : Pengirim';
    expect(detectOrderService(text)).toMatchObject({ code: 'ED_SEND', family: 'SEND' });
  });
  it('catatan bebas tidak memindahkan form Food ke Ed Send', () => {
    const result = detectOrderService(marketplace('Warung Pak Slamet', 'Nasi goreng 2', 'antar ke rumah, ambil kembalian'));
    expect(result.code).toBe('ED_FOOD');
  });
  it('nama pesanan di luar kosakata tidak ditebak: driver memilih Food atau Shop', () => {
    for (const [place, item] of [['Bu Yati', 'Zuppa 1'], ['Maju Jaya', 'Paket hemat 2'], ['Jaya Abadi', 'Yang biasa 2']] as const) {
      expect(detectOrderService(marketplace(place, item))).toEqual({ code: null, conflict: false, family: 'MARKETPLACE' });
    }
  });
  it('kosakata makanan dan barang sehari-hari sudah dikenal (Cak Ed, 22 Des 2026)', () => {
    expect(detectOrderService(marketplace('Seblak Bu Yati', 'Seblak ceker 1')).code).toBe('ED_FOOD');
    expect(detectOrderService(marketplace('Apotek K24', 'Paracetamol 2')).code).toBe('ED_SHOP');
    expect(detectOrderService(marketplace('Toko Bangunan Jaya', 'Semen 2 sak')).code).toBe('ED_SHOP');
  });
  it('nama pesanan tetap dipakai bila jelas', () => {
    expect(detectOrderService(marketplace('Indomaret Jl Raya', 'Sabun 2')).code).toBe('ED_SHOP');
    expect(detectOrderService(marketplace('Warung Pak Slamet', 'Es teh 2')).code).toBe('ED_FOOD');
  });
  it('outlet master dengan jenis layanan menentukan Food atau Shop', () => {
    const text = marketplace('Seblak Bu Yati, Jl Raya', 'Seblak ceker 1');
    expect(marketplaceServiceFromOutlets(text, [{ name: 'Seblak Bu Yati', service_family: 'FOOD' }])).toBe('ED_FOOD');
    expect(marketplaceServiceFromOutlets(text, [{ name: 'Seblak Bu Yati', service_family: null }])).toBeNull();
    expect(marketplaceServiceFromOutlets(text, [{ name: 'Seblak Bu Yati', service_family: 'FOOD' }, { name: 'Bu Yati', service_family: 'SHOP' }])).toBeNull();
    expect(marketplaceServiceFromOutlets(text, [])).toBeNull();
  });
  it('Bike dan Car tanpa judul: tanya driver kecuali ada kata mobil/ojek', () => {
    const ride = 'Nama Penumpang : A\nAlamat jemput : Jl A\nNo. WA : 0812345678\nJam jemput : 10.00\nAlamat antar : Jl B';
    expect(detectOrderService(ride)).toEqual({ code: null, conflict: false, family: 'RIDE' });
    expect(detectOrderService(ride + '\nCatatan : pakai mobil').code).toBe('ED_CAR');
    expect(detectOrderService(ride + '\nCatatan : ojek saja').code).toBe('ED_BIKE');
  });
  it('kolom dari dua template berbeda = bertentangan', () => {
    expect(detectOrderService('Nama Pengirim : A\nNama Penumpang : B')).toMatchObject({ code: null, conflict: true });
  });
  it('judul eksplisit tetap menang, form tanpa kolom khas tetap seperti sebelumnya', () => {
    expect(detectOrderService('ED SHOP\n' + marketplace('Seblak', 'Seblak 1')).code).toBe('ED_SHOP');
    expect(detectOrderService('Ambil nasi di Jalan Uji 1, antar ke Jalan Contoh 2').code).toBe('ED_SEND');
  });
  it('setelah driver memilih layanan, kolom form terisi', () => {
    const draft = localOrderDraft(marketplace('Seblak Bu Yati', 'Seblak ceker 1'), 'ED_FOOD');
    expect(draft).toMatchObject({ customer_name: 'Budi', pickup_outlet_name: 'Seblak Bu Yati', item_description: 'Seblak ceker 1' });
  });
});
