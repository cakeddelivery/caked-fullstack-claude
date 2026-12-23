// How Rating Driver is worded on the driver's popup, the Admin list and the customer's driver list: src/web/ui/rating-text.ts.
import { describe, expect, it } from 'vitest';
import { customerRating, partLine, scoreSpan, scoreText, scoreWait, type ScoreView } from '../src/web/ui/rating-text.js';

const view = (extra: Partial<ScoreView>): ScoreView => ({
  status: 'READY', score: 4.6, customer: 4.5, performance: 4.8, professional: 4.4, weights: { customer: 40, performance: 35, professional: 25 }, parts: { performance: [], professional: [] },
  period_days: 30, window: { from: '2026-11-23', to: '2026-12-22', days: 30 }, starts_on: '2026-11-30', min_orders: 50, lifetime_orders: 400, customer_view: { is_new: false, average: 4.62, count: 6 }, ...extra,
});

describe('Tulisan rating di layar', () => {
  it('angka memakai koma dan satu desimal', () => {
    expect(scoreText(4.52)).toBe('4,5');
    expect(scoreText(5)).toBe('5,0');
  });

  it('rating untuk pelanggan: angka, Belum Ada Penilaian, atau Driver Baru', () => {
    expect(customerRating({ is_new: false, average: 4.62, count: 6 })).toEqual({ rated: true, text: '4,6 (6)' });
    expect(customerRating({ is_new: false, average: null, count: 0 })).toEqual({ rated: false, text: 'Belum Ada Penilaian' });
    expect(customerRating({ is_new: true, average: 4.52, count: 1 })).toEqual({ rated: false, text: 'Driver Baru' });
  });

  it('menyebut angka dan target tiap bagian, juga saat datanya belum ada', () => {
    expect(partLine({ code: 'ON_BID', share: 40, value: 24, target: 20, score: 5 })).toEqual(['ON BID', '24 Hari (Target 20)']);
    expect(partLine({ code: 'ORDERS', share: 35, value: 61, target: 45, score: 5 })).toEqual(['Order Selesai', '61 (Target 45)']);
    expect(partLine({ code: 'REWARD', share: 25, value: 3, target: 8, score: 1.9 })).toEqual(['Hari Reward', '3 Dari 8 Hari']);
    expect(partLine({ code: 'REWARD', share: 25, value: 0, target: 0, score: null })).toEqual(['Hari Reward', 'Tidak Dihitung']);
    expect(partLine({ code: 'JACKET', share: 50, value: 14, target: 14, score: 5 })).toEqual(['Jaket', '14 Dari 14 Hari']);
    expect(partLine({ code: 'JACKET', share: 50, value: 2, target: 3, score: null })).toEqual(['Jaket', 'Dihitung Setelah 7 Foto (Baru 3)']);
    expect(partLine({ code: 'ATTENDANCE', share: 25, value: 23, target: 24, score: 4.8 })).toEqual(['Absensi Lengkap', '23 Dari 24 Hari']);
    expect(partLine({ code: 'COMPLETION', share: 25, value: 150, target: 155, score: 4.8 })).toEqual(['Order Tidak Dibatalkan', '150 Dari 155']);
    expect(partLine({ code: 'COMPLETION', share: 25, value: 0, target: 0, score: null })).toEqual(['Order Tidak Dibatalkan', 'Belum Ada']);
  });

  it('menjelaskan kenapa skor belum tampil', () => {
    expect(scoreWait(view({ status: 'READY' }))).toBeNull();
    expect(scoreWait(view({ status: 'FEW_ORDERS', score: null, lifetime_orders: 12 }))).toEqual({ long: 'Skor Muncul Setelah 50 Order Selesai. Sekarang Baru 12 Order.', short: '12 Dari 50 Order' });
    expect(scoreWait(view({ status: 'STARTING', score: null, starts_on: '2027-01-08' }))).toEqual({ long: 'Skor Mulai Tampil 8 Januari 2027, Setelah Tujuh Hari Berjalan.', short: 'Mulai 8 Jan 2027' });
    expect(scoreWait(view({ status: 'NO_ACTIVITY', score: null }))).toEqual({ long: 'Belum Ada Aktivitas Dalam 30 Hari Terakhir.', short: 'Tidak Ada Aktivitas' });
  });

  it('menyebut periode yang benar-benar dihitung', () => {
    expect(scoreSpan(view({}))).toBe('30 Hari Terakhir');
    expect(scoreSpan(view({ window: { from: '2027-01-01', to: '2027-01-09', days: 9 } }))).toBe('Sejak 1 Jan 2027');
  });
});
