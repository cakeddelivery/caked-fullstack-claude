import type { AppContext } from '../session.js';
import { get } from '../ui/api.js';
import { badge, button, card, errorState, keyValues, openDialog, progressBar, skeleton } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage, avatarImage } from '../ui/files.js';
import { dateOnly } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { logoutButton, renderAccount, renderAccountSettings } from './account.js';
import { openProfileChange, type ProfileForChange } from './driver-profile-change.js';

type Profile = {
  id: string; driver_code: string; full_name: string; whatsapp_number: string; email: string | null; area_name: string; status: string; verification_status: string;
  region_name: string | null; address_text: string | null; bank_name: string | null; bank_account_masked: string | null; joined_at: string; bpjstk_active: boolean;
  vehicles: { id: string; brand_model: string; plate_number: string; manufacture_year: number | null }[]; documents: { type: string; file_id: string; expires_on: string | null }[];
};
const DOC_LABEL: Record<string, string> = { SELFIE: 'Foto selfie', SIM: 'Foto SIM', STNK: 'Foto STNK', VEHICLE_PHOTO: 'Foto motor', KTP: 'Foto KTP' };

type Rating = { active: boolean; score: number | null; customer: number | null; performance: number | null; professional: number | null; period_days: number; counts: { rating_count: number; on_bid_days: number; completed_orders: number; reward_days: number; driver_cancelled: number; dresscode_measured_days: number; dresscode_jacket_days: number } };
type Change = { id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; categories: { code: string; label: string }[] };

/** The rating breakdown body, shared by the profile card and the popup opened from Beranda. */
function ratingBody(): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  void get<Rating>('driver/rating').then(({ data }) => {
    if (!data.active) { mount(body, h('p', { class: 'ce-muted' }, 'Penilaian sedang dinonaktifkan oleh admin.')); return; }
    if (data.score === null) { mount(body, h('p', { class: 'ce-muted' }, 'Belum ada rating. Rating mulai dihitung setelah Anda punya riwayat ON BID, order, atau absensi.')); return; }
    const row = (label: string, value: number, note: string) => h('div', { class: 'ce-stack' }, h('div', { class: 'ce-row-between' }, h('span', null, label), h('strong', null, value.toFixed(1) + ' / 5')), progressBar((value / 5) * 100, label), h('small', { class: 'ce-hint' }, note));
    mount(body,
      h('div', { class: 'ce-row-between' }, h('strong', { class: 'ce-stat-value' }, data.score.toFixed(1) + ' / 5'), h('small', null, 'Periode ' + data.period_days + ' hari terakhir')),
      row('Penilaian pelanggan', data.customer!, data.counts.rating_count ? data.counts.rating_count + ' penilaian' : 'Belum ada penilaian (netral 3.0)'),
      row('Performa', data.performance!, data.counts.on_bid_days + ' hari ON BID · ' + data.counts.completed_orders + ' order selesai · ' + data.counts.reward_days + ' hari reward'),
      row('Profesionalitas', data.professional!, (data.counts.dresscode_measured_days >= 7 ? 'Jaket: ' + data.counts.dresscode_jacket_days + ' dari ' + data.counts.dresscode_measured_days + ' hari terakhir' : 'Jaket: data belum cukup (' + data.counts.dresscode_measured_days + ' dari 7 hari foto absen)') + ', absensi lengkap, dan order tidak dibatalkan driver (' + data.counts.driver_cancelled + ' dibatalkan)'));
  }, (error: unknown) => mount(body, h('p', { class: 'ce-muted' }, error instanceof Error ? error.message : 'Rating tidak dapat dimuat.')));
  return body;
}

/** Rating shown on the same row as the driver's name (far right); tapping it opens the breakdown popup. */
function ratingChip(): HTMLElement {
  const slot = h('span', { class: 'ce-profile-rating' });
  void get<Rating>('driver/rating').then(({ data }) => {
    mount(slot, h('button', { type: 'button', class: 'ce-profile-rating-btn', 'aria-label': 'Rating saya', onClick: () => openRatingDialog() },
      icon('star', { size: 16 }), h('strong', null, data.score === null ? 'Belum dinilai' : data.score.toFixed(1))));
  }, () => undefined);
  return slot;
}

/** Same breakdown as the profile card, opened as a popup — used by Beranda's compact "x/5 rating" link so tapping it doesn't need a full page navigation. */
export function openRatingDialog(): void {
  openDialog({ title: 'Rating saya', body: ratingBody() });
}

const forChange = (data: Profile): ProfileForChange => ({ email: data.email, address_text: data.address_text, region_name: data.region_name, bank_name: data.bank_name, vehicles: data.vehicles });

