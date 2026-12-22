import type { AppContext } from '../session.js';
import { get } from '../ui/api.js';
import { getCached, storedNote } from '../ui/offline-cache.js';
import { backHead, button, card, errorState, keyValues, openDialog, skeleton } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage, avatarImage } from '../ui/files.js';
import { dateOnly } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { devicePermissionCard } from '../ui/device-permissions.js';
import { installTile } from '../ui/install-app.js';
import { logoutButton, portalSwitchTile, renderAccountSettings } from './account.js';
import { themeSwitch } from '../ui/theme.js';
import { resignPanel } from './driver-refund.js';
import { openProfileChange, type ProfileForChange } from './driver-profile-change.js';
import { renderProfilePhoto } from './driver-profile-photo.js';

type Profile = {
  id: string; driver_code: string; full_name: string; whatsapp_number: string; email: string | null; area_name: string; status: string; verification_status: string;
  region_name: string | null; address_text: string | null; bank_name: string | null; bank_account_masked: string | null; joined_at: string; bpjstk_active: boolean; bpjstk_monthly_start?: string | null;
  vehicles: { id: string; brand_model: string; plate_number: string; manufacture_year: number | null }[]; documents: { type: string; file_id: string; expires_on: string | null }[];
};
const DOC_LABEL: Record<string, string> = { SELFIE: 'Foto Selfie', SIM: 'Foto SIM', STNK: 'Foto STNK', VEHICLE_PHOTO: 'Foto Motor', KTP: 'Foto KTP' };

type Rating = { active: boolean; score: number | null; customer: number | null; performance: number | null; professional: number | null; period_days: number; counts: { rating_count: number; on_bid_days: number; completed_orders: number; reward_days: number; driver_cancelled: number; dresscode_measured_days: number; dresscode_jacket_days: number } };
type Change = { id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; categories: { code: string; label: string }[] };

