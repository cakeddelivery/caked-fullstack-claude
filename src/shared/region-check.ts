/**
 * Validasi Region (Cak Ed, 30 Nov 2026; audit 22 Des 2026): what one check of the driver's position found, and the words for it on the driver's
 * card, in the admin portal and in the order history. No database and no screen code, so every place reads a result the same way.
 */

/** A position this close to the order's region still counts as inside it: village borders in town are a few hundred metres apart. */
export const REGION_TOLERANCE_M = 500;

export type RegionTarget = 'ASAL' | 'TUJUAN';
export type RegionCheckResult = 'SESUAI' | 'BERBEDA' | 'TIDAK_DI_PETA' | 'BELUM';
/** Why a check could say neither Sesuai nor Berbeda. */
export type RegionCheckReason = 'TANPA_GPS' | 'GPS_KURANG_AKURAT' | 'TANPA_REGION' | 'REGION_BELUM_DI_PETA' | 'DI_LUAR_PETA';
export type RegionPoint = { latitude: number; longitude: number };
export type RegionRepriced = { from: string | null; to: string; delivery_fee_before: number; delivery_fee_after: number };
/** Why the region the driver picked did not replace the order's: it has no tariff, or the order has several recipients. */
export type RegionNotMoved = 'BELUM_ADA_TARIF' | 'BANYAK_PENERIMA';

export type RegionCheck = {
  target: RegionTarget;
  /** Which outlet of the pickup side, 0 for the order's own. */
  place_index?: number | undefined;
  result: RegionCheckResult;
  reason?: RegionCheckReason | undefined;
  /** The regions of the place when it was checked, and the ones the position lies in. */
  order_regions: string[];
  found: string[];
  at: string;
  via: 'PROGRESS' | 'TOMBOL';
  progress?: string | null | undefined;
  latitude?: number | undefined;
  longitude?: number | undefined;
  accuracy_m?: number | undefined;
  /** The button pressed on the road, before the driver said Tiba: a look ahead that the check at the place overrules. */
  early?: boolean | undefined;
  /** LAST_PING: the phone gave no position with the step, the ping of the last minute stood in. */
  source?: 'DRIVER' | 'LAST_PING' | undefined;
  /** Metres to the border of `order_regions`, 0 inside. */
  distance_m?: number | undefined;
  /** Several outlets: the position lies in the region of another outlet of the same order. */
  other_region?: string | undefined;
  chosen?: string | undefined;
  chosen_point?: RegionPoint | undefined;
  repriced?: RegionRepriced | undefined;
  not_moved?: RegionNotMoved | undefined;
};

/** NANTI: the driver has not come to this place yet. SEKARANG: heading to it or at it. LEWAT: done. */
export type RegionPhase = 'NANTI' | 'SEKARANG' | 'LEWAT';
/** One place of the order with its check, as the order detail sends it. */
export type RegionPlaceView = { key: string; target: RegionTarget; place_index: number; name: string | null; regions: string[]; phase: RegionPhase; check: RegionCheck | null };

/** The mark of an order in the admin list. */
export type RegionFlag = 'BERBEDA' | 'DIGANTI';

