import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { chunkValues, readChunkedGrid } from '../src/modules/weather/hdf5.js';
import { createRainSatellite, rainInScan, readRainScan, scanEntries } from '../src/modules/weather/rain-satellite.js';

/**
 * A real picture of the NOAA rain product (19 Des 2026, 12.40 UTC), cut down to the four blocks around East Java with the HDF5
 * library itself, so the reader is tested against a file it did not write. Juanda airport reported a thunderstorm with rain at 13.00 UTC.
 */
const FILE = readFileSync(new URL('./fixtures/satelit-hujan-20261219-1240.nc', import.meta.url));
const NAME = 'Himawari-9/AHI-L2-FLDK-RRQPE-AWIPS/2026/12/19/12/RRQPEF_v1r1_h09_s202612191240202_e202612191249396_c202612191257561.nc';
const STARTED = Date.parse('2026-12-19T12:40:20Z');
const JUANDA = [-7.3798, 112.7869] as const;
const LAMONGAN = [-7.1167, 112.4167] as const;
const scan = () => readRainScan(FILE, STARTED, Date.parse('2026-12-19T12:49:39Z'));

describe('satellite rain file', () => {
  it('reads the values the HDF5 library reads', () => {
    const grid = readChunkedGrid(FILE, 'RRQPE');
    expect(grid.shape).toEqual([5500, 5500]);
    expect([...grid.chunks.keys()].sort()).toEqual(['14,6', '15,6', '15,7', '2,3']);
    const values = chunkValues(grid, 15, 6)!;
    expect(Math.max(...values)).toBe(468);
    expect(values[(3146 - 3000) * 200 + (1304 - 1200)]).toBe(52);
  });
  it('refuses a file it does not understand instead of guessing', () => {
    expect(() => readChunkedGrid(Buffer.from('<Error>AccessDenied</Error>'.padEnd(200)), 'RRQPE')).toThrow('tidak terbaca');
    expect(() => readChunkedGrid(FILE, 'TIDAK_ADA')).toThrow('tidak ada');
  });
});

describe('rain at a place', () => {
  it('sees the storm over Juanda and says how close it is to Lamongan', () => {
    expect(rainInScan(scan(), ...JUANDA)).toEqual({ available: true, level: 'HERE', raining: true, mm_per_hour: 8, nearest_km: 0.6, observed_at: '2026-12-19T12:45:39.775Z' });
    expect(rainInScan(scan(), ...LAMONGAN)).toMatchObject({ available: true, level: 'NEAR', raining: false, mm_per_hour: 0, nearest_km: 12.4 });
  });
  it('says so when the place is not covered, instead of "no rain"', () => {
    expect(rainInScan(scan(), -8.7482, 115.167)).toEqual({ available: false, reason: 'NO_DATA' });
    expect(rainInScan(scan(), 51.5, -0.1)).toEqual({ available: false, reason: 'OUT_OF_AREA' });
  });
});

const listing = (...names: string[]) => '<ListBucketResult>' + names.map((name) => '<Contents><Key>' + name + '</Key></Contents>').join('') + '</ListBucketResult>';
/** A satellite server with one picture; `calls` counts what was asked. */
function server(options: { down?: boolean } = {}) {
  const calls = { list: 0, file: 0 };
  const state = { down: options.down ?? false, now: Date.parse('2026-12-19T13:00:00Z') };
  const fetcher = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.searchParams.has('prefix')) {
      calls.list += 1;
      if (state.down) throw new TypeError('fetch failed');
      return new Response(NAME.startsWith(url.searchParams.get('prefix')!) ? listing(NAME, NAME.replace('.nc', '.txt')) : listing());
    }
    calls.file += 1;
    return new Response(new Uint8Array(FILE));
  }) as typeof fetch;
  return { calls, state, satellite: createRainSatellite({ fetcher, now: () => state.now }) };
}

describe('satellite reader', () => {
  it('lists pictures by their start time', () => {
    expect(scanEntries(listing(NAME, 'lain/berkas.nc'))).toEqual([{ key: NAME, startedAt: STARTED, endedAt: Date.parse('2026-12-19T12:49:39Z') }]);
  });
  it('downloads a picture once for every reading that uses it', async () => {
    const { calls, satellite } = server();
    const [here, near] = await Promise.all([satellite.read(...JUANDA), satellite.read(...LAMONGAN)]);
    expect(here).toMatchObject({ available: true, raining: true });
    expect(near).toMatchObject({ available: true, raining: false, nearest_km: 12.4 });
    await satellite.read(...JUANDA);
    expect(calls).toEqual({ list: 2, file: 1 });
    expect(await satellite.check()).toEqual({ newest_at: '2026-12-19T12:40:20.000Z', error: null });
  });
  it('does not call an hour-old picture the rain of now', async () => {
    const { state, satellite } = server();
    await satellite.read(...JUANDA);
    state.now += 45 * 60_000;
    expect(await satellite.read(...JUANDA)).toEqual({ available: false, reason: 'NO_DATA' });
    expect((await satellite.check()).error).toContain('satu jam');
  });
  it('waits a minute before it asks a server again that does not answer', async () => {
    const { calls, state, satellite } = server({ down: true });
    expect(await satellite.read(...JUANDA)).toEqual({ available: false, reason: 'NO_DATA' });
    const asked = calls.list;
    await satellite.read(...LAMONGAN);
    expect(calls.list).toBe(asked);
    expect((await satellite.check()).error).toBe('fetch failed');
    state.down = false; state.now += 61_000;
    expect(await satellite.read(...JUANDA)).toMatchObject({ available: true, raining: true });
  });
  it('looks up a moment in the past, and says so when there is no picture near it', async () => {
    const { calls, state, satellite } = server();
    state.now = Date.parse('2026-12-20T03:00:00Z');
    expect(await satellite.readAt(...JUANDA, new Date('2026-12-19T12:47:00Z'))).toMatchObject({ available: true, raining: true, mm_per_hour: 8 });
    expect(await satellite.readAt(...JUANDA, new Date('2026-12-19T12:41:00Z'))).toMatchObject({ available: true, raining: true });
    expect(calls).toEqual({ list: 1, file: 1 });
    expect(await satellite.readAt(...JUANDA, new Date('2026-12-19T13:20:00Z'))).toEqual({ available: false, reason: 'NO_DATA' });
  });
});
