import { clock } from './format.js';

/** What the server says about the rain at one place (RainFinding in src/modules/orders/rain.ts). Orders from before 22 Des 2026 have no `level`. */
export type RainFinding = {
  available: boolean; level: 'HERE' | 'NEAR' | 'NONE' | null; raining: boolean; mm_per_hour: number | null; nearest_km: number | null; observed_at: string | null;
  basis: 'PHONE' | 'LAST_PING' | 'POINT' | 'PICKUP_POINT' | 'PICKUP_REGION' | 'DESTINATION_POINT' | 'DESTINATION_REGION' | null; region_name: string | null;
};
export type RainCheck = RainFinding & { reason: 'NO_GPS' | 'NO_DATA' | null; step: string | null; step_at: string | null; applied: boolean };
export type RainPhotoCheck = { verdict: 'HUJAN' | 'TIDAK_HUJAN' | 'TIDAK_JELAS'; reason: string | null };

/** NOAA asks to be named wherever its rain data is shown. */
export const RAIN_SOURCE = 'Sumber: Satelit Himawari-9, NOAA.';
const decimal = (value: number | null): string => String(value ?? 0).replace('.', ',');
const at = (time: string | null | undefined): string => (time ? clock(time) + ' WIB' : '');

/** One line: how much rain, how far, and the time of the satellite picture. */
export function rainSummary(found: RainFinding): string {
  if (!found.available) return 'Data Satelit Tidak Tersedia';
  if (!found.level) return found.raining ? 'Hujan, ' + decimal(found.mm_per_hour) + ' mm/Jam' : 'Tidak Hujan';
  const picture = found.observed_at ? ' (Citra ' + at(found.observed_at) + ')' : '';
  if (found.level === 'HERE') return 'Hujan Di Lokasi, ' + decimal(found.mm_per_hour) + ' mm/Jam' + picture;
  if (found.level === 'NEAR') return 'Hujan ' + decimal(found.nearest_km) + ' km Dari Lokasi' + picture;
  return (found.nearest_km === null ? 'Tidak Ada Hujan Di Sekitar Lokasi' : 'Hujan Terdekat ' + decimal(found.nearest_km) + ' km Dari Lokasi') + picture;
}

const PLACES: Record<NonNullable<RainFinding['basis']>, string> = {
  PHONE: 'Posisi HP Driver', LAST_PING: 'GPS Terakhir Driver', POINT: 'Titik Di Peta', PICKUP_POINT: 'Titik Pickup', PICKUP_REGION: 'Region Pickup', DESTINATION_POINT: 'Titik Tujuan', DESTINATION_REGION: 'Region Tujuan',
};
/** Where the rain was read, for Admin. */
export const rainPlace = (found: RainFinding): string => (found.basis ? PLACES[found.basis] + (found.region_name ? ' ' + found.region_name : '') : '');

export type RainAdvice = { title: string; text: string; /** APPLY: one tap switches the charge on. PHOTO: rain close by, a photo settles it. */ action: 'APPLY' | 'PHOTO' | null };
const LATER = ' Charge Hujan Bisa Dinyalakan Setelah Pesanan Diambil.';

/** What a reading means for the driver (Cak Ed, 22 Des 2026). Rain the satellite missed always has the way through a photo. */
export function rainAdvice(check: RainCheck, options: { canChange: boolean; stepName?: (step: string) => string }): RainAdvice {
  const photo = options.canChange ? ' Jika Di Tempat Anda Hujan, Nyalakan Charge Hujan Dan Ambil Foto.' : ' Jika Hujan, Nyalakan Charge Hujan Dan Ambil Foto Setelah Pesanan Diambil.';
  if (!check.available) {
    return { title: 'Cuaca Belum Bisa Dicek', action: null, text: (check.reason === 'NO_GPS' ? 'Posisi Anda Belum Diketahui. Nyalakan GPS Lalu Cek Ulang.' : 'Data Satelit Sedang Tidak Tersedia.') + photo };
  }
  if (check.raining) {
    const rate = decimal(check.mm_per_hour) + ' mm/Jam';
    const text = check.step ? 'Satelit Mencatat Hujan ' + rate + ' Saat ' + (options.stepName?.(check.step) ?? check.step) + ' (' + at(check.step_at) + ').' : 'Satelit Mencatat Hujan ' + rate + ' Di Lokasi Anda (Citra ' + at(check.observed_at) + ').';
    return { title: check.step ? 'Hujan Terdeteksi Di Perjalanan Ini' : 'Hujan Terdeteksi Di Lokasi Anda', action: options.canChange ? 'APPLY' : null, text: text + (options.canChange ? '' : LATER) };
  }
  if (check.level === 'NEAR') {
    return { title: 'Hujan Terpantau ' + decimal(check.nearest_km) + ' km Dari Lokasi Anda', action: options.canChange ? 'PHOTO' : null, text: 'Citra Satelit ' + at(check.observed_at) + '.' + photo };
  }
  return { title: 'Satelit Belum Mencatat Hujan Di Lokasi Anda', action: null, text: 'Citra ' + at(check.observed_at) + ', Terlambat Sekitar 20 Menit Dari Keadaan Sekarang.' + photo };
}

/** The AI's view of a photo, against what the driver is about to do. Advice only: the photo can always be sent. Null when it was not checked. */
export function photoAdvice(check: { checked: boolean; verdict: RainPhotoCheck['verdict'] | null; reason: string | null }, turnOn: boolean): { tone: 'success' | 'warning'; text: string } | null {
  if (!check.checked || !check.verdict) return null;
  const why = check.reason ? ' ' + check.reason : '';
  if (check.verdict === 'TIDAK_JELAS') return { tone: 'warning', text: 'Foto Kurang Jelas.' + why + ' Ulangi Dengan Mengarahkan Kamera Ke Jalan Basah, Genangan, Atau Butiran Hujan.' };
  const wet = check.verdict === 'HUJAN';
  if (wet === turnOn) return { tone: 'success', text: (wet ? 'Hujan Terlihat Di Foto.' : 'Foto Terlihat Tidak Hujan.') + why };
  return { tone: 'warning', text: (wet ? 'Foto Masih Terlihat Hujan.' : 'Hujan Belum Terlihat Di Foto.') + why + ' Ulangi Foto, Atau Tetap Kirim Bila Sudah Sesuai Kondisi Di Lapangan.' };
}

export const PHOTO_VERDICT: Record<RainPhotoCheck['verdict'], string> = { HUJAN: 'Foto Terlihat Hujan', TIDAK_HUJAN: 'Foto Tidak Terlihat Hujan', TIDAK_JELAS: 'Foto Kurang Jelas' };
