import { beforeEach, describe, expect, it, vi } from 'vitest';

// The red bar "GPS Mati, Order Baru Dikunci" says what the server does: it may only go away once the server accepted a position.
const post = vi.fn();
vi.mock('../src/web/ui/api.js', () => ({ post }));

const PLACE = { coords: { latitude: -7.119, longitude: 112.415, accuracy: 12 } };
let gpsOn = true;
const sent = (path: string): number => post.mock.calls.filter(([to]) => to === path).length;

async function reporter() {
  vi.resetModules();
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined });
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (ok: (value: unknown) => void, no: (error: unknown) => void) => (gpsOn ? ok(PLACE) : no({ code: 1 })) } });
  const { locationReporter } = await import('../src/web/ui/location-reporter.js');
  locationReporter.sync('ON_BID');
  await vi.advanceTimersByTimeAsync(0);
  return locationReporter;
}

describe('kunci order baru setelah GPS menyala lagi', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    gpsOn = false;
    post.mockReset();
    post.mockResolvedValue({ data: { accepted: true } });
  });

  it('tetap terkunci selama server belum menerima posisi, lalu mencoba lagi dalam 5 detik', async () => {
    const gps = await reporter();
    expect(gps.gpsLost()).toBe('DENIED');
    expect(sent('driver/location/off')).toBe(1);
    gpsOn = true;
    post.mockRejectedValueOnce(new Error('sinyal putus'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent('driver/location')).toBe(1);
    expect(gps.gpsLost()).toBe('DENIED');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent('driver/location')).toBe(2);
    expect(gps.gpsLost()).toBeNull();
    gps.stop();
  });

  it('posisi yang ditolak server karena kurang tepat tidak membuka kunci', async () => {
    const gps = await reporter();
    gpsOn = true;
    post.mockResolvedValueOnce({ data: { accepted: false, reason: 'LOW_ACCURACY' } });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(gps.gpsLost()).toBe('DENIED');
    gps.stop();
  });

  it('tombol Nyalakan memberi tahu apakah kunci benar-benar terbuka', async () => {
    const gps = await reporter();
    const place = { latitude: -7.119, longitude: 112.415, accuracy_m: 12 };
    post.mockRejectedValueOnce(new Error('sinyal putus'));
    expect(await gps.accept(place)).toBe(false);
    expect(gps.gpsLost()).toBe('DENIED');
    expect(await gps.accept(place)).toBe(true);
    expect(gps.gpsLost()).toBeNull();
    gps.stop();
  });
});
