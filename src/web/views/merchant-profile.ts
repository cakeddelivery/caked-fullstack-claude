import type { AppContext } from '../session.js';
import { ApiError, get, patch, post } from '../ui/api.js';
import { badge, button, card, errorState, field, formDialog, keyValues, openDialog, skeleton, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { compressImage } from '../ui/files.js';
import { icon } from '../ui/icons.js';
import { installApp, isInstalledApp } from '../ui/install-app.js';
import { openStoreCatalogDialog } from '../ui/store-catalog.js';

type Area = { id: string; name: string; status: string };
type Profile = {
  id: string; name: string; slug: string; merchant_type: 'FOOD' | 'SHOP'; contact_reference: string | null; status: 'ACTIVE' | 'INACTIVE'; verification_status: 'PENDING' | 'VERIFIED' | 'REJECTED'; area_id: string;
  rating_summary: { average: number; count: number }; balance_amount: number;
  logo_url: string | null; cover_url: string | null;
};
type FinanceSummary = { days: number; order_count: number; gross_sales: number; admin_fee_total: number; net_amount: number };
type SettlementEntry = { id: string; kind: 'AUTO' | 'MANUAL_ADJUSTMENT'; period_start: string | null; period_end: string | null; order_count: number; gross_sales: number; admin_fee_total: number; net_amount: number; note: string | null; created_at: string };

const TYPE_LABEL: Record<Profile['merchant_type'], string> = { FOOD: 'Resto / Warung (Ed Food)', SHOP: 'Toko (Ed Shop)' };
const VERIFICATION_TONE = { PENDING: 'warning', VERIFIED: 'success', REJECTED: 'danger' } as const;
const VERIFICATION_LABEL = { PENDING: 'Menunggu Verifikasi', VERIFIED: 'Terverifikasi', REJECTED: 'Ditolak' } as const;

function openEditProfile(profile: Profile, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama Usaha', required: true, maxlength: 120, value: profile.name, capitalize: true });
  const contact = field({ name: 'contact_reference', label: 'Nomor WhatsApp Usaha', maxlength: 160, value: profile.contact_reference ?? '', hint: 'Ditampilkan Ke Tim Cak Ed Untuk Koordinasi, Bukan Ke Pelanggan.' });
  formDialog({
    title: 'Ubah Profil Usaha', fields: [name, contact], submitLabel: 'Simpan', successMessage: 'Profil Usaha Diperbarui.',
    onSubmit: async () => { await patch('merchant/profile', { name: name.value(), contact_reference: contact.value() || undefined }); onSaved(); },
  });
}

/** Logo + foto depan merchant: satu picker per foto, compressed then posted as base64 (same pipeline as banners/variants). */
export function photoPicker(label: string): { root: HTMLElement; value: () => string } {
  let data = '';
  const input = h('input', { type: 'file', accept: 'image/jpeg,image/png', 'aria-label': label });
  const preview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau ' + label, hidden: true });
  input.addEventListener('change', () => {
    const file = input.files?.[0]; data = ''; preview.hidden = true;
    if (!file) return;
    void compressImage(file, 1280, 420_000).then((dataUrl) => { data = dataUrl; preview.src = dataUrl; preview.hidden = false; }, (error: unknown) => { input.value = ''; toast(error instanceof Error ? error.message : 'Foto Tidak Dapat Diproses.', 'error'); });
  });
  return { root: h('div', { class: 'ce-field' }, h('label', null, label), input, preview), value: () => data };
}

function openPhotoDialog(profile: Profile, onSaved: () => void): void {
  const logo = photoPicker('Logo Usaha (Tampil Sebagai Avatar Di Marketplace)');
  const front = photoPicker('Foto Tampak Depan Outlet (Tampil Sebagai Sampul Toko)' + (profile.cover_url ? '' : ' · Wajib'));
  const submit = button('Simpan Foto', { variant: 'primary', icon: 'check', full: true });
  const dialog = openDialog({
    title: 'Foto Usaha', variant: 'sheet',
    body: [
      h('p', { class: 'ce-muted' }, profile.cover_url ? 'Unggah Logo Dan/Atau Foto Depan Outlet. Keduanya Ditampilkan Ke Pelanggan Di Marketplace.' : 'Foto Tampak Depan Outlet Wajib Diunggah Sebelum Toko Dipakai. Logo Boleh Menyusul.'),
      logo.root, front.root,
    ],
    footer: submit,
  });
  submit.addEventListener('click', () => {
    void withBusy(submit, async () => {
      const payload: { logo?: string; front_photo?: string } = {};
      if (logo.value()) payload.logo = logo.value();
      if (front.value()) payload.front_photo = front.value();
      if (!profile.cover_url && !payload.front_photo) { toast('Foto Tampak Depan Outlet Wajib Diunggah.', 'error'); return; }
      if (!payload.logo && !payload.front_photo) { toast('Unggah Setidaknya Logo Atau Foto Depan.', 'error'); return; }
      await patch('merchant/profile/photos', payload);
      dialog.close(); toast('Foto Usaha Disimpan.', 'success'); onSaved();
    }, (error: unknown) => toast(error instanceof Error ? error.message : 'Foto Tidak Dapat Disimpan.', 'error'));
  });
}

/** Sales report only (AC-MER-007) — no payout/settlement engine yet, so this never claims money has actually
 * moved. "Biaya admin" is what Cak Ed keeps from every completed order; "Pendapatan bersih" is an estimate. */
function financeSummaryCard(): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(2));
  void get<FinanceSummary>('merchant/finance-summary?days=30').then(
    ({ data }) => mount(body, keyValues([
      ['Order Selesai (30 Hari)', String(data.order_count)], ['Total Penjualan', rupiah(data.gross_sales)],
      ['Biaya Admin', '− ' + rupiah(data.admin_fee_total)], ['Perkiraan Pendapatan Bersih', rupiah(data.net_amount)],
    ])),
    (error: unknown) => mount(body, errorState(error instanceof Error ? error.message : 'Ringkasan Tidak Dapat Dimuat.')),
  );
  return card(null, body);
}

