import { describe, expect, it } from 'vitest';
import { commissionFor, distanceMeters, driverTotal, hasFixedStops, invoiceCode, isOutOfHours, patientTotal, reviewFlags, stopLabels, waitingCapped, waitingCharge } from '../src/modules/partners/rules.js';

describe('Aturan order mitra RS', () => {
  it('jam operasional 07.00-22.00 WIB, di luar itu kena charge luar operasional', () => {
    expect(isOutOfHours(new Date('2026-10-16T17:27:00Z'))).toBe(true); // 00.27 WIB
    expect(isOutOfHours(new Date('2026-10-16T23:20:00Z'))).toBe(true); // 06.20 WIB
    expect(isOutOfHours(new Date('2026-10-17T00:00:00Z'))).toBe(false); // 07.00 WIB
    expect(isOutOfHours(new Date('2026-10-17T14:59:00Z'))).toBe(false); // 21.59 WIB
    expect(isOutOfHours(new Date('2026-10-17T15:00:00Z'))).toBe(true); // 22.00 WIB
  });

  it('charge tunggu Rp5.000 per 30 menit, maksimal Rp20.000', () => {
    expect([0, 25, 29, 30, 34, 59, 60, 91, 120, 311].map((minutes) => waitingCharge(minutes))).toEqual([0, 0, 0, 5000, 5000, 5000, 10000, 15000, 20000, 20000]);
    // NO LAMKOT: tanpa batas, mengikuti durasi tunggu; LAMKOT dan TIPE kosong tetap dibatasi.
    expect([120, 311, 400].map((minutes) => waitingCharge(minutes, false))).toEqual([20000, 50000, 65000]);
    expect([waitingCapped('LAMKOT'), waitingCapped(null), waitingCapped('NO_LAMKOT')]).toEqual([true, true, false]);
  });

  it('komisi 10% dari ongkir driver + luar operasional + tunggu, tanpa parkir (contoh lembar RSIM dan RSINU)', () => {
    const rsim = { patientFee: 45_000, driverFee: 40_000, outOfHoursCharge: 8_000, waitingCharge: 10_000, parkingAmount: 0 };
    expect(driverTotal(rsim)).toBe(58_000);
    expect(patientTotal(rsim)).toBe(63_000);
    expect(commissionFor(rsim, 10, 1, 0)).toBe(5_800);
    const rsinu = { patientFee: 14_000, driverFee: 12_000, outOfHoursCharge: 0, waitingCharge: 20_000, parkingAmount: 2_000 };
    expect(driverTotal(rsinu)).toBe(34_000);
    expect(commissionFor(rsinu, 10, 1, 0)).toBe(3_200);
  });

  it('Prodia Surabaya: dua order pertama sebulan bebas komisi, ketiga dan seterusnya 10%', () => {
    const surabaya = { patientFee: 100_000, driverFee: 100_000, outOfHoursCharge: 0, waitingCharge: 0, parkingAmount: 0 };
    expect([1, 2, 3, 4].map((ordinal) => commissionFor(surabaya, 10, ordinal, 2))).toEqual([0, 0, 10_000, 10_000]);
  });

  it('daftar tempat dan nomor invoice mengikuti format lama', () => {
    expect(stopLabels('RSIM - LAMKOT 1 - LAMKOT 2 - RSIM', null)).toEqual(['RSIM', 'LAMKOT 1', 'LAMKOT 2', 'RSIM']);
    expect(stopLabels('PMI LAMONGAN', null)).toEqual(['Ambil', 'Tiba di PMI LAMONGAN']);
    // RSINU dan RSIM: empat langkah tetap, nama tujuan hanya label.
    expect(stopLabels('PMI LAMONGAN', null, true)).toEqual(['Ambil Sampel Di Mitra', 'Tiba di PMI LAMONGAN', 'OTW Mitra', 'Selesaikan Pesanan']);
    expect(stopLabels('RSIM - LAMKOT 1 - RSIM', ['A', 'B'], true)).toEqual(['Ambil Sampel Di Mitra', 'Tiba di RSIM - LAMKOT 1 - RSIM', 'OTW Mitra', 'Selesaikan Pesanan']);
    expect(hasFixedStops('PER_TUJUAN', 'ARRIVAL')).toBe(true);
    expect(hasFixedStops('KUNJUNGAN', 'ADA_KOSONG')).toBe(false);
    expect(stopLabels('Kunjungan', ['ARSY', 'SUYUDI'])).toEqual(['ARSY', 'SUYUDI']);
    expect(invoiceCode('RSINU', new Date('2025-09-01T02:14:00Z'), 1, 'Regar', 'PMI LAMONGAN')).toBe('RSINU0109250001-Regar-PMI LAMONGAN');
  });

  it('menandai order yang dilaporkan terlalu cepat atau semua dari satu titik', () => {
    const start = new Date('2026-11-15T03:00:00Z');
    const at = (minutes: number, latitude: number, longitude: number) => ({ reportedAt: new Date(start.getTime() + minutes * 60_000), latitude, longitude });
    expect(reviewFlags(start, [at(10, -7.1, 112.4), at(40, -7.2, 112.5)])).toEqual([]);
    expect(reviewFlags(start, [at(2, -7.1, 112.4), at(40, -7.2, 112.5)]).map((flag) => flag.code)).toEqual(['RUSHED']);
    expect(reviewFlags(start, [at(10, -7.1, 112.4), at(40, -7.10001, 112.40001)]).map((flag) => flag.code)).toEqual(['SAME_SPOT']);
    expect(reviewFlags(start, [{ reportedAt: null, latitude: null, longitude: null }])).toEqual([]);
    expect(Math.round(distanceMeters({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 0.001 }))).toBe(111);
  });
});