/** The rating breakdown body, shared by the profile card and the popup opened from Beranda. */
function ratingBody(): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  void getCached<Rating>('driver/rating').then(({ data }) => {
    if (!data.active) { mount(body, h('p', { class: 'ce-muted ce-keep' }, 'Penilaian Sedang Dinonaktifkan Oleh Admin.')); return; }
    if (data.score === null) { mount(body, h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Rating. Rating Mulai Dihitung Setelah Anda Punya Riwayat ON BID, Order, Atau Absensi.')); return; }
    const row = (label: string, value: number, note: string, pill: string) => h('article', { class: 'ce-list-item ce-dw-row' },
      h('div', null, h('strong', null, label), h('small', null, note)),
      h('div', { class: 'ce-dw-row-side' }, h('strong', null, value.toFixed(1)), h('span', { class: 'ce-badge ce-tone-success' }, pill)));
    mount(body,
      h('div', { class: 'ce-hero ce-dw-hero' }, h('div', null, h('small', null, 'Skor Gabungan ' + data.period_days + ' Hari Terakhir'), h('strong', { class: 'ce-balance-value' }, data.score.toFixed(1) + ' / 5'))),
      row('Penilaian Pelanggan', data.customer!, data.counts.rating_count ? data.counts.rating_count + ' penilaian' : 'Belum Ada Penilaian (Netral 3.0)', 'Pelanggan'),
      row('Performa', data.performance!, data.counts.on_bid_days + ' Hari ON BID · ' + data.counts.completed_orders + ' Order Selesai · ' + data.counts.reward_days + ' Hari Reward', 'Performa'),
      row('Profesionalitas', data.professional!, (data.counts.dresscode_measured_days >= 7 ? 'Jaket: ' + data.counts.dresscode_jacket_days + ' dari ' + data.counts.dresscode_measured_days + ' Hari Terakhir' : 'Jaket: Data Belum Cukup (' + data.counts.dresscode_measured_days + ' Dari 7 Hari Foto Absen)') + ', Absensi Lengkap, Dan Order Tidak Dibatalkan Driver (' + data.counts.driver_cancelled + ' dibatalkan)', 'Profesional'));
  }, (error: unknown) => mount(body, h('p', { class: 'ce-muted ce-keep' }, error instanceof Error ? error.message : 'Rating Tidak Dapat Dimuat.')));
  return body;
}

/** Same breakdown as the profile card, opened as a popup — used by Beranda's compact "x/5 rating" link so tapping it doesn't need a full page navigation. */
export function openRatingDialog(): void {
  openDialog({ title: 'Rating Saya', body: ratingBody() });
}

const forChange = (data: Profile): ProfileForChange => ({ email: data.email, address_text: data.address_text, region_name: data.region_name, bank_name: data.bank_name, bank_account_masked: data.bank_account_masked, documents: data.documents, vehicles: data.vehicles });

/** Profile screen: data is read-only here; edits go through an admin-verified change request. */
export function renderDriverProfile(host: HTMLElement, app: AppContext): void {
  const details = h('div', { class: 'ce-stack' }, skeleton(4));
  const dataTile = h('div', { class: 'ce-stack' });
  const photoTile = h('div', { class: 'ce-stack' });
  const settingsTile = h('div', { class: 'ce-stack' });
  const guideTile = h('div', { class: 'ce-stack' });
  const leaveTile = h('div', { class: 'ce-stack' });
  // Keluar sits at the very bottom of the profile (Owner, 5 Okt 2026). Data Driver and Pengaturan sit right under Rating saya (Owner, 27 Okt 2026);
  // "Verifikasi tambahan" is an admin-portal feature and no longer shows here, only the link to the admin portal does.
  const layout = (): HTMLElement => h('div', { class: 'ce-stack' }, details, dataTile, photoTile, leaveTile, guideTile, settingsTile, installTile(), themeSwitch({ class: 'ce-list-item ce-theme-row' }), portalSwitchTile(app), logoutButton(app));
  mount(host, layout());

  /** Data Driver + Kendaraan + Dokumen used to be three separate cards; now one summary tile opens all of it as
   * its own full page, with "Ajukan Perubahan" at the bottom — replacing the standalone "Perubahan data" section
   * (its pending-request banner still shows here so a driver doesn't lose track of an open request). */
  function drawDataPage(data: Profile): void {
    const pendingBanner = h('div', { class: 'ce-stack' }, skeleton(1));
    void get<Change[]>('driver/profile-changes?limit=5').then(({ data: changes }) => {
      const pending = changes.find((item) => item.status === 'PENDING');
      mount(pendingBanner, pending
        ? h('div', { class: 'ce-inline-notice', role: 'status' }, 'Permintaan Perubahan (' + pending.categories.map((item) => item.label).join(', ') + ') Sedang Diverifikasi Admin.')
        : button('Ajukan Perubahan', { variant: 'primary', icon: 'sliders', full: true, onClick: () => openProfileChange(forChange(data), () => drawDataPage(data)) }));
    }, () => mount(pendingBanner, button('Ajukan Perubahan', { variant: 'primary', icon: 'sliders', full: true, onClick: () => openProfileChange(forChange(data), () => drawDataPage(data)) })));

    mount(host, h('div', { class: 'ce-stack' },
      backHead('Data Driver', () => drawMain(data)),
      card('Akun', keyValues([
        ['Nama', app.identity.display_name ?? '—'], ['Jenis Akses', app.identity.user_type ?? '—'],
        ['Peran', app.identity.roles.map((grant) => grant.role).join(', ') || '—'], ['Status Akun', app.identity.status === 'ACTIVE' ? 'Aktif' : (app.identity.status ?? '—')],
        ['WhatsApp', data.whatsapp_number], ['Email', data.email ?? '—'], ['Wilayah', data.region_name ?? '—'], ['Alamat', data.address_text ?? '—'],
        ['Bergabung', dateOnly(data.joined_at)], ['BPJS Ketenagakerjaan', data.bpjstk_monthly_start ? 'Aktif, Bulanan (Tiap Tanggal ' + Number(data.bpjstk_monthly_start.slice(8, 10)) + ')' : data.bpjstk_active ? 'Aktif' : 'Tidak Aktif'],
        ['Rekening', data.bank_name ? data.bank_name + ' ' + (data.bank_account_masked ?? '') : '—'],
      ])),
      card('Kendaraan', keyValues(data.vehicles.map((vehicle) => [vehicle.plate_number, vehicle.brand_model + (vehicle.manufacture_year ? ' (' + vehicle.manufacture_year + ')' : '')] as const))),
      card('Dokumen', [
        keyValues(data.documents.filter((doc) => doc.expires_on).map((doc) => [(DOC_LABEL[doc.type] ?? doc.type) + ' Berlaku Sampai', dateOnly(doc.expires_on)] as const)),
        h('div', { class: 'ce-doc-grid' }, data.documents.map((doc) => authImage(doc.file_id, DOC_LABEL[doc.type] ?? doc.type))),
        h('p', { class: 'ce-muted ce-desc-hide' }, icon('shield', { size: 14 }), ' Perubahan Data Dan Dokumen Diverifikasi Admin Cak Ed Sebelum Berlaku.'),
      ]),
      pendingBanner));
  }

  function drawMain(data: Profile): void {
    mount(details,
      h('h1', { class: 'ce-page-title' }, 'Profil'),
      h('section', { class: 'ce-hero ce-dp-hero' },
        avatarImage(data.documents.find((doc) => doc.type === 'SELFIE')?.file_id, data.full_name.slice(0, 1).toUpperCase(), 'ce-avatar-onbrand'),
        h('div', { class: 'ce-dp-main' }, h('small', null, data.full_name), h('strong', null, data.driver_code), h('small', null, data.area_name)),
        h('div', { class: 'ce-dp-side' }, h('span', { class: 'ce-dp-status' }, data.status === 'ACTIVE' ? 'Aktif' : data.status === 'TRAINING' ? 'Training' : data.status),
          data.verification_status === 'VERIFIED' ? h('small', null, 'Terverifikasi') : h('small', null, data.verification_status))),
      h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => openRatingDialog() },
        h('div', null, h('strong', null, 'Rating Saya'), h('small', { class: 'ce-desc-hide' }, 'Penilaian Pelanggan, Performa, Dan Profesionalitas')), icon('chevron', { size: 18 })),
    );
    mount(dataTile, h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => drawDataPage(data) },
      h('div', null, h('strong', null, 'Data Driver'), h('small', { class: 'ce-desc-hide' }, 'Data Pribadi, Kendaraan, Dan Dokumen')),
      icon('chevron', { size: 18 })));
    mount(photoTile, h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => renderProfilePhoto(host, { onBack: () => drawMain(data), onDone: () => drawMain(data) }) },
      h('div', null, h('strong', null, 'Ganti Foto Profil'), h('small', { class: 'ce-desc-hide' }, 'Selfie Otomatis Berjaket Cak Ed')),
      icon('camera', { size: 18 })));
    // Izin (Cak Ed, 22 Nov 2026): acara keluarga, sakit, musibah; verified by HRD, Admin Finance or Owner.
    mount(leaveTile, h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => { window.location.hash = '#/izin'; } },
      h('div', null, h('strong', null, 'Izin'), h('small', { class: 'ce-desc-hide' }, 'Ajukan Izin Acara Keluarga, Sakit, Atau Musibah')),
      icon('chevron', { size: 18 })));
    // Panduan Dan FAQ (Cak Ed, 15 Nov 2026): step-by-step help with animated phone mockups.
    mount(guideTile, h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => { window.location.hash = '#/panduan'; } },
      h('div', null, h('strong', null, 'Panduan Dan FAQ'), h('small', { class: 'ce-desc-hide' }, 'Cara Memakai Aplikasi Dan Jawaban Pertanyaan')),
      icon('chevron', { size: 18 })));
    mount(settingsTile, h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => renderAccountSettings(host, app, () => drawMain(data), [{ label: 'Izin Kamera Dan Lokasi', icon: 'camera', detail: devicePermissionCard }, { label: 'Resign Dan Refund Saldo', icon: 'wallet', detail: resignPanel }]) },
      h('div', null, h('strong', null, 'Pengaturan'), h('small', { class: 'ce-desc-hide' }, 'Notifikasi, Login, Sesi, Dan Perangkat')),
      icon('chevron', { size: 18 })));
    // Keluar stays at the very bottom here too: this redraw replaces the first render (fixed 6 Okt 2026).
    mount(host, layout());
  }

  void (async () => {
    try {
      const { data, fromCache } = await getCached<Profile>('driver/profile');
      drawMain(data);
      const note = storedNote(fromCache);
      if (note) details.append(note);
    } catch (error) {
      mount(details, errorState(error instanceof Error ? error.message : 'Profil Tidak Dapat Dimuat.', () => renderDriverProfile(host, app)));
    }
  })();
}
