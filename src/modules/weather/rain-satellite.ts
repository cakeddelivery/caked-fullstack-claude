import { chunkValues, readChunkedGrid, type ChunkedGrid } from './hdf5.js';

/**
 * Rain seen by the Himawari-9 weather satellite (Cak Ed, 22 Des 2026: "padahal hujan tapi charge hujan tidak aktif"). NOAA turns every
 * 10-minute picture into a rain rate per pixel of about 2 km and publishes it, free to use, some 19 minutes after the picture starts.
 *
 * It replaces the Open-Meteo forecast. Both were compared with 13.886 half-hourly weather reports of Juanda airport (Surabaya), rainy
 * seasons Feb 2025 to Des 2026: the forecast found 75% of the rain but also said "rain" in 40% of the dry reports, so it was right
 * 17% of the time. The satellite, 20 minutes old and within 5 km, found 69% with 10% false alarms: right 42% of the time. No
 * automatic source is certain for one street, which is why it stays advice next to the driver's own photo.
 *
 * Source: NOAA Enterprise Rain Rate, https://registry.opendata.aws/noaa-ghe/ (NOAA asks to be named as the source).
 */
export const RAIN_SATELLITE_URL = 'https://noaa-enterprise-rainrate-pds.s3.amazonaws.com';
const PREFIX = 'Himawari-9/AHI-L2-FLDK-RRQPE-AWIPS/';
const DATASET = 'RRQPE';
/** Cak Ed, 29 Nov 2026: rain counts from 0,1 mm per hour, the smallest value the satellite reports. */
export const RAIN_THRESHOLD_MM = 0.1;
/** Rain this close counts as rain at the place: pixels are 2 km wide and a shower moves a few km while the picture is processed. */
export const RAIN_HERE_KM = 5;
/** Rain this close supports a driver who reports rain, but is not enough to advise the charge by itself. */
export const RAIN_NEAR_KM = 15;
/** Rain further away than this is not looked for. */
const SEARCH_KM = 45;

/** The picture: 5.500 x 5.500 pixels seen from above 140,7° E. Angles per pixel and the centre come from the files themselves. */
const SIZE = 5500;
const RADIANS_PER_PIXEL = 5.58879893422499e-5;
const CENTRE_PIXEL = 2749.5;
const SATELLITE_LONGITUDE = 140.7;
const SATELLITE_DISTANCE_M = 35_785_863 + 6_378_137;
const EARTH_EQUATOR_M = 6_378_137;
const EARTH_POLE_M = 6_356_752.3;
/** Only Indonesia is kept of each picture (11° LS to 6° LU, 95° to 141° BT), about 8% of it. */
const KEEP = { south: -11.5, north: 6.5, west: 94.5, east: 141.5 };

const MINUTE = 60_000;
const SCAN_EVERY = 10 * MINUTE;
/** A new picture is looked for once it can be there, and then at most once a minute. */
const PUBLISH_DELAY = 18 * MINUTE;
const LOOK_AGAIN = MINUTE;
/** An older newest picture says nothing about the rain now. */
const MAX_AGE = 60 * MINUTE;
const LIST_TIMEOUT = 8_000;
const FILE_TIMEOUT = 20_000;
const KEPT_SCANS = 24;
const KEPT_HOURS = 48;

export type RainLevel = 'HERE' | 'NEAR' | 'NONE';
export type RainReading =
  | { available: true; level: RainLevel; raining: boolean; mm_per_hour: number; nearest_km: number | null; observed_at: string }
  | { available: false; reason: 'NO_DATA' | 'OUT_OF_AREA' };

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Where a place is in the picture (row and column, with decimals). Geostationary projection, CGMS 03 section 4.4.3.2. */
export function pixelOf(latitude: number, longitude: number): { row: number; column: number } {
  const squash = (EARTH_POLE_M / EARTH_EQUATOR_M) ** 2;
  const lat = Math.atan(squash * Math.tan(radians(latitude)));
  const lng = radians(longitude - SATELLITE_LONGITUDE);
  const radius = EARTH_POLE_M / Math.sqrt(1 - (1 - squash) * Math.cos(lat) ** 2);
  const towards = SATELLITE_DISTANCE_M - radius * Math.cos(lat) * Math.cos(lng);
  const east = radius * Math.cos(lat) * Math.sin(lng);
  const north = radius * Math.sin(lat);
  return {
    column: CENTRE_PIXEL + Math.atan2(east, towards) / RADIANS_PER_PIXEL,
    row: CENTRE_PIXEL - Math.asin(north / Math.hypot(towards, east, north)) / RADIANS_PER_PIXEL,
  };
}