const stars = (average: number): string => '★'.repeat(Math.round(average)) + '☆'.repeat(5 - Math.round(average));
const SETTLEMENT_LABEL = { AUTO: 'Tagihan Mingguan', MANUAL_ADJUSTMENT: 'Koreksi Admin Keuangan' } as const;

/** Weekly billing history + running balance (Owner decision, 27 Sep 2026) — AUTO rows are the actual weekly bill,
 * MANUAL_ADJUSTMENT rows are Admin Keuangan corrections, both on one timeline so the balance is never a mystery. */
function settlementCard(): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(2));
  void get<{ balance_amount: number; entries: SettlementEntry[] }>('merchant/settlements?limit=10').then(
    ({ data }) => mount(body,
      keyValues([['Saldo Berjalan', rupiah(data.balance_amount)]]),
      data.entries.length ? h('div', { class: 'ce-list' }, data.entries.map((row) => h('article', { class: 'ce-list-item' },
        h('div', null, h('strong', null, SETTLEMENT_LABEL[row.kind]), h('small', null, row.period_start && row.period_end ? dateTime(row.period_start) + ' – ' + dateTime(row.period_end) : (row.note ?? '—')), h('small', null, dateTime(row.created_at))),
        h('strong', { class: 'ce-money' }, (row.net_amount >= 0 ? '+ ' : '− ') + rupiah(Math.abs(row.net_amount)))))) : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Riwayat Tagihan.'),
    ),
    (error: unknown) => mount(body, errorState(error instanceof Error ? error.message : 'Riwayat Tidak Dapat Dimuat.')),
  );
  return card(null, body);
}

const initials = (name: string): string => name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('');

