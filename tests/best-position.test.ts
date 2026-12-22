import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bestPosition, stepPosition } from '../src/web/ui/best-position.js';

type Coords = { latitude: number; longitude: number; accuracy: number };
/** GPS tiruan: posisi dan gangguan dikirim dari tes, seperti HP yang makin lama makin tepat. */
function phone() {
  let hear: ((value: { coords: Coords }) => void) | null = null;
  let fail: ((error: { code: number }) => void) | null = null;
  const asked: PositionOptions[] = [];
  const stopped: number[] = [];
  const geolocation = {
    watchPosition(ok: typeof hear, error: typeof fail, options: PositionOptions) { hear = ok; fail = error; asked.push(options); return 7; },
    clearWatch(id: number) { stopped.push(id); },
  } as unknown as Geolocation;
  return { geolocation, asked, stopped, fix: (accuracy: number, latitude = -7.119) => hear!({ coords: { latitude, longitude: 112.415, accuracy } }), error: (code: number) => fail!({ code }) };
}
const settled = async (work: Promise<unknown>): Promise<string> => {
  let state = 'menunggu';
  work.then(() => { state = 'terbaca'; }, () => { state = 'gagal'; });
  await vi.advanceTimersByTimeAsync(0);
  return state;
};

describe('Membaca posisi driver', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('langsung memakai posisi yang sudah tepat, tanpa menunggu', async () => {
    const hp = phone();
    const reading = bestPosition(6_000, hp.geolocation);
    hp.fix(14.4);
    expect(await reading).toEqual({ latitude: -7.119, longitude: 112.415, accuracy_m: 14 });
    expect(hp.stopped).toEqual([7]);
    expect(hp.asked[0]).toMatchObject({ enableHighAccuracy: true });
    expect(hp.asked[0]!.maximumAge).toBeLessThanOrEqual(10_000);
  });

  it('posisi pertama yang masih kasar tidak dipakai bila yang lebih tepat menyusul', async () => {
    const hp = phone();
    const reading = bestPosition(6_000, hp.geolocation);
    hp.fix(1800, -7.2);
    expect(await settled(reading)).toBe('menunggu');
    await vi.advanceTimersByTimeAsync(3_000);
    hp.fix(22);
    expect(await reading).toMatchObject({ latitude: -7.119, accuracy_m: 22 });
  });

  it('sampai batas waktu, yang dipakai adalah posisi paling tepat, bukan yang terakhir', async () => {
    const hp = phone();
    const reading = bestPosition(6_000, hp.geolocation);
    hp.fix(900, -7.3);
    hp.fix(80, -7.1);
    hp.fix(300, -7.2);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await reading).toMatchObject({ latitude: -7.1, accuracy_m: 80 });
    expect(hp.stopped).toEqual([7]);
  });

  it('gangguan sesaat tidak menghentikan pembacaan', async () => {
    const hp = phone();
    const reading = bestPosition(6_000, hp.geolocation);
    hp.error(2);
    hp.error(3);
    hp.fix(18);
    expect(await reading).toMatchObject({ accuracy_m: 18 });
  });

  it('izin lokasi yang ditolak langsung diberitahukan, tidak menunggu batas waktu', async () => {
    const hp = phone();
    const reading = bestPosition(12_000, hp.geolocation);
    hp.error(1);
    await expect(reading).rejects.toThrow('Izin Lokasi Ditolak');
    expect(hp.stopped).toEqual([7]);
  });

  it('HP tanpa posisi sampai batas waktu dan HP tanpa GPS diberi keterangan', async () => {
    const reading = bestPosition(12_000, phone().geolocation);
    const outcome = expect(reading).rejects.toThrow('Lokasi Belum Terbaca');
    await vi.advanceTimersByTimeAsync(12_000);
    await outcome;
    await expect(bestPosition(12_000, undefined)).rejects.toThrow('Perangkat Ini Tidak Mendukung GPS');
  });

  it('peramban yang menjawab seketika tetap berhenti membaca GPS', async () => {
    const stopped: number[] = [];
    const geolocation = { watchPosition(ok: (value: { coords: Coords }) => void) { ok({ coords: { latitude: -7.1, longitude: 112.4, accuracy: 9 } }); return 3; }, clearWatch: (id: number) => { stopped.push(id); } } as unknown as Geolocation;
    expect(await bestPosition(6_000, geolocation)).toMatchObject({ accuracy_m: 9 });
    expect(stopped).toEqual([3]);
  });
});

describe('Posisi untuk langkah progress', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('langkah di tempat menunggu GPS lebih lama daripada langkah di jalan, karena region ikut divalidasi', async () => {
    for (const step of ['ARRIVED_PICKUP', 'PICKED_UP', 'ARRIVED_CUSTOMER', 'COMPLETED']) {
      const reading = stepPosition(step, phone().geolocation);
      await vi.advanceTimersByTimeAsync(5_900);
      expect(await settled(reading)).toBe('menunggu');
      await vi.advanceTimersByTimeAsync(100);
      expect(await reading).toBeNull();
    }
    const road = stepPosition('GOING_TO_CUSTOMER', phone().geolocation);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(await road).toBeNull();
  });

  it('progress tetap jalan tanpa posisi bila GPS ditolak atau tidak ada', async () => {
    const hp = phone();
    const reading = stepPosition('ARRIVED_PICKUP', hp.geolocation);
    hp.error(1);
    expect(await reading).toBeNull();
    expect(await stepPosition('COMPLETED', undefined)).toBeNull();
  });
});