export type RainScan = { startedAt: number; endedAt: number; grid: ChunkedGrid; opened: Map<string, Int16Array | null> };

const corners = [[KEEP.north, KEEP.west], [KEEP.north, KEEP.east], [KEEP.south, KEEP.west], [KEEP.south, KEEP.east], [0, KEEP.west]].map(([lat, lng]) => pixelOf(lat!, lng!));
const KEPT = {
  top: Math.min(...corners.map((corner) => corner.row)), bottom: Math.max(...corners.map((corner) => corner.row)),
  left: Math.min(...corners.map((corner) => corner.column)), right: Math.max(...corners.map((corner) => corner.column)),
};

export function readRainScan(file: Buffer, startedAt: number, endedAt: number): RainScan {
  const grid = readChunkedGrid(file, DATASET, (firstRow, lastRow, firstColumn, lastColumn) => lastRow >= KEPT.top && firstRow <= KEPT.bottom && lastColumn >= KEPT.left && firstColumn <= KEPT.right);
  if (grid.shape[0] !== SIZE || grid.shape[1] !== SIZE) throw new Error('Ukuran citra satelit berubah: ' + grid.shape.join(' x ') + '.');
  return { startedAt, endedAt, grid, opened: new Map() };
}

/** Rain rate of one pixel in mm per hour; null when the satellite gave no value there. */
function rateAt(scan: RainScan, row: number, column: number): number | null {
  const [rows, columns] = scan.grid.chunk;
  const chunkRow = Math.floor(row / rows); const chunkColumn = Math.floor(column / columns);
  const key = chunkRow + ',' + chunkColumn;
  if (!scan.opened.has(key)) scan.opened.set(key, chunkValues(scan.grid, chunkRow, chunkColumn));
  const value = scan.opened.get(key)?.[(row - chunkRow * rows) * columns + (column - chunkColumn * columns)];
  // The file stores tenths of a mm; every negative value is one of its "no data" marks.
  return value === undefined || value < 0 ? null : value / 10;
}

const KM_PER_DEGREE = 111.2;
export function rainInScan(scan: RainScan, latitude: number, longitude: number): RainReading {
  if (latitude < KEEP.south || latitude > KEEP.north || longitude < KEEP.west || longitude > KEEP.east) return { available: false, reason: 'OUT_OF_AREA' };
  const centre = pixelOf(latitude, longitude);
  // How many km one pixel covers here: the picture is stretched away from the point under the satellite.
  const step = 0.05;
  const kmPerRow = (step * KM_PER_DEGREE) / Math.abs(pixelOf(latitude - step, longitude).row - centre.row);
  const kmPerColumn = (step * KM_PER_DEGREE * Math.cos(radians(latitude))) / Math.abs(pixelOf(latitude, longitude + step).column - centre.column);
  const rowReach = Math.ceil(SEARCH_KM / kmPerRow); const columnReach = Math.ceil(SEARCH_KM / kmPerColumn);
  let nearest: number | null = null; let strongest = 0; let known = 0; let near = 0;
  for (let row = Math.round(centre.row) - rowReach; row <= Math.round(centre.row) + rowReach; row++) {
    for (let column = Math.round(centre.column) - columnReach; column <= Math.round(centre.column) + columnReach; column++) {
      const km = Math.hypot((row - centre.row) * kmPerRow, (column - centre.column) * kmPerColumn);
      if (km > SEARCH_KM) continue;
      const rate = rateAt(scan, row, column);
      if (km <= RAIN_HERE_KM) { near += 1; if (rate !== null) known += 1; }
      if (rate === null || rate < RAIN_THRESHOLD_MM) continue;
      if (nearest === null || km < nearest) nearest = km;
      if (km <= RAIN_HERE_KM) strongest = Math.max(strongest, rate);
    }
  }
  // Without most of the pixels around the place, "no rain" would be a guess.
  if (nearest === null || nearest > RAIN_HERE_KM) { if (known < near / 2) return { available: false, reason: 'NO_DATA' }; }
  const level: RainLevel = nearest !== null && nearest <= RAIN_HERE_KM ? 'HERE' : nearest !== null && nearest <= RAIN_NEAR_KM ? 'NEAR' : 'NONE';
  // The picture is taken from north to south in about 10 minutes, so each place has its own moment.
  const observed = scan.startedAt + (centre.row / SIZE) * (scan.endedAt - scan.startedAt);
  return { available: true, level, raining: level === 'HERE', mm_per_hour: strongest, nearest_km: nearest === null ? null : Math.round(nearest * 10) / 10, observed_at: new Date(observed).toISOString() };
}