function menuRow(label: string, onClick: () => void): HTMLElement {
  return h('button', { type: 'button', class: 'ce-mh-row', onClick }, h('span', null, label), icon('chevron', { size: 18 }));
}

/** One flat list: every merchant menu is one tap from "Saya", with no group headings to hunt through. */
function menuList(rows: HTMLElement[]): HTMLElement {
  return h('section', { class: 'ce-mh-group ce-mh-menu' }, ...rows);
}

/** "Saya": profil usaha, performa (rating + saldo berjalan), keuangan, dan pintu ke Toko (profil, foto, cabang, banner). */
function drawMe(host: HTMLElement, app: AppContext, profile: Profile, reload: () => void): void {
  const logo = profile.logo_url ? h('img', { class: 'ce-store-logo-img', src: profile.logo_url, alt: 'Logo Usaha' }) : h('span', { class: 'ce-store-logo-initials' }, initials(profile.name));
  const rating = profile.rating_summary;
  mount(host, h('div', { class: 'ce-stack' },
    h('section', { class: 'ce-mh-profile' },
      h('div', { class: 'ce-store-logo ce-store-logo-lg' }, logo),
      h('div', null, h('strong', null, profile.name), h('small', null, TYPE_LABEL[profile.merchant_type]),
        badge(VERIFICATION_LABEL[profile.verification_status], VERIFICATION_TONE[profile.verification_status]))),
    h('div', { class: 'ce-mh-tiles' },
      h('div', { class: 'ce-mh-tile' }, h('small', null, 'Rating'), h('strong', null, rating.count > 0 ? rating.average.toFixed(1).replace('.', ',') + ' / 5,0' : 'Belum Ada'), h('small', null, rating.count > 0 ? stars(rating.average) + ' · ' + rating.count + ' penilaian' : 'Menunggu Penilaian Pertama')),
      h('div', { class: 'ce-mh-tile' }, h('small', null, 'Saldo Berjalan'), h('strong', null, rupiah(profile.balance_amount)), h('small', null, profile.status === 'ACTIVE' ? 'Usaha Aktif' : 'Usaha Nonaktif'))),
    profile.cover_url ? null : h('section', { class: 'ce-inline-notice ce-notice-action', role: 'alert' },
      h('strong', null, 'Foto Tampak Depan Outlet Wajib Diisi'),
      h('p', { class: 'ce-desc-hide' }, 'Pelanggan Perlu Melihat Tampak Depan Outlet Anda. Unggah Sekarang Agar Toko Tampil Lengkap.'),
      button('Unggah Foto Depan', { size: 'sm', variant: 'primary', icon: 'camera', onClick: () => openPhotoDialog(profile, reload) })),
    menuList([
      menuRow('Ringkasan Penjualan', () => { window.location.hash = '/ringkasan'; }),
      menuRow('Tagihan Mingguan', () => { window.location.hash = '/tagihan'; }),
      menuRow('Profil Usaha', () => openEditProfile(profile, reload)),
      menuRow('Foto Usaha', () => openPhotoDialog(profile, reload)),
      menuRow('Cabang Dan Jadwal', () => { window.location.hash = '/cabang'; }),
      menuRow('Banner Iklan', () => { window.location.hash = '/banner'; }),
      menuRow('Katalog Dan QR Toko', () => openStoreCatalogDialog(profile)),
      menuRow('Panduan Dan FAQ', () => { window.location.hash = '/panduan'; }),
      ...(isInstalledApp() ? [] : [menuRow('Pasang Aplikasi Cak Ed Merchant', () => { void installApp(); })]),
    ]),
    button('Keluar', { variant: 'ghost', icon: 'logout', onClick: () => { void app.logout(); } }),
  ));
}

