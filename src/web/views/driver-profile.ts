import type { AppContext } from '../session.js';
import { get } from '../ui/api.js';
import { badge, button, card, errorState, keyValues, openDialog, progressBar, skeleton } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateOnly } from '../ui/format.js';
import { icon } from '../ui/icons.js';
import { renderAccount } from './account.js';
import { changeRequestsCard } from './driver-profile-change.js';

type Profile = {
  id: string; driver_code: string; full_name: string; whatsapp_number: string; email: string | null; area_name: string; status: string; verification_status: string;
  region_name: string | null; address_text: string | null; bank_name: string | null; bank_account_masked: string | null; joined_at: string; bpjstk_active: boolean;
  vehicles: { id: string; brand_model: string; plate_number: string; manufacture_year: number | null }[]; documents: { type: string; file_id: string; expires_on: string | null }[];
};
const DOC_LABEL: Record<string, string> = { SELFIE: 'Foto selfie', SIM: 'Foto SIM', STNK: 'Foto STNK', VEHICLE_PHOTO: 'Foto motor', KTP: 'Foto KTP' };

type Rating = { active: boolean; score: number; customer: number; performance: number; professional: number; period_days: number; counts: { rating_count: number; on_bid_days: number; completed_orders: number; reward_days: number; driver_cancelled: number } };

/** The rating breakdown body, shared by the profile card and the popup opened from Beranda. */
function ratingBody(): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  void get<Rating>('driver/rating').then(({ data }) => {
    if (!data.active) { mount(body, h('p', { class: 'ce-muted' }, 'Penilaian sedang dinonaktifkan oleh admin.')); return; }
    const row = (label: string, value: number, note: string) => h('div', { class: 'ce-stack' }, h('div', { class: 'ce-row-between' }, h('span', null, label), h('strong', null, value.toFixed(1) + ' / 5')), progressBar((value / 5) * 100, label), h('small', { class: 'ce-hint' }, note));
    mount(body,
      h('div', { class: 'ce-row-between' }, h('strong', { class: 'ce-stat-value' }, data.score.toFixed(1) + ' / 5'), h('small', null, 'Periode ' + data.period_days + ' hari terakhir')),
      row('Penilaian pelanggan', data.customer, data.counts.rating_count ? data.counts.rating_count + ' penilaian' : 'Belum ada penilaian (netral 3.0)'),
      row('Performa', data.performance, data.counts.on_bid_days + ' hari ON BID · ' + data.counts.completed_orders + ' order selesai · ' + data.counts.reward_days + ' hari reward'),
      row('Profesionalitas', data.professional, 'Absensi lengkap dan order tidak dibatalkan driver (' + data.counts.driver_cancelled + ' dibatalkan)'));
  }, (error: unknown) => mount(body, h('p', { class: 'ce-muted' }, error instanceof Error ? error.message : 'Rating tidak dapat dimuat.')));
  return body;
}

/** Composite score ("Rating 3 Poin"): customer feedback, performance and professionalism over the configured period. */
function ratingCard(): HTMLElement {
  return card('Rating saya', ratingBody(), { collapsible: true });
}

/** Same breakdown as the profile card, opened as a popup — used by Beranda's compact "x/5 rating" link so tapping it doesn't need a full page navigation. */
export function openRatingDialog(): void {
  openDialog({ title: 'Rating saya', body: ratingBody() });
}

/** Profile screen: data is read-only here; edits go through an admin-verified change request. */
export function renderDriverProfile(host: HTMLElement, app: AppContext): void {
  const details = h('div', { class: 'ce-stack' }, skeleton(4));
  const account = h('div', { class: 'ce-stack' });
  mount(host, h('div', { class: 'ce-stack' }, details, h('h2', { class: 'ce-section-title' }, 'Akun dan keamanan'), account));
  renderAccount(account, app);

  void (async () => {
    try {
      const { data } = await get<Profile>('driver/profile');
      const initials = data.full_name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('');
      mount(details,
        h('section', { class: 'ce-profile-head' },
          h('span', { class: 'ce-avatar', 'aria-hidden': 'true' }, initials),
          h('div', null, h('h1', { class: 'ce-page-title' }, data.full_name), h('small', null, data.driver_code + ' · ' + data.area_name),
            h('div', { class: 'ce-badges' }, badge(data.status === 'ACTIVE' ? 'Akun aktif' : data.status, data.status === 'ACTIVE' ? 'success' : 'warning'), badge(data.verification_status === 'VERIFIED' ? 'Terverifikasi' : data.verification_status, data.verification_status === 'VERIFIED' ? 'success' : 'warning', 'shield')))),
        card('Data driver', keyValues([
          ['WhatsApp', data.whatsapp_number], ['Email', data.email ?? '—'], ['Wilayah', data.region_name ?? '—'], ['Alamat', data.address_text ?? '—'],
          ['Bergabung', dateOnly(data.joined_at)], ['BPJS Ketenagakerjaan', data.bpjstk_active ? 'Aktif' : 'Tidak aktif'],
          ['Rekening', data.bank_name ? data.bank_name + ' ' + (data.bank_account_masked ?? '') : '—'],
        ]), { collapsible: true, open: true }),
        card('Kendaraan', keyValues(data.vehicles.map((vehicle) => [vehicle.plate_number, vehicle.brand_model + (vehicle.manufacture_year ? ' (' + vehicle.manufacture_year + ')' : '')] as const)), { collapsible: true }),
        card('Dokumen', [
          keyValues(data.documents.filter((doc) => doc.expires_on).map((doc) => [(DOC_LABEL[doc.type] ?? doc.type) + ' berlaku sampai', dateOnly(doc.expires_on)] as const)),
          h('div', { class: 'ce-doc-grid' }, data.documents.map((doc) => authImage(doc.file_id, DOC_LABEL[doc.type] ?? doc.type))),
          h('p', { class: 'ce-muted' }, icon('shield', { size: 14 }), ' Perubahan data dan dokumen diverifikasi admin Cak Ed sebelum berlaku.'),
        ], { collapsible: true }),
        changeRequestsCard(data, () => renderDriverProfile(host, app)),
        ratingCard(),
      );
    } catch (error) {
      mount(details, errorState(error instanceof Error ? error.message : 'Profil tidak dapat dimuat.', () => renderDriverProfile(host, app)), button('Muat ulang', { onClick: () => renderDriverProfile(host, app) }));
    }
  })();
}