type Entry = { key: string; startedAt: number; endedAt: number };
/** `s` and `e` in a file name are the start and end of the picture: year, month, day, hour, minute, second and a tenth. */
const NAME = /RRQPEF_v\d+r\d+_h\d{2}_s(\d{14})\d_e(\d{14})\d_c\d+\.nc$/;
const instant = (digits: string): number => Date.UTC(Number(digits.slice(0, 4)), Number(digits.slice(4, 6)) - 1, Number(digits.slice(6, 8)), Number(digits.slice(8, 10)), Number(digits.slice(10, 12)), Number(digits.slice(12, 14)));
export function scanEntries(listing: string): Entry[] {
  const out = new Map<number, Entry>();
  for (const [, key] of listing.matchAll(/<Key>([^<]+)<\/Key>/g)) {
    const name = NAME.exec(key!);
    if (!name) continue;
    const startedAt = instant(name[1]!); const endedAt = instant(name[2]!);
    if (!Number.isFinite(startedAt) || endedAt <= startedAt) continue;
    out.set(startedAt, { key: key!, startedAt, endedAt });
  }
  return [...out.values()].sort((a, b) => a.startedAt - b.startedAt);
}

const hourOf = (at: number): number => Math.floor(at / (60 * MINUTE)) * 60 * MINUTE;