function drawCreateForm(host: HTMLElement, areas: Area[], reload: () => void): void {
  const name = field({ name: 'name', label: 'Nama Usaha', required: true, maxlength: 120, capitalize: true, placeholder: 'Mis. Warung Bu Ani' });
  const type = field({ name: 'merchant_type', label: 'Jenis Usaha', required: true, buttons: true, options: [{ value: 'FOOD', label: 'Resto / Warung' }, { value: 'SHOP', label: 'Toko' }], value: 'FOOD' });
  const area = field({ name: 'area_id', label: 'Area Operasional', required: true, options: areas.map((item) => ({ value: item.id, label: item.name })) });
  const address = field({ name: 'address', label: 'Alamat Usaha', required: true, multiline: true, maxlength: 500, capitalize: true, hint: 'Lokasi Utama Usaha Anda. Kalau Punya Lebih Dari Satu Lokasi, Cabang Tambahan Bisa Diatur Belakangan.' });
  const contact = field({ name: 'contact_reference', label: 'Nomor WhatsApp Usaha', maxlength: 160, hint: 'Untuk Koordinasi Dengan Tim Cak Ed.' });
  const frontPhoto = photoPicker('Foto Tampak Depan Outlet (Wajib)');
  const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const fields: Field[] = [name, type, area, address, contact];
  const submit = button('Buat Profil Usaha', { variant: 'primary', large: true, icon: 'check' });
  submit.type = 'submit';
  const form = h('form', { class: 'ce-form', novalidate: true }, summary, name.root, type.root, area.root, address.root, contact.root, frontPhoto.root, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    for (const item of fields) item.setError(null);
    summary.hidden = true;
    const missing = fields.filter((item) => item.input.required && item.value() === '');
    if (missing.length) { for (const item of missing) item.setError('Wajib Diisi.'); summary.hidden = false; summary.textContent = 'Lengkapi Isian Wajib.'; return; }
    if (!frontPhoto.value()) { summary.hidden = false; summary.textContent = 'Foto Tampak Depan Outlet Wajib Diunggah.'; return; }
    void withBusy(submit, async () => {
      await post('merchant/profile', { name: name.value(), merchant_type: type.value(), area_id: area.value(), address: address.value(), contact_reference: contact.value() || undefined });
      await patch('merchant/profile/photos', { front_photo: frontPhoto.value() });
      reload();
    }, (error) => { summary.hidden = false; summary.textContent = error.message; });
  });
  mount(host, h('div', { class: 'ce-stack' },
    h('h1', { class: 'ce-page-title' }, 'Lengkapi Profil Usaha'),
    card('Profil Belum Dibuat', [h('p', { class: 'ce-muted ce-keep' }, 'Isi Profil Usaha Anda Dulu Sebelum Mengelola Produk.'), form]),
  ));
}

async function loadProfile(host: HTMLElement, draw: (profile: Profile, reload: () => void) => void): Promise<void> {
  mount(host, h('div', { class: 'ce-stack' }, skeleton(4)));
  const load = async (): Promise<void> => {
    try {
      const { data } = await get<Profile>('merchant/profile');
      draw(data, () => { void load(); });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'FORBIDDEN' && error.message.includes('belum terdaftar')) {
        try {
          const { data: areas } = await get<Area[]>('admin/areas');
          drawCreateForm(host, areas.filter((area) => area.status === 'ACTIVE'), () => { void load(); });
        } catch (areaError) { mount(host, errorState(areaError instanceof Error ? areaError.message : 'Data Area Tidak Dapat Dimuat.', () => { void load(); })); }
        return;
      }
      mount(host, errorState(error instanceof Error ? error.message : 'Profil Tidak Dapat Dimuat.', () => { void load(); }));
    }
  };
  await load();
}

export function renderMerchantMe(host: HTMLElement, app: AppContext): void {
  void loadProfile(host, (profile, reload) => drawMe(host, app, profile, reload));
}

export function renderMerchantSales(host: HTMLElement): void {
  mount(host, h('div', { class: 'ce-stack' }, financeSummaryCard()));
}

export function renderMerchantBills(host: HTMLElement): void {
  mount(host, h('div', { class: 'ce-stack' }, settlementCard()));
}
