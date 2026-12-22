/**
 * Where the driver stands, for a progress step and Validasi Region (audit 22 Des 2026). The first position a phone gives is often a guess from the
 * cell tower, hundreds of metres off, and a phone that just woke its GPS needs a few seconds. So the reader keeps listening for a moment and hands
 * over the most accurate position it heard.
 */
export type Position = { latitude: number; longitude: number; accuracy_m: number };
type PositionSource = Pick<Geolocation, 'watchPosition' | 'clearWatch'>;

/** A position this accurate is taken at once. */
const GOOD_ACCURACY_M = 50;
const PERMISSION_DENIED = 1;

export function bestPosition(waitMs: number, geolocation: PositionSource | undefined = globalThis.navigator?.geolocation): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (!geolocation) { reject(new Error('Perangkat Ini Tidak Mendukung GPS.')); return; }
    let best: Position | null = null;
    let watching: number | null = null;
    let done = false;
    const finish = (without: string): void => {
      if (done) return;
      done = true;
      clearTimeout(limit);
      if (watching !== null) geolocation.clearWatch(watching);
      if (best) resolve(best); else reject(new Error(without));
    };
    const limit = setTimeout(() => finish('Lokasi Belum Terbaca. Nyalakan GPS Lalu Coba Lagi Di Tempat Terbuka.'), waitMs);
    watching = geolocation.watchPosition(({ coords }) => {
      if (!best || coords.accuracy < best.accuracy_m) best = { latitude: coords.latitude, longitude: coords.longitude, accuracy_m: Math.round(coords.accuracy) };
      if (coords.accuracy <= GOOD_ACCURACY_M) finish('');
      // A weak signal for a moment is no answer yet; only a refused permission is final.
    }, (error) => { if (error.code === PERMISSION_DENIED) finish('Izin Lokasi Ditolak. Aktifkan Izin Lokasi Di Pengaturan Peramban.'); }, { enableHighAccuracy: true, timeout: waitMs, maximumAge: 10_000 });
    // A browser that still had a position may answer before it hands over the number of the watch.
    if (done) geolocation.clearWatch(watching);
  });
}

/** Steps pressed at a place: the region is validated with them, so the GPS gets a moment longer. */
const AT_PLACE: readonly string[] = ['ARRIVED_PICKUP', 'PICKED_UP', 'ARRIVED_CUSTOMER', 'COMPLETED'];
/** GPS is supporting evidence only (AGENTS.md §5.4): a progress step waits for it this long at most, and goes without it after that. */
export const stepPosition = (progress: string, geolocation?: PositionSource): Promise<Position | null> =>
  bestPosition(AT_PLACE.includes(progress) ? 6_000 : 2_500, geolocation).catch(() => null);