export type RegionCheckView = { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral'; detail: string | null };

export const distanceText = (meters: number): string => (meters < 1000 ? Math.round(meters) + ' m' : (meters / 1000).toFixed(1).replace('.', ',') + ' km');

const NOT_MOVED: Record<RegionNotMoved, string> = { BELUM_ADA_TARIF: 'Belum Ada Di Master Ongkir', BANYAK_PENERIMA: 'Penerima Lebih Dari Satu' };

/** The words of one check. A driver reads a region they replaced as Sesuai; the office reads it as Diganti Driver, because the ongkir followed. */
export function regionCheckView(check: RegionCheck | null | undefined, phase: RegionPhase, reader: 'DRIVER' | 'STAFF'): RegionCheckView {
  if (!check) return { label: phase === 'NANTI' ? 'Belum Sampai' : 'Belum Divalidasi', tone: 'neutral', detail: null };
  const staff = reader === 'STAFF';
  const far = check.distance_m ? distanceText(check.distance_m) : null;
  if (check.repriced) {
    const from = check.repriced.from ?? 'Tanpa Region';
    return staff
      ? { label: 'Diganti Driver', tone: 'warning', detail: from + ' → ' + check.repriced.to + (far && check.order_regions.length ? '. Posisi ' + far + ' Dari ' + check.order_regions.join(' / ') : '') }
      : { label: 'Sesuai', tone: 'success', detail: 'Region Diganti Dari ' + from };
  }
  if (check.result === 'SESUAI') {
    const detail = check.other_region ? 'Posisi Di Region Outlet Lain: ' + check.other_region : far ? far + ' Dari Batas Region, Masih Dalam Toleransi ' + REGION_TOLERANCE_M + ' m' : null;
    return { label: 'Sesuai', tone: 'success', detail: staff && check.early ? (detail ? detail + '. ' : '') + 'Diperiksa Sebelum Tiba' : detail };
  }
  if (check.result === 'BERBEDA') {
    const read = 'Posisi Terbaca Di ' + check.found.join(' / ') + (far ? ', ' + far + ' Dari Region Order' : '');
    if (!check.chosen) return { label: 'Berbeda', tone: 'danger', detail: read };
    if (check.order_regions.includes(check.chosen)) return { label: staff ? 'Dikonfirmasi Driver' : 'Dikonfirmasi', tone: 'warning', detail: read };
    return { label: staff ? 'Berbeda' : 'Dikonfirmasi', tone: staff ? 'danger' : 'warning', detail: (staff ? 'Driver' : 'Anda') + ' Memilih ' + check.chosen + ', Belum Diganti' + (check.not_moved ? ' Karena ' + NOT_MOVED[check.not_moved] : '') };
  }
  if (check.result === 'TIDAK_DI_PETA') {
    const detail = check.reason === 'REGION_BELUM_DI_PETA' ? 'Region Order Belum Ada Di Peta Region' : check.reason === 'DI_LUAR_PETA' ? 'Posisi Di Luar Peta Region' + (far ? ', ' + far + ' Dari Region Order' : '') : null;
    return { label: 'Tidak Di Peta', tone: 'neutral', detail };
  }
  const detail = check.reason === 'TANPA_GPS' ? 'GPS Tidak Terbaca' : check.reason === 'GPS_KURANG_AKURAT' ? 'GPS Kurang Akurat' + (check.accuracy_m ? ' (±' + distanceText(check.accuracy_m) + ')' : '') : check.reason === 'TANPA_REGION' ? 'Region Belum Diisi' : null;
  return { label: 'Belum Divalidasi', tone: 'neutral', detail };
}

/** Metadata of an `order.region_chosen` event: every answer the driver gave to "region berbeda" stays in the order history. */
export type RegionChosenEvent = { target: RegionTarget; place_index?: number | undefined; from: string | null; to: string; kept?: boolean | undefined; not_moved?: RegionNotMoved | undefined; found?: string[] | undefined };
export function regionEventText(event: RegionChosenEvent): string {
  const place = event.target === 'ASAL' ? 'Asal' + (event.place_index ? ' ' + (event.place_index + 1) : '') : 'Tujuan';
  const from = event.from ?? 'Tanpa Region';
  if (event.kept) return 'Region ' + place + ' Dipastikan Driver: ' + event.to + (event.found?.length ? ' (Posisi Terbaca Di ' + event.found.join(' / ') + ')' : '');
  if (event.not_moved) return 'Driver Memilih Region ' + place + ' ' + event.to + ', Region Order Tetap ' + from;
  return 'Region ' + place + ' Diganti Driver: ' + from + ' → ' + event.to;
}
