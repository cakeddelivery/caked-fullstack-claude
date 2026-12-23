import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGpsWatch, readGps, type GpsFault } from '../src/web/ui/gps.js';

type Reply = { latitude: number; longitude: number; accuracy: number } | { code: number };
/** GPS tiruan: tiap panggilan mengambil jawaban berikutnya dan mencatat pilihan yang diminta. */
function phone(...replies: Reply[]) {
  const asked: PositionOptions[] = [];
  const geolocation = {
    getCurrentPosition(ok: (value: { coords: { latitude: number; longitude: number; accuracy: number } }) => void, fail: (error: { code: number }) => void, options: PositionOptions) {
      asked.push(options);
      const reply = replies[Math.min(asked.length, replies.length) - 1]!;
      if ('code' in reply) fail(reply); else ok({ coords: reply });
    },
  } as unknown as Geolocation;
  return { geolocation, asked };
}
const HERE = { latitude: -7.119, longitude: 112.415, accuracy: 14.4 };

describe('Membaca GPS HP', () => {
  it('selalu meminta posisi baru, bukan posisi lama yang tersimpan', async () => {
    const { geolocation, asked } = phone(HERE);
    expect(await readGps(geolocation)).toEqual({ on: true, position: { latitude: -7.119, longitude: 112.415, accuracy_m: 14 } });
    expect(asked).toHaveLength(2);
    expect(asked.map((options) => [options.enableHighAccuracy, options.maximumAge])).toEqual([[true, 0], [false, 0]]);
  });

  it('langsung menyatakan mati bila HP menolak (lokasi HP mati atau izin diblokir)', async () => {
    const { geolocation } = phone({ code: 1 });
    expect(await readGps(geolocation)).toEqual({ on: false, fault: 'DENIED' });
  });

  it('akurasi biasa dibaca bersamaan, sehingga di dalam rumah tidak menunggu satelit', async () => {
    const indoor = phone({ code: 3 }, { ...HERE, accuracy: 60 });
    expect(await readGps(indoor.geolocation)).toMatchObject({ on: true });
    expect(indoor.asked[1]).toMatchObject({ enableHighAccuracy: false, maximumAge: 0 });
    expect(await readGps(phone({ code: 2 }, { code: 2 }).geolocation)).toEqual({ on: false, fault: 'OFF' });
    expect(await readGps(phone({ code: 3 }, { code: 3 }).geolocation)).toEqual({ on: false, fault: 'TIMEOUT' });
  });

  it('menolak posisi yang terlalu kasar dan HP tanpa GPS', async () => {
    expect(await readGps(phone({ ...HERE, accuracy: 4000 }).geolocation)).toEqual({ on: false, fault: 'INACCURATE' });
    expect(await readGps(undefined)).toEqual({ on: false, fault: 'UNSUPPORTED' });
  });
});

describe('Paling lama dua detik', () => {
  afterEach(() => vi.useRealTimers());
  /** HP yang masih mencari: posisi baru tidak pernah datang, hanya posisi yang tersimpan (bila ada). */
  const searching = (stored: Reply | null) => ({
    getCurrentPosition(ok: (value: unknown) => void, fail: (error: { code: number }) => void, options: PositionOptions) {
      if (!options.maximumAge) return;
      if (stored && !('code' in stored)) ok({ coords: stored }); else fail({ code: 3 });
    },
  }) as unknown as Geolocation;

  it('memakai posisi semenit terakhir bila posisi baru belum datang', async () => {
    vi.useFakeTimers();
    const reading = readGps(searching(HERE), true, 60_000);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await reading).toMatchObject({ on: true });
  });

  it('tanpa posisi tersimpan tetap menunggu posisi baru', async () => {
    vi.useFakeTimers();
    let settled = false;
    void readGps(searching(null), true, 60_000).then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(settled).toBe(false);
  });
});

describe('Mengawasi GPS selama ON BID', () => {
  const run = (...faults: (GpsFault | null)[]) => {
    const seen: string[] = [];
    const watch = createGpsWatch((fault) => seen.push(fault ?? 'NYALA'));
    for (const fault of faults) watch.note(fault);
    return { seen, lost: watch.lost() };
  };

  it('lokasi HP yang dimatikan langsung terkunci dan terbuka lagi begitu posisi terbaca', () => {
    expect(run('DENIED')).toEqual({ seen: ['DENIED'], lost: 'DENIED' });
    expect(run('DENIED', 'DENIED', null, null)).toEqual({ seen: ['DENIED', 'NYALA'], lost: null });
  });

  it('gangguan sekali di dalam gedung tidak mengunci, gangguan berulang mengunci', () => {
    expect(run('OFF', null, 'OFF')).toEqual({ seen: [], lost: null });
    expect(run('OFF', 'OFF')).toEqual({ seen: ['OFF'], lost: 'OFF' });
    expect(run('TIMEOUT', 'TIMEOUT', 'TIMEOUT')).toEqual({ seen: [], lost: null });
    expect(run('TIMEOUT', 'TIMEOUT', 'TIMEOUT', 'TIMEOUT')).toEqual({ seen: ['TIMEOUT'], lost: 'TIMEOUT' });
  });
});
