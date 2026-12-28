import { describe, expect, it } from 'vitest';
import { invoicePlaces } from '../src/shared/invoice-places.js';

const to = { address: 'PT Shoetown Mustika Indonesia' };
const two = { address: 'Sidoharjo, Lamongan', outlet_name: 'Momoyo', additional: [{ outlet_name: 'Chiken Crunchy', address: 'Jl. Kedua 2' }] };
const rows = (data: Parameters<typeof invoicePlaces>[0]) => invoicePlaces(data).map((place) => [place.label, place.name, place.address]);

describe('Tempat di invoice per layanan (Cak Ed, 28 Des 2026)', () => {
  it('names every Food outlet and Shop store', () => {
    expect(rows({ service_code: 'ED_FOOD', pickup: two, destination: to })).toEqual([['Outlet 1', 'Momoyo', 'Sidoharjo, Lamongan'], ['Outlet 2', 'Chiken Crunchy', 'Jl. Kedua 2'], ['Antar Ke', null, to.address]]);
    expect(rows({ service_code: 'ED_SHOP', pickup: { address: 'Jl. Toko 1', merchant_name: 'Toko Berkah' }, destination: to })).toEqual([['Toko', 'Toko Berkah', 'Jl. Toko 1'], ['Antar Ke', null, to.address]]);
  });
  it('labels a place of another service by its own service', () => {
    expect(rows({ service_code: 'ED_FOOD', pickup: { address: 'A', outlet_name: 'Warung', additional: [{ service_code: 'ED_SHOP', outlet_name: 'Victory', address: 'B' }] }, destination: to }).map((row) => row[0])).toEqual(['Outlet 1', 'Toko 2', 'Antar Ke']);
  });
  it('shows Pengirim and every Penerima on Ed Send', () => {
    expect(rows({ service_code: 'ED_SEND', pickup: { address: 'A' }, destination: { address: 'B', additional: [{ address: 'C', recipient_name: 'Dian' }] } })).toEqual([['Pengirim', null, 'A'], ['Penerima 1', null, 'B'], ['Penerima 2', 'Dian', 'C']]);
  });
  it('uses the words of rides, Random and Tarik/Setor', () => {
    for (const service_code of ['ED_BIKE', 'ED_CAR']) expect(rows({ service_code, pickup: { address: 'A' }, destination: { address: 'B' } })).toEqual([['Titik Jemput', null, 'A'], ['Tujuan', null, 'B']]);
    expect(rows({ service_code: 'ED_RANDOM', pickup: { address: 'A' }, destination: { address: 'B' } })).toEqual([['Lokasi Bantuan', null, 'B']]);
    expect(rows({ service_code: 'ED_CASH', pickup: { address: 'A' }, destination: { address: 'B' } })).toEqual([['Alamat Pelanggan', null, 'B']]);
  });
  it('does not repeat a name that is the whole address, and skips an empty place', () => {
    expect(rows({ service_code: 'ED_FOOD', pickup: { address: 'Warung Bu Siti', outlet_name: 'Warung Bu Siti' }, destination: { address: '' } })).toEqual([['Outlet', null, 'Warung Bu Siti']]);
  });
});