/** Profile screen: data is read-only here; edits go through an admin-verified change request. */
export function renderDriverProfile(host: HTMLElement, app: AppContext): void {
  const details = h('div', { class: 'ce-stack' }, skeleton(4));
  const account = h('div', { class: 'ce-stack' });
  const dataTile = h('div', { class: 'ce-stack' });
  const settingsTile = h('div', { class: 'ce-stack' });
  // Keluar sits at the very bottom of the profile (Owner, 5 Okt 2026), after Data Driver and Pengaturan.
  mount(host, h('div', { class: 'ce-stack' }, details, h('h2', { class: 'ce-section-title' }, 'Akun dan keamanan'), account, dataTile, settingsTile, logoutButton(app)));
  // Akun dan keamanan: only security actions here. The identity card moves into Data Driver; Pengaturan sits below it.
  renderAccount(account, app, { profile: false, settingsTile: false, logout: false });

  /** Data Driver + Kendaraan + Dokumen used to be three separate cards; now one summary tile opens all of it as
   * its own full page, with "Ajukan Perubahan" at the bottom — replacing the standalone "Perubahan data" section
   * (its pending-request banner still shows here so a driver doesn't lose track of an open request). */
  function drawDataPage(data: Profile): void {
    const pendingBanner = h('div', { class: 'ce-stack' }, skeleton(1));
    void get<Change[]>('driver/profile-changes?limit=5').then(({ data: changes }) => {
      const pending = changes.find((item) => item.status === 'PENDING');
      mount(pendingBanner, pending
        ? h('div', { class: 'ce-inline-notice', role: 'status' }, 'Permintaan perubahan (' + pending.categories.map((item) => item.label).join(', ') + ') sedang diverifikasi admin.')
        : button('Ajukan Perubahan', { variant: 'primary', icon: 'sliders', full: true, onClick: () => openProfileChange(forChange(data), () => drawDataPage(data)) }));
    }, () => mount(pendingBanner, button('Ajukan Perubahan', { variant: 'primary', icon: 'sliders', full: true, onClick: () => openProfileChange(forChange(data), () => drawDataPage(data)) })));

    mount(host, h('div', { class: 'ce-stack' },
      h('div', { class: 'ce-row-between' }, button('Kembali', { variant: 'ghost', icon: 'back', onClick: () => drawMain(data) }), h('strong', null, 'Data Driver')),
      card('Data driver', keyValues([
        ['Nama', app.identity.display_name ?? '—'], ['Jenis akses', app.identity.user_type ?? '—'],
        ['Peran', app.identity.roles.map((grant) => grant.role).join(', ') || '—'], ['Status akun', app.identity.status === 'ACTIVE' ? 'Aktif' : (app.identity.status ?? '—')],
        ['WhatsApp', data.whatsapp_number], ['Email', data.email ?? '—'], ['Wilayah', data.region_name ?? '—'], ['Alamat', data.address_text ?? '—'],
        ['Bergabung', dateOnly(data.joined_at)], ['BPJS Ketenagakerjaan', data.bpjstk_active ? 'Aktif' : 'Tidak aktif'],
        ['Rekening', data.bank_name ? data.bank_name + ' ' + (data.bank_account_masked ?? '') : '—'],
      ])),
      card('Kendaraan', keyValues(data.vehicles.map((vehicle) => [vehicle.plate_number, vehicle.brand_model + (vehicle.manufacture_year ? ' (' + vehicle.manufacture_year + ')' : '')] as const))),
      card('Dokumen', [
        keyValues(data.documents.filter((doc) => doc.expires_on).map((doc) => [(DOC_LABEL[doc.type] ?? doc.type) + ' berlaku sampai', dateOnly(doc.expires_on)] as const)),
        h('div', { class: 'ce-doc-grid' }, data.documents.map((doc) => authImage(doc.file_id, DOC_LABEL[doc.type] ?? doc.type))),
        h('p', { class: 'ce-muted' }, icon('shield', { size: 14 }), ' Perubahan data dan dokumen diverifikasi admin Cak Ed sebelum berlaku.'),
      ]),
      pendingBanner));
  }

  function drawMain(data: Profile): void {
    const initials = data.full_name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('');
    const selfie = data.documents.find((doc) => doc.type === 'SELFIE');
    mount(details,
      h('section', { class: 'ce-profile-head' },
        avatarImage(selfie?.file_id, initials),
        h('div', { class: 'ce-profile-text' }, h('h1', { class: 'ce-page-title' }, data.full_name), h('small', null, data.driver_code + ' · ' + data.area_name),
          h('div', { class: 'ce-badges' }, badge(data.status === 'ACTIVE' ? 'Akun aktif' : data.status === 'TRAINING' ? 'Training' : data.status, data.status === 'ACTIVE' ? 'success' : data.status === 'TRAINING' ? 'info' : 'warning'), badge(data.verification_status === 'VERIFIED' ? 'Terverifikasi' : data.verification_status, data.verification_status === 'VERIFIED' ? 'success' : 'warning', 'shield'))), ratingChip()),
    );
    mount(dataTile, h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => drawDataPage(data) },
      h('div', null, h('strong', null, 'Data Driver'), h('small', null, 'Data pribadi, kendaraan, dan dokumen')),
      icon('chevron', { size: 18 })));
    mount(settingsTile, h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => renderAccountSettings(host, app, () => drawMain(data)) },
      h('div', null, h('strong', null, 'Pengaturan'), h('small', null, 'Notifikasi, login, sesi, dan perangkat')),
      icon('chevron', { size: 18 })));
    // Keluar stays at the very bottom here too: this redraw replaces the first render (fixed 6 Okt 2026).
    mount(host, h('div', { class: 'ce-stack' }, details, h('h2', { class: 'ce-section-title' }, 'Akun dan keamanan'), account, dataTile, settingsTile, logoutButton(app)));
  }

  void (async () => {
    try {
      const { data } = await get<Profile>('driver/profile');
      drawMain(data);
    } catch (error) {
      mount(details, errorState(error instanceof Error ? error.message : 'Profil tidak dapat dimuat.', () => renderDriverProfile(host, app)), button('Muat ulang', { onClick: () => renderDriverProfile(host, app) }));
    }
  })();
}
