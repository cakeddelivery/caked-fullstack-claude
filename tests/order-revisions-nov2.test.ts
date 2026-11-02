import { describe, expect, it } from 'vitest';
import { localOrderDraft } from '../src/web/ui/order-draft-parser.js';
import { matchRegionSuggestion } from '../src/web/ui/region-suggestion.js';
import { canAddPlace } from '../src/web/views/order-meta.js';

describe('Order revisions (Owner, 2 Nov 2026)', () => {
  it('keeps every line of Detail Pesanan, including item lines with a colon', () => {
    const chat = `ED FOOD REGULER
•Nama Pelanggan : Bu Sari
•No. WA : 081234567890
•Alamat Pengantaran (Lengkap) : Jl. Melati 2

•Alamat dan Nama tempat pembelian : Warung Pak Kumis
•Detail pesanan (Nama Pesanan+Jumlah) :
Nasi goreng 2
Es teh : 3
Kerupuk 1
Ket. Khusus (optional): pedas`;
    const draft = localOrderDraft(chat, 'ED_FOOD');
    expect(draft['item_description']).toBe('Nasi goreng 2\nEs teh : 3\nKerupuk 1');
    expect(draft['notes']).toBe('pedas');
  });

  it('shows Tambah tempat until Tiba di Customer, for Food, Shop and Send only', () => {
    for (const status of ['ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER']) {
      expect(canAddPlace({ status, service_code: 'ED_FOOD', service_family: 'MARKETPLACE' })).toBe(true);
      expect(canAddPlace({ status, service_code: 'ED_SEND', service_family: 'DELIVERY' })).toBe(true);
    }
    for (const status of ['ARRIVED_CUSTOMER', 'COMPLETED', 'CANCELLED', 'FAILED']) expect(canAddPlace({ status, service_code: 'ED_SHOP', service_family: 'MARKETPLACE' })).toBe(false);
    expect(canAddPlace({ status: 'ASSIGNED', service_code: 'ED_BIKE', service_family: 'RIDE' })).toBe(false);
  });

  it('matches whole region names only, with the faster matcher', () => {
    expect(matchRegionSuggestion('Jl. Melati, Kota Barat', ['Kota Barat', 'Kota']).candidates).toEqual(['Kota Barat', 'Kota']);
    expect(matchRegionSuggestion('Jl. Kotabaru 1', ['Kota']).candidates).toEqual([]);
    expect(matchRegionSuggestion('Dusun (Kota) Baru', ['Kota']).candidates).toEqual(['Kota']);
  });
});