export type RainSatellite = ReturnType<typeof createRainSatellite>;
/** Keeps the newest pictures in memory; every reading in the same 10 minutes uses one download of about 2 MB. */
export function createRainSatellite(options: { baseUrl?: string; fetcher?: typeof fetch; now?: () => number } = {}) {
  const baseUrl = (options.baseUrl ?? RAIN_SATELLITE_URL).replace(/\/+$/, '');
  const clock = options.now ?? Date.now;
  const ask = (url: string, timeout: number): Promise<Response> => (options.fetcher ?? fetch)(url, { signal: AbortSignal.timeout(timeout) });
  const scans = new Map<string, Promise<RainScan>>();
  const hours = new Map<number, Promise<Entry[]>>();
  let newest: RainScan | null = null;
  let lookedAt = Number.NEGATIVE_INFINITY;
  let looking: Promise<void> | null = null;
  let lastError: string | null = null;

  /** Adds to a map that forgets its oldest entries, and forgets a failed read so the next one tries again. */
  function remember<K, V>(map: Map<K, Promise<V>>, key: K, read: () => Promise<V>, limit: number): Promise<V> {
    const known = map.get(key);
    if (known) return known;
    const work = read();
    map.set(key, work);
    work.catch(() => { if (map.get(key) === work) map.delete(key); });
    for (const old of map.keys()) { if (map.size <= limit) break; map.delete(old); }
    return work;
  }

  async function readList(hour: number): Promise<Entry[]> {
    const at = new Date(hour).toISOString();
    const prefix = PREFIX + at.slice(0, 4) + '/' + at.slice(5, 7) + '/' + at.slice(8, 10) + '/' + at.slice(11, 13) + '/';
    const response = await ask(baseUrl + '/?list-type=2&prefix=' + encodeURIComponent(prefix), LIST_TIMEOUT);
    if (!response.ok) throw new Error('Daftar citra satelit menjawab ' + response.status + '.');
    return scanEntries(await response.text());
  }
  /** The list of an hour that is over does not change any more, so it is asked for once; a running hour is asked for again after a minute. */
  const listedAt = new Map<number, number>();
  function list(hour: number): Promise<Entry[]> {
    const now = clock();
    if (now - hour <= 2 * 60 * MINUTE && now - (listedAt.get(hour) ?? Number.NEGATIVE_INFINITY) >= LOOK_AGAIN) hours.delete(hour);
    return remember(hours, hour, () => { listedAt.set(hour, now); for (const old of listedAt.keys()) if (now - old > 24 * 60 * MINUTE) listedAt.delete(old); return readList(hour); }, KEPT_HOURS);
  }

  const open = (entry: Entry): Promise<RainScan> => remember(scans, entry.key, async () => {
    const response = await ask(baseUrl + '/' + entry.key.split('/').map(encodeURIComponent).join('/'), FILE_TIMEOUT);
    if (!response.ok) throw new Error('Citra satelit menjawab ' + response.status + '.');
    return readRainScan(Buffer.from(await response.arrayBuffer()), entry.startedAt, entry.endedAt);
  }, KEPT_SCANS);

  async function look(): Promise<void> {
    const now = clock();
    try {
      const found = (await Promise.all([list(hourOf(now) - 60 * MINUTE), list(hourOf(now))])).flat().at(-1);
      if (found && (!newest || found.startedAt > newest.startedAt)) newest = await open(found);
      lastError = null;
    } catch (error) {
      // The last picture stays usable until it is too old.
      lastError = error instanceof Error ? error.message : 'Satelit tidak dapat dihubungi.';
    }
    // Counted from the end of the try, so a satellite that does not answer is not asked again by the next driver at once.
    lookedAt = clock();
  }
  async function current(): Promise<RainScan | null> {
    const now = clock();
    if (now - lookedAt >= LOOK_AGAIN && (!newest || now - newest.startedAt >= SCAN_EVERY + PUBLISH_DELAY)) {
      looking ??= look().finally(() => { looking = null; });
      await looking;
    }
    return newest && clock() - newest.startedAt <= MAX_AGE ? newest : null;
  }

  return {
    /** Rain at a place now, from the newest picture. Never throws. */
    async read(latitude: number, longitude: number): Promise<RainReading> {
      const scan = await current();
      return scan ? rainInScan(scan, latitude, longitude) : { available: false, reason: 'NO_DATA' };
    },
    /** Rain at a place at a moment in the past, from the picture taken closest to it (at most 10 minutes away). Never throws. */
    async readAt(latitude: number, longitude: number, at: Date): Promise<RainReading> {
      const moment = at.getTime();
      const wanted = moment - (pixelOf(latitude, longitude).row / SIZE) * SCAN_EVERY;
      try {
        const entries = (await Promise.all([...new Set([hourOf(wanted - SCAN_EVERY), hourOf(wanted + SCAN_EVERY)])].map(list))).flat();
        const best = entries.sort((a, b) => Math.abs(a.startedAt - wanted) - Math.abs(b.startedAt - wanted))[0];
        if (!best || Math.abs(best.startedAt - wanted) > SCAN_EVERY) return { available: false, reason: 'NO_DATA' };
        return rainInScan(await open(best), latitude, longitude);
      } catch { return { available: false, reason: 'NO_DATA' }; }
    },
    /** For the monitoring page: when the newest picture was taken, and why there is none to use (null while there is one). Never throws. */
    async check(): Promise<{ newest_at: string | null; error: string | null }> {
      const usable = await current();
      return { newest_at: newest ? new Date(newest.startedAt).toISOString() : null, error: usable ? null : lastError ?? 'Belum ada citra satelit baru dalam satu jam terakhir.' };
    },
  };
}

const nothing: RainReading = { available: false, reason: 'NO_DATA' };
/** For the test suite: no network, no data, no alert. */
export const rainSatelliteOff: RainSatellite = { read: async () => nothing, readAt: async () => nothing, check: async () => ({ newest_at: null, error: null }) };
