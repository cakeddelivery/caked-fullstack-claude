import type { AppContext } from '../session.js';
import { ApiError, get, patch, post } from '../ui/api.js';
import { badge, button, card, errorState, field, formDialog, keyValues, openDialog, skeleton, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { compressImage } from '../ui/files.js';
import { icon } from '../ui/icons.js';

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
const VERIFICATION_LABEL = { PENDING: 'Menunggu verifikasi', VERIFIED: 'Terverifikasi', REJECTED: 'Ditolak' } as const;

function openEditProfile(profile: Profile, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama usaha', required: true, maxlength: 120, value: profile.name, capitalize: true });
  const contact = field({ name: 'contact_reference', label: 'Nomor WhatsApp usaha', maxlength: 160, value: profile.contact_reference ?? '', hint: 'Ditampilkan ke tim Cak Ed untuk koordinasi, bukan ke pelanggan.' });
  formDialog({
    title: 'Ubah profil usaha', fields: [name, contact], submitLabel: 'Simpan', successMessage: 'Profil usaha diperbarui.',
    onSubmit: async () => { await patch('merchant/profile', { name: name.value(), contact_reference: contact.value() || undefined }); onSaved(); },
  });
}

/** Logo + foto depan merchant: satu picker per foto, compressed then posted as base64 (same pipeline as banners/variants). */
function photoPicker(label: string): { root: HTMLElement; value: () => string } {
  let data = '';
  const input = h('input', { type: 'file', accept: 'image/jpeg,image/png' });
  const preview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau ' + label, hidden: true });
  input.addEventListener('change', () => {
    const file = input.files?.[0]; data = ''; preview.hidden = true;
    if (!file) return;
    void compressImage(file, 1280, 420_000).then((dataUrl) => { data = dataUrl; preview.src = dataUrl; preview.hidden = false; }, (error: unknown) => { input.value = ''; toast(error instanceof Error ? error.message : 'Foto tidak dapat diproses.', 'error'); });
  });
  return { root: h('div', { class: 'ce-field' }, h('label', null, label), input, preview), value: () => data };
}

function openPhotoDialog(profile: Profile, onSaved: () => void): void {
  const logo = photoPicker('Logo usaha (tampil sebagai avatar di Marketplace)');
  const front = photoPicker('Foto depan outlet (tampil sebagai sampul toko)');
  const submit = button('Simpan foto', { variant: 'primary', icon: 'check', full: true });
  const dialog = openDialog({
    title: 'Foto usaha', variant: 'sheet',
    body: [
      h('p', { class: 'ce-muted' }, 'Unggah logo dan/atau foto depan outlet. Keduanya ditampilkan ke pelanggan di Marketplace.'),
      logo.root, front.root,
    ],
    footer: submit,
  });
  submit.addEventListener('click', () => {
    void withBusy(submit, async () => {
      const payload: { logo?: string; front_photo?: string } = {};
      if (logo.value()) payload.logo = logo.value();
      if (front.value()) payload.front_photo = front.value();
      if (!payload.logo && !payload.front_photo) { toast('Unggah setidaknya logo atau foto depan.', 'error'); return; }
      await patch('merchant/profile/photos', payload);
      dialog.close(); toast('Foto usaha disimpan.', 'success'); onSaved();
    }, (error: unknown) => toast(error instanceof Error ? error.message : 'Foto tidak dapat disimpan.', 'error'));
  });
}

/** Sales report only (AC-MER-007) — no payout/settlement engine yet, so this never claims money has actually
 * moved. "Biaya admin" is what Cak Ed keeps from every completed order; "Pendapatan bersih" is an estimate. */
function financeSummaryCard(): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(2));
  void get<FinanceSummary>('merchant/finance-summary?days=30').then(
    ({ data }) => mount(body, keyValues([
      ['Order selesai (30 hari)', String(data.order_count)], ['Total penjualan', rupiah(data.gross_sales)],
      ['Biaya admin', '− ' + rupiah(data.admin_fee_total)], ['Perkiraan pendapatan bersih', rupiah(data.net_amount)],
    ])),
    (error: unknown) => mount(body, errorState(error instanceof Error ? error.message : 'Ringkasan tidak dapat dimuat.')),
  );
  return card('Ringkasan Penjualan', body);
}

const stars = (average: number): string => '★'.repeat(Math.round(average)) + '☆'.repeat(5 - Math.round(average));
const SETTLEMENT_LABEL = { AUTO: 'Tagihan mingguan', MANUAL_ADJUSTMENT: 'Koreksi Admin Keuangan' } as const;

/** Weekly billing history + running balance (Owner decision, 27 Sep 2026) — AUTO rows are the actual weekly bill,
 * MANUAL_ADJUSTMENT rows are Admin Keuangan corrections, both on one timeline so the balance is never a mystery. */
function settlementCard(): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(2));
  void get<{ balance_amount: number; entries: SettlementEntry[] }>('merchant/settlements?limit=10').then(
    ({ data }) => mount(body,
      keyValues([['Saldo berjalan', rupiah(data.balance_amount)]]),
      data.entries.length ? h('div', { class: 'ce-list' }, data.entries.map((row) => h('article', { class: 'ce-list-item' },
        h('div', null, h('strong', null, SETTLEMENT_LABEL[row.kind]), h('small', null, row.period_start && row.period_end ? dateTime(row.period_start) + ' – ' + dateTime(row.period_end) : (row.note ?? '—')), h('small', null, dateTime(row.created_at))),
        h('strong', { class: 'ce-money' }, (row.net_amount >= 0 ? '+ ' : '− ') + rupiah(Math.abs(row.net_amount)))))) : h('p', { class: 'ce-muted' }, 'Belum ada riwayat tagihan.'),
    ),
    (error: unknown) => mount(body, errorState(error instanceof Error ? error.message : 'Riwayat tidak dapat dimuat.')),
  );
  return card('Tagihan Mingguan', body);
}

