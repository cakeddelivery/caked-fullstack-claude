import { get, post } from '../ui/api.js';
import { button, card, field, showIssues, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { locationPicker, type LocationPickerField } from '../ui/location-picker.js';
import { attachRegionCombobox, findRegion, type RegionOption } from '../ui/region-combobox.js';
import { brandHeader } from './login.js';
import { portalLinkButton } from './portal-link.js';
import { applyValues, clearDraft, collectValues, loadDraft, saveDraft } from '../ui/drafts.js';
import { dropPhoto, loadPhoto, photoField, REGISTER_DRAFT_TTL_MS, type PhotoField } from './register.js';

const TYPES = [{ value: 'FOOD', label: 'Makanan Dan Minuman (Ed Food)' }, { value: 'SHOP', label: 'Toko Dan Belanja (Ed Shop)' }] as const;
type Category = { id: string; name: string };
type MapConfig = { style_url: string; attribution: string } | null;

/** Public Merchant registration: the applicant is a new login identity, so WhatsApp and email must not belong to any existing account.
 * Owner decisions (5 Okt 2026): logo and front photo are required; the category is picked from the master list for the chosen type;
 * the outlet's pin is set on a map starting at the phone's location. */
export function renderRegisterMerchant(root: HTMLElement, options: { onBack: () => void; backLabel?: string }): void {
  const idempotencyKey = crypto.randomUUID();
  const text = {
    owner_name: field({ name: 'owner_name', label: 'Nama Pemilik', required: true, autocomplete: 'name', maxlength: 120, capitalize: true }),
    whatsapp_number: field({ name: 'whatsapp_number', label: 'Nomor WhatsApp', type: 'tel', required: true, autocomplete: 'tel', inputmode: 'tel', placeholder: 'Contoh: 081234567890', hint: 'Dihubungi Admin Cak Ed. Harus Nomor Yang Belum Dipakai Akun Lain, Termasuk Akun Driver.' }),
    email: field({ name: 'email', label: 'Email Akun Google', type: 'email', required: true, autocomplete: 'email', maxlength: 160, hint: 'Dipakai Untuk Masuk Dengan Google. Harus Email Yang Belum Dipakai Akun Lain, Termasuk Akun Driver.' }),
    outlet_name: field({ name: 'outlet_name', label: 'Nama Outlet', required: true, maxlength: 120, capitalize: true, hint: 'Setiap Outlet Punya Pendaftaran Sendiri Dengan Nama Berbeda.' }),
    merchant_type: field({ name: 'merchant_type', label: 'Jenis Usaha', required: true, buttons: true, options: TYPES }),
    address_text: field({ name: 'address_text', label: 'Alamat Outlet', required: true, multiline: true, maxlength: 500, capitalize: true }),
    region_name: field({ name: 'region_name', label: 'Desa/Kelurahan', required: true, maxlength: 120, placeholder: 'Ketik Huruf Pertama, Lalu Pilih Dari Daftar', capitalize: true }),
    contact_reference: field({ name: 'contact_reference', label: 'Kontak Outlet (Opsional)', maxlength: 160, hint: 'Nomor Atau Nama Yang Bisa Dihubungi Driver Saat Menjemput Pesanan.', capitalize: true }),
  };
  let regionOptions: RegionOption[] = [];
  attachRegionCombobox(text.region_name, () => regionOptions);
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regionOptions = data; }, () => undefined);

  // Foundation for outlet acquisition (Owner, 21 Okt 2026): drivers already collected many outlets, so a new merchant whose outlet name looks like one of
  // them is asked to confirm "ini outlet saya"; an Admin checks the claim before the account is created.
  type Match = { id: string; name: string; address: string; region_name: string | null };
  let claimOutletId: string | null = null;
  const matchHost = h('div', { class: 'ce-stack', 'aria-live': 'polite' });
  let matchTimer = 0;
  const drawMatches = (items: Match[]): void => {
    if (!items.some((item) => item.id === claimOutletId)) claimOutletId = null;
    if (!items.length) { mount(matchHost, null); return; }
    const rows = items.map((item) => {
      const chosen = claimOutletId === item.id;
      return h('div', { class: 'ce-claim-row' + (chosen ? ' is-chosen' : '') },
        h('div', null, h('strong', null, item.name), h('small', null, item.address + (item.region_name ? ' · ' + item.region_name : ''))),
        button(chosen ? 'Dipilih' : 'Ya, Ini Outlet Saya', { size: 'sm', variant: chosen ? 'primary' : 'secondary', ...(chosen ? { icon: 'check' as const } : {}), onClick: () => { claimOutletId = chosen ? null : item.id; drawMatches(items); } }));
    });
    mount(matchHost, h('div', { class: 'ce-claim' },
      h('strong', null, 'Outlet Ini Mungkin Sudah Ada Di Data Cak Ed'),
      h('small', null, 'Driver Kami Pernah Mendata Outlet Berikut. Jika Ini Outlet Anda, Pilih "Ya, Ini Outlet Saya" Dan Admin Akan Menghubungkannya Ke Akun Anda. Jika Bukan, Abaikan Saja.'),
      rows));
  };
  const loadMatches = (): void => {
    window.clearTimeout(matchTimer);
    const name = text.outlet_name.value();
    if (name.length < 3) { drawMatches([]); return; }
    matchTimer = window.setTimeout(() => {
      const type = text.merchant_type.value();
      void get<Match[]>('public/outlet-matches?name=' + encodeURIComponent(name) + (type ? '&merchant_type=' + type : ''), { anonymous: true }).then(({ data }) => {
        if (text.outlet_name.value() === name) drawMatches(data);
      }, () => undefined);
    }, 500);
  };
  text.outlet_name.input.addEventListener('input', loadMatches);

  // Kategori follows the chosen type; the list comes from the master data Owner maintains.
  let category: Field | null = null;
  let pendingCategory = '';
  const categoryHost = h('div', { class: 'ce-stack' });
  const renderCategories = (type: string): void => {
    category = null;
    if (!type) { mount(categoryHost, h('p', { class: 'ce-muted' }, 'Pilih Jenis Usaha Dulu Untuk Melihat Kategori.')); return; }
    mount(categoryHost, h('p', { class: 'ce-muted' }, 'Memuat Kategori…'));
    void get<Category[]>('public/merchant-categories?merchant_type=' + type, { anonymous: true }).then(({ data }) => {
      if (text.merchant_type.value() !== type) return;
      if (!data.length) { mount(categoryHost, h('p', { class: 'ce-muted' }, 'Belum Ada Kategori Untuk Jenis Usaha Ini. Hubungi Admin Cak Ed.')); return; }
      category = field({ name: 'category_id', label: 'Kategori Usaha', required: true, buttons: true, options: data.map((item) => ({ value: item.id, label: item.name })) });
      mount(categoryHost, category.root);
      if (pendingCategory) { applyValues(category.root, { category_id: pendingCategory }); pendingCategory = ''; }
    }, () => { mount(categoryHost, h('p', { class: 'ce-inline-notice ce-inline-notice-danger' }, 'Kategori Belum Dapat Dimuat. Muat Ulang Halaman.')); });
  };
  text.merchant_type.input.addEventListener('change', () => { renderCategories(text.merchant_type.value()); loadMatches(); });
  renderCategories('');

  const logo: PhotoField = photoField('logo', 'Logo Outlet', { required: true, persist: 'merchant', hint: 'Logo Dipakai Sebagai Identitas Outlet Di Marketplace. JPG Atau PNG.' });
  const front: PhotoField = photoField('front_photo', 'Foto Depan Outlet/Toko', { required: true, persist: 'merchant', hint: 'Foto Depan Dipakai Sebagai Sampul Toko Di Marketplace Dan Membantu Driver Menemukan Tempatnya. JPG Atau PNG.' });

  // The pin needs the map style from the server, so it appears once that answer arrives.
  const pinHost = h('div', { class: 'ce-stack' }, h('p', { class: 'ce-muted' }, 'Memuat Peta…'));
  let pin: LocationPickerField | null = null;
  void get<MapConfig>('public/map-config', { anonymous: true }).then(({ data }) => {
    pin = locationPicker({ label: 'Pin Lokasi Outlet (Opsional)', hint: 'Geser Peta Sampai Titik Di Tengah Tepat Di Outlet. Mulai Dari Lokasi HP Anda.', styleUrl: data?.style_url ?? null, attribution: data?.attribution ?? null });
    mount(pinHost, pin.root);
  }, () => { pin = locationPicker({ label: 'Pin Lokasi Outlet (Opsional)', hint: 'Peta Belum Tersedia.', styleUrl: null, attribution: null }); mount(pinHost, pin.root); });

  const consentId = 'f-consent';
  const consentError = h('small', { id: consentId + '-error', class: 'ce-field-error' });
  const consentInput = h('input', { id: consentId, name: 'consent', type: 'checkbox', required: true, 'aria-describedby': consentId + '-error' });
  const consent: Field = {
    root: h('div', { class: 'ce-field ce-field-consent' }, h('label', { for: consentId }, consentInput, ' Saya Sudah Membaca Dan Menyetujui Hal Di Atas.'), consentError),
    input: consentInput, name: 'consent', value: () => (consentInput.checked ? 'true' : ''),
    setError(message) { consentError.textContent = message ?? ''; },
  };
  // Everything that must be filled: the text fields, the consent, the logo, the front photo, and the category once it is shown.
  const required = (): Field[] => [...Object.values(text), consent, logo, front, ...(category ? [category] : [])];

  const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const submit = button('Kirim Pendaftaran', { variant: 'primary', type: 'submit', full: true, large: true, icon: 'check' });
  const form = h('form', { class: 'ce-form', novalidate: true },
    summary,
    card('Data Pemilik', [text.owner_name.root, text.whatsapp_number.root, text.email.root]),
    card('Data Outlet', [text.outlet_name.root, matchHost, text.merchant_type.root, categoryHost, text.address_text.root, text.region_name.root, text.contact_reference.root]),
    card('Logo, Foto, Dan Lokasi', [logo.root, front.root, pinHost]),
    card('Persetujuan', [h('p', { class: 'ce-muted ce-consent-text' }, 'Data Yang Anda Kirim Hanya Dipakai Admin Cak Ed Untuk Memverifikasi Outlet. Setelah Disetujui, Anda Masuk Ke Portal Merchant Dengan Akun Google Memakai Email Di Atas.'), consent.root]),
    submit,
  );

  // Draft (Owner, 1 Des 2026): typed fields, the claimed outlet and both photos (the map pin restarts at the phone's location) survive a refresh or closing the browser for 3 days; cleared on a successful submit.
  const DRAFT_KEY = 'merchant-register';
  let draftTimer = 0;
  const persistDraft = (): void => {
    window.clearTimeout(draftTimer);
    draftTimer = window.setTimeout(() => {
      const values = collectValues(form);
      if (category) values.category_id = category.value();
      if (claimOutletId) values._claim = claimOutletId;
      saveDraft(DRAFT_KEY, values, false, REGISTER_DRAFT_TTL_MS);
    }, 300);
  };
  const saved = loadDraft(DRAFT_KEY);
  if (saved) {
    pendingCategory = saved.category_id ?? '';
    const restored = applyValues(form, saved);
    if (saved._claim) claimOutletId = saved._claim;
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (restored) toast('Isian Sebelumnya Dipulihkan.', 'info');
  }
  for (const [key, item] of [['logo', logo], ['front_photo', front]] as const) void loadPhoto('merchant:' + key).then((url) => { if (url && item.value() === '') item.restore(url); });
  form.addEventListener('input', persistDraft);
  form.addEventListener('change', persistDraft);
  categoryHost.addEventListener('click', persistDraft);
  matchHost.addEventListener('click', persistDraft);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    summary.hidden = true;
    const fields = required();
    for (const item of fields) item.setError(null);
    const missing = fields.filter((item) => item.input.required && item.value() === '');
    if (missing.length) {
      for (const item of missing) item.setError(item === consent ? 'Wajib Dicentang.' : 'Wajib Diisi.');
      summary.hidden = false;
      summary.textContent = 'Lengkapi ' + missing.length + ' Isian Wajib Yang Ditandai.';
      missing[0]!.input.focus();
      return;
    }
    const typedRegion = text.region_name.value();
    if (regionOptions.length) {
      const known = findRegion(regionOptions, typedRegion);
      if (!known) {
        text.region_name.setError('Pilih Desa/Kelurahan Dari Daftar.');
        summary.hidden = false;
        summary.textContent = 'Desa/Kelurahan Harus Dipilih Dari Daftar.';
        text.region_name.input.focus();
        return;
      }
      text.region_name.input.value = known.name;
    }
    const body: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(text)) { const value = item.value(); if (value !== '') body[key] = value; }
    body.consent = true;
    if (claimOutletId) body.claim_outlet_id = claimOutletId;
    body.category_id = category ? category.value() : undefined;
    body.logo = logo.value();
    body.front_photo = front.value();
    const point = pin?.current() ?? null;
    if (point) { body.latitude = point.latitude; body.longitude = point.longitude; }
    void withBusy(submit, async () => {
      await post('public/merchant-applications', body, { anonymous: true, idempotencyKey, timeoutMs: 90_000 });
      window.clearTimeout(draftTimer);
      clearDraft(DRAFT_KEY);
      void dropPhoto('merchant:logo'); void dropPhoto('merchant:front_photo');
      mount(root, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' },
        brandHeader('PENDAFTARAN TERKIRIM', 'Terima Kasih. Tim Cak Ed Akan Memeriksa Data Outlet Anda.'),
        h('div', { class: 'ce-auth-body' },
          card('Langkah Berikutnya', h('p', { class: 'ce-muted' }, 'Admin Memverifikasi Pendaftaran. Setelah Disetujui, Masuk Dengan Akun Google Yang Sama Dengan Email Yang Anda Daftarkan.')),
          portalLinkButton('merchant'), button(options.backLabel ?? 'Kembali Ke Halaman Masuk', { variant: 'ghost', full: true, onClick: options.onBack })))));
    }, (error) => {
      if (showIssues(required(), error)) { summary.hidden = false; summary.textContent = 'Periksa Isian Yang Ditandai Merah.'; }
      else { summary.hidden = false; summary.textContent = error.message; toast(error.message, 'error'); }
    });
  });

  mount(root, h('main', { class: 'ce-auth ce-auth-wide', id: 'main' },
    h('section', { class: 'ce-auth-card' },
      brandHeader('Daftar Jadi Merchant', 'Isi Data Pemilik Dan Outlet. Pendaftaran Diperiksa Admin Sebelum Akun Dibuat.'),
      h('div', { class: 'ce-auth-body' }, form, button(options.backLabel ?? 'Sudah Punya Akun? Masuk', { variant: 'ghost', full: true, onClick: options.onBack }))),
    h('p', { class: 'ce-auth-note' }, icon('shield', { size: 14 }), ' Satu Email Dan Satu Nomor WhatsApp Hanya Untuk Satu Akun Merchant.')));
}
