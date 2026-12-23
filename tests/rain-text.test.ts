import { describe, expect, it } from 'vitest';
import { photoAdvice, rainAdvice, rainPlace, rainSummary, type RainCheck, type RainFinding } from '../src/web/ui/rain-text.js';

const found = (over: Partial<RainFinding> = {}): RainFinding => ({ available: true, level: 'HERE', raining: true, mm_per_hour: 3.2, nearest_km: 1.4, observed_at: '2026-12-22T07:20:00.000Z', basis: 'PHONE', region_name: null, ...over });
const check = (over: Partial<RainCheck> = {}): RainCheck => ({ ...found(), reason: null, step: null, step_at: null, applied: false, ...over });
const near = { level: 'NEAR', raining: false, mm_per_hour: 0, nearest_km: 8.3 } as const;
const dry = { level: 'NONE', raining: false, mm_per_hour: 0, nearest_km: null } as const;
const none = { available: false, level: null, raining: false, mm_per_hour: null, nearest_km: null, observed_at: null } as const;

describe('tulisan charge hujan di aplikasi', () => {
  it('meringkas data satelit, termasuk catatan lama yang belum menyimpan jarak', () => {
    expect(rainSummary(found())).toBe('Hujan Di Lokasi, 3,2 mm/Jam (Citra 14.20 WIB)');
    expect(rainSummary(found(near))).toBe('Hujan 8,3 km Dari Lokasi (Citra 14.20 WIB)');
    expect(rainSummary(found(dry))).toBe('Tidak Ada Hujan Di Sekitar Lokasi (Citra 14.20 WIB)');
    expect(rainSummary(found({ ...dry, nearest_km: 22 }))).toBe('Hujan Terdekat 22 km Dari Lokasi (Citra 14.20 WIB)');
    expect(rainSummary(found(none))).toBe('Data Satelit Tidak Tersedia');
    expect(rainSummary({ available: true, raining: true, mm_per_hour: 2 } as unknown as RainFinding)).toBe('Hujan, 2 mm/Jam');
    expect(rainSummary({ available: true, raining: false, mm_per_hour: 0 } as unknown as RainFinding)).toBe('Tidak Hujan');
    expect(rainPlace(found({ basis: 'PICKUP_REGION', region_name: 'Tumenggungan' }))).toBe('Region Pickup Tumenggungan');
  });

  it('hujan di lokasi: satu ketukan setelah pesanan diambil, info sebelum itu', () => {
    const open = rainAdvice(check(), { canChange: true });
    expect(open).toMatchObject({ action: 'APPLY', title: 'Hujan Terdeteksi Di Lokasi Anda' });
    expect(open.text).toContain('3,2 mm/Jam');
    const early = rainAdvice(check(), { canChange: false });
    expect(early.action).toBeNull();
    expect(early.text).toContain('Setelah Pesanan Diambil');
  });
  it('hujan di langkah sebelumnya menyebut langkah dan jamnya', () => {
    const advice = rainAdvice(check({ step: 'ARRIVED_PICKUP', step_at: '2026-12-22T07:05:00.000Z' }), { canChange: true, stepName: () => 'Tiba Di Alamat Pickup' });
    expect(advice.title).toBe('Hujan Terdeteksi Di Perjalanan Ini');
    expect(advice.text).toContain('Tiba Di Alamat Pickup (14.05 WIB)');
  });
  it('hujan di sekitar, tidak ada hujan, dan data mati selalu menunjuk jalan lewat foto', () => {
    expect(rainAdvice(check(near), { canChange: true })).toMatchObject({ action: 'PHOTO', title: 'Hujan Terpantau 8,3 km Dari Lokasi Anda' });
    for (const over of [near, dry, { ...none, reason: 'NO_DATA' as const }, { ...none, reason: 'NO_GPS' as const, basis: null }]) {
      expect(rainAdvice(check(over), { canChange: true }).text).toContain('Ambil Foto');
    }
    expect(rainAdvice(check(dry), { canChange: true }).action).toBeNull();
    // The newest picture is about 20 minutes old, so a shower that just began is not on it yet.
    expect(rainAdvice(check(dry), { canChange: true }).text).toContain('20 Menit');
  });

  it('hasil cek foto dinilai menurut arah perubahannya', () => {
    expect(photoAdvice({ checked: true, verdict: 'HUJAN', reason: 'Jalan basah.' }, true)).toMatchObject({ tone: 'success' });
    expect(photoAdvice({ checked: true, verdict: 'TIDAK_HUJAN', reason: 'Jalan kering.' }, true)).toMatchObject({ tone: 'warning', text: expect.stringContaining('Jalan kering.') });
    expect(photoAdvice({ checked: true, verdict: 'HUJAN', reason: 'Jalan basah.' }, false)).toMatchObject({ tone: 'warning' });
    expect(photoAdvice({ checked: true, verdict: 'TIDAK_HUJAN', reason: null }, false)).toMatchObject({ tone: 'success' });
    expect(photoAdvice({ checked: true, verdict: 'TIDAK_JELAS', reason: null }, true)).toMatchObject({ tone: 'warning' });
    expect(photoAdvice({ checked: false, verdict: null, reason: null }, true)).toBeNull();
  });
});