const initials = (name: string): string => name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('');

function menuRow(label: string, onClick: () => void): HTMLElement {
  return h('button', { type: 'button', class: 'ce-mh-row', onClick }, h('span', null, label), icon('chevron', { size: 18 }));
}

function menuGroup(title: string, rows: HTMLElement[]): HTMLElement {
  return h('section', { class: 'ce-mh-group' }, h('h2', null, title), ...rows);
}

/** "Saya": profil usaha, performa (rating + saldo berjalan), keuangan, dan pintu ke Toko (profil, foto, cabang, banner). */
function drawMe(host: HTMLElement, app: AppContext, profile: Profile, reload: () => void): void {
  const logo = profile.logo_url ? h('img', { class: 'ce-store-logo-img', src: profile.logo_url, alt: 'Logo usaha' }) : h('span', { class: 'ce-store-logo-initials' }, initials(profile.name));
  const rating = profile.rating_summary;
  mount(host, h('div', { class: 'ce-stack' },
    h('section', { class: 'ce-mh-profile' },
      h('div', { class: 'ce-store-logo ce-store-logo-lg' }, logo),
      h('div', null, h('strong', null, profile.name), h('small', null, TYPE_LABEL[profile.merchant_type])),
      badge(VERIFICATION_LABEL[profile.verification_status], VERIFICATION_TONE[profile.verification_status])),
    h('section', { class: 'ce-mh-group' }, h('h2', null, 'Data Performa Toko'),
      h('div', { class: 'ce-mh-tiles' },
        h('div', { class: 'ce-mh-tile' }, h('small', null, 'Rating'), h('strong', null, rating.count > 0 ? rating.average.toFixed(1).replace('.', ',') + ' / 5,0' : 'Belum ada'), h('small', null, rating.count > 0 ? stars(rating.average) + ' · ' + rating.count + ' penilaian' : 'Menunggu penilaian pertama')),
        h('div', { class: 'ce-mh-tile' }, h('small', null, 'Saldo berjalan'), h('strong', null, rupiah(profile.balance_amount)), h('small', null, profile.status === 'ACTIVE' ? 'Usaha aktif' : 'Usaha nonaktif')))),
    menuGroup('Keuangan', [menuRow('Ringkasan Penjualan', () => { window.location.hash = '/ringkasan'; }), menuRow('Tagihan Mingguan', () => { window.location.hash = '/tagihan'; })]),
    menuGroup('Toko', [
      menuRow('Profil Usaha', () => openEditProfile(profile, reload)),
      menuRow('Foto Usaha', () => openPhotoDialog(profile, reload)),
      menuRow('Cabang dan jadwal', () => { window.location.hash = '/cabang'; }),
      menuRow('Banner Iklan', () => { window.location.hash = '/banner'; }),
    ]),
    button('Keluar', { variant: 'ghost', icon: 'logout', onClick: () => { void app.logout(); } }),
  ));
}

function drawCreateForm(host: HTMLElement, areas: Area[], reload: () => void): void {
  const name = field({ name: 'name', label: 'Nama usaha', required: true, maxlength: 120, capitalize: true, placeholder: 'Mis. Warung Bu Ani' });
  const type = field({ name: 'merchant_type', label: 'Jenis usaha', required: true, buttons: true, options: [{ value: 'FOOD', label: 'Resto / Warung' }, { value: 'SHOP', label: 'Toko' }], value: 'FOOD' });
  const area = field({ name: 'area_id', label: 'Area operasional', required: true, options: areas.map((item) => ({ value: item.id, label: item.name })) });
  const address = field({ name: 'address', label: 'Alamat usaha', required: true, multiline: true, maxlength: 500, capitalize: true, hint: 'Lokasi utama usaha Anda. Kalau punya lebih dari satu lokasi, cabang tambahan bisa diatur belakangan.' });
  const contact = field({ name: 'contact_reference', label: 'Nomor WhatsApp usaha', maxlength: 160, hint: 'Untuk koordinasi dengan tim Cak Ed.' });
  const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const fields: Field[] = [name, type, area, address, contact];
  const submit = button('Buat Profil Usaha', { variant: 'primary', large: true, icon: 'check' });
  submit.type = 'submit';
  const form = h('form', { class: 'ce-form', novalidate: true }, summary, name.root, type.root, area.root, address.root, contact.root, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    for (const item of fields) item.setError(null);
    summary.hidden = true;
    const missing = fields.filter((item) => item.input.required && item.value() === '');
    if (missing.length) { for (const item of missing) item.setError('Wajib diisi.'); summary.hidden = false; summary.textContent = 'Lengkapi isian wajib.'; return; }
    void withBusy(submit, async () => {
      await post('merchant/profile', { name: name.value(), merchant_type: type.value(), area_id: area.value(), address: address.value(), contact_reference: contact.value() || undefined });
      reload();
    }, (error) => { summary.hidden = false; summary.textContent = error.message; });
  });
  mount(host, h('div', { class: 'ce-stack' },
    h('h1', { class: 'ce-page-title' }, 'Lengkapi Profil Usaha'),
    card('Profil belum dibuat', [h('p', { class: 'ce-muted' }, 'Isi profil usaha Anda dulu sebelum mengelola produk.'), form]),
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
        } catch (areaError) { mount(host, errorState(areaError instanceof Error ? areaError.message : 'Data area tidak dapat dimuat.', () => { void load(); })); }
        return;
      }
      mount(host, errorState(error instanceof Error ? error.message : 'Profil tidak dapat dimuat.', () => { void load(); }));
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
