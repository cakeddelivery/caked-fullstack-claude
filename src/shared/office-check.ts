import type { GpsFault, Position } from '../web/ui/gps.js';
import { distanceMeters } from './geo.js';

/**
 * Izin Lokasi (Cak Ed, 27 Des 2026): an admin refused at Absen sees why, on their own phone: the browser's permission, whether
 * the GPS answers, how accurate it is and how far the office is, with the steps to fix it. It checks only; the server decides.
 */
export type Office = { latitude: number; longitude: number; radius_m: number };
export type PermissionAnswer = 'granted' | 'denied' | 'prompt' | 'unknown';
/** Mirrors OFFICE_MAX_ACCURACY_M in src/modules/settings/office-location.ts. */
const MAX_ACCURACY_M = 100;

export type LocationDiagnosis = { ready: boolean; distance: number | null; verdict: string; steps: string[] };

const ALLOW_STEPS = [
  'Ketuk ikon gembok atau pengaturan di kiri alamat situs, lalu Izin > Lokasi > Izinkan. Bila aplikasi dipasang di layar utama: tekan lama ikonnya > Info Aplikasi > Izin > Lokasi.',
  'Pilih "Gunakan Lokasi Akurat" (Android) atau nyalakan "Lokasi Akurat" (iPhone: Pengaturan > Privasi > Layanan Lokasi > browser Anda).',
  'Tutup aplikasi, buka lagi, lalu ketuk Cek Ulang.',
];
const GPS_STEPS = ['Tarik layar dari atas, nyalakan Lokasi (GPS).', 'Nyalakan juga Wi-Fi (tidak perlu tersambung), agar lokasi di dalam gedung lebih tepat.', 'Ketuk Cek Ulang.'];
const ACCURACY_STEPS = ['Nyalakan Lokasi Akurat dan Wi-Fi di HP.', 'Dekati jendela atau pintu, buka Google Maps sebentar sampai titik biru mengecil.', 'Ketuk Cek Ulang. Pakai HP, bukan komputer.'];

export function diagnoseLocation(input: { permission: PermissionAnswer; position: Position | null; fault: GpsFault | null; office: Office | null }): LocationDiagnosis {
  const { permission, position, fault, office } = input;
  if (!position) {
    if (permission === 'denied' || fault === 'DENIED') return { ready: false, distance: null, verdict: 'Izin Lokasi belum diberikan untuk aplikasi ini.', steps: ALLOW_STEPS };
    if (fault === 'INACCURATE') return { ready: false, distance: null, verdict: 'Lokasi HP terlalu kasar untuk dipakai.', steps: ACCURACY_STEPS };
    return { ready: false, distance: null, verdict: 'GPS belum memberi lokasi.', steps: GPS_STEPS };
  }
  const distance = office ? distanceMeters({ lat: position.latitude, lng: position.longitude }, { lat: office.latitude, lng: office.longitude }) : null;
  if (!office) return { ready: true, distance, verdict: 'Lokasi terbaca. Cek lokasi kantor sedang tidak aktif.', steps: [] };
  if (position.accuracy_m > MAX_ACCURACY_M) return { ready: false, distance, verdict: 'Lokasi kurang akurat (harus ±' + MAX_ACCURACY_M + ' m atau lebih baik).', steps: ACCURACY_STEPS };
  if (distance! > office.radius_m) {
    return { ready: false, distance, verdict: 'Lokasi HP terbaca di luar radius kantor.', steps: [...ACCURACY_STEPS.slice(0, 2), 'Bila Anda benar di kantor dan jaraknya tetap jauh, titik kantor kemungkinan salah: minta Owner menyimpannya ulang di Pengaturan > Lokasi Kantor (Absen).'] };
  }
  return { ready: true, distance, verdict: 'Siap absen.', steps: [] };
}

/** A point read more roughly than this is likely to sit beside the office, not on it. */
export const OFFICE_POINT_GOOD_ACCURACY_M = 30;

export function roughPointWarning(accuracy: number | null): string | null {
  return accuracy === null || accuracy <= OFFICE_POINT_GOOD_ACCURACY_M ? null
    : 'Akurasi Titik Ini Rendah (±' + accuracy + ' m). Admin Bisa Ditolak Padahal Di Kantor. Geser Peta Sampai Pin Tepat Di Kantor, Atau Ambil Ulang Dari HP Di Kantor.';
}
