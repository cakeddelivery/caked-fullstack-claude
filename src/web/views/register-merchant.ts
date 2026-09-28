import { get, post } from '../ui/api.js';
import { button, card, field, showIssues, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { attachRegionCombobox, findRegion, type RegionOption } from '../ui/region-combobox.js';
import { brandHeader } from './login.js';
import { portalLinkButton } from './portal-link.js';

const TYPES = [{ value: 'FOOD', label: 'Makanan dan minuman (Ed Food)' }, { value: 'SHOP', label: 'Toko dan belanja (Ed Shop)' }] as const;

/** Public Merchant registration: the applicant is a new login identity, so WhatsApp and email must not belong to any existing account. */
export function renderRegisterMerchant(root: HTMLElement, options: { onBack: () => void; backLabel?: string }): void {
  const idempotencyKey = crypto.randomUUID();
  const text = {
    owner_name: field({ name: 'owner_name', label: 'Nama pemilik', required: true, autocomplete: 'name', maxlength: 120, capitalize: true }),
    whatsapp_number: field({ name: 'whatsapp_number', label: 'Nomor WhatsApp', type: 'tel', required: true, autocomplete: 'tel', inputmode: 'tel', placeholder: 'Contoh: 081234567890', hint: 'Dihubungi Admin Cak Ed. Harus nomor yang belum dipakai akun lain, termasuk akun driver.' }),
    email: field({ name: 'email', label: 'Email akun Google', type: 'email', required: true, autocomplete: 'email', maxlength: 160, hint: 'Dipakai untuk masuk dengan Google. Harus email yang belum dipakai akun lain, termasuk akun driver.' }),
    outlet_name: field({ name: 'outlet_name', label: 'Nama outlet', required: true, maxlength: 120, capitalize: true, hint: 'Setiap outlet punya pendaftaran sendiri dengan nama berbeda.' }),
    merchant_type: field({ name: 'merchant_type', label: 'Jenis usaha', required: true, options: TYPES }),
    address_text: field({ name: 'address_text', label: 'Alamat outlet', required: true, multiline: true, maxlength: 500, capitalize: true }),
    region_name: field({ name: 'region_name', label: 'Desa/Kelurahan', required: true, maxlength: 120, placeholder: 'Ketik huruf pertama, lalu pilih dari daftar', hint: 'Pilih dari daftar Desa/Kelurahan Cak Ed. Yang berlabel LAMKOT tampil paling atas.' }),
    contact_reference: field({ name: 'contact_reference', label: 'Kontak outlet (opsional)', maxlength: 160, hint: 'Nomor atau nama yang bisa dihubungi driver saat menjemput pesanan.' }),
  };
  let regionOptions: RegionOption[] = [];
  attachRegionCombobox(text.region_name, () => regionOptions);
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regionOptions = data; }, () => undefined);
  const consentId = 'f-consent';
  const consentError = h('small', { id: consentId + '-error', class: 'ce-field-error' });
  const consentInput = h('input', { id: consentId, name: 'consent', type: 'checkbox', required: true, 'aria-describedby': consentId + '-error' });
  const consent: Field = {
    root: h('div', { class: 'ce-field ce-field-consent' }, h('label', { for: consentId }, consentInput, ' Saya sudah membaca dan menyetujui hal di atas.'), consentError),
    input: consentInput, name: 'consent', value: () => (consentInput.checked ? 'true' : ''),
    setError(message) { consentError.textContent = message ?? ''; },
  };
  const all: Field[] = [...Object.values(text), consent];

  const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const submit = button('Kirim Pendaftaran', { variant: 'primary', type: 'submit', full: true, large: true, icon: 'check' });
  const form = h('form', { class: 'ce-form', novalidate: true },
    summary,
    card('Data pemilik', [text.owner_name.root, text.whatsapp_number.root, text.email.root]),
    card('Data outlet', [text.outlet_name.root, text.merchant_type.root, text.address_text.root, text.region_name.root, text.contact_reference.root]),
    card('Persetujuan', [h('p', { class: 'ce-muted' }, 'Data yang Anda kirim hanya dipakai Admin Cak Ed untuk memverifikasi outlet. Setelah disetujui, Anda masuk ke Portal Merchant dengan akun Google memakai email di atas.'), consent.root]),
    submit,
  );

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    summary.hidden = true;
    for (const item of all) item.setError(null);
    const missing = all.filter((item) => item.input.required && item.value() === '');
    if (missing.length) {
      for (const item of missing) item.setError(item === consent ? 'Wajib dicentang.' : 'Wajib diisi.');
      summary.hidden = false;
      summary.textContent = 'Lengkapi ' + missing.length + ' isian wajib yang ditandai.';
      missing[0]!.input.focus();
      return;
    }
    const typedRegion = text.region_name.value();
    if (regionOptions.length) {
      const known = findRegion(regionOptions, typedRegion);
      if (!known) {
        text.region_name.setError('Pilih Desa/Kelurahan dari daftar.');
        summary.hidden = false;
        summary.textContent = 'Desa/Kelurahan harus dipilih dari daftar.';
        text.region_name.input.focus();
        return;
      }
      text.region_name.input.value = known.name;
    }
    const body: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(text)) { const value = item.value(); if (value !== '') body[key] = value; }
    body.consent = true;
    void withBusy(submit, async () => {
      await post('public/merchant-applications', body, { anonymous: true, idempotencyKey });
      mount(root, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' },
        brandHeader('PENDAFTARAN TERKIRIM', 'Terima kasih. Tim Cak Ed akan memeriksa data outlet Anda.'),
        h('div', { class: 'ce-auth-body' },
          card('Langkah berikutnya', h('p', { class: 'ce-muted' }, 'Admin memverifikasi pendaftaran. Setelah disetujui, masuk dengan akun Google yang sama dengan email yang Anda daftarkan.')),
          portalLinkButton('merchant'), button(options.backLabel ?? 'Kembali ke halaman masuk', { variant: 'ghost', full: true, onClick: options.onBack })))));
    }, (error) => {
      if (showIssues(all, error)) { summary.hidden = false; summary.textContent = 'Periksa isian yang ditandai merah.'; }
      else { summary.hidden = false; summary.textContent = error.message; toast(error.message, 'error'); }
    });
  });

  mount(root, h('main', { class: 'ce-auth ce-auth-wide', id: 'main' },
    h('section', { class: 'ce-auth-card' },
      brandHeader('DAFTAR MERCHANT', 'Isi data pemilik dan outlet. Pendaftaran diperiksa Admin sebelum akun dibuat.'),
      h('div', { class: 'ce-auth-body' }, form, button(options.backLabel ?? 'Sudah punya akun? Masuk', { variant: 'ghost', full: true, onClick: options.onBack }))),
    h('p', { class: 'ce-auth-note' }, icon('shield', { size: 14 }), ' Satu email dan satu nomor WhatsApp hanya untuk satu akun Merchant.')));
}
