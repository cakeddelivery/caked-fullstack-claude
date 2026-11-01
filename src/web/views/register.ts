import { get, post } from '../ui/api.js';
import { button, card, field, showIssues, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { compressImage } from '../ui/files.js';
import { icon } from '../ui/icons.js';
import { attachRegionCombobox, findRegion, type RegionOption } from '../ui/region-combobox.js';
import { brandHeader } from './login.js';
import { portalLinkButton } from './portal-link.js';

export type PhotoField = Field & { input: HTMLInputElement };

/** Photo input that compresses on the phone before upload and previews what will be sent. */
export function photoField(name: string, label: string, options: { required?: boolean; hint: string; camera?: boolean }): PhotoField {
  let dataUrl = '';
  const id = 'f-' + name;
  const errorNode = h('small', { id: id + '-error', class: 'ce-field-error' });
  const preview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau ' + label, hidden: true });
  const input = h('input', { id, name, type: 'file', accept: 'image/jpeg,image/png', capture: options.camera ? 'user' : undefined, required: options.required, 'aria-describedby': id + '-hint ' + id + '-error' });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    dataUrl = '';
    preview.hidden = true;
    errorNode.textContent = '';
    if (!file) return;
    void compressImage(file).then(
      (result) => { dataUrl = result; preview.src = result; preview.hidden = false; },
      (error: unknown) => { input.value = ''; errorNode.textContent = error instanceof Error ? error.message : 'Foto tidak dapat diproses.'; },
    );
  });
  const root = h('div', { class: 'ce-field' }, h('label', { for: id }, label, options.required ? h('span', { class: 'ce-required' }, ' *') : null), input, preview, h('small', { id: id + '-hint', class: 'ce-hint' }, options.hint), errorNode);
  return { root, input, name, value: () => dataUrl, setError(message) { errorNode.textContent = message ?? ''; if (message) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); } };
}

const GENDER = [{ value: 'L', label: 'Laki-laki' }, { value: 'P', label: 'Perempuan' }] as const;
const EDUCATION = ['SD', 'SMP', 'SMA/SMK', 'D3', 'S1', 'Lainnya'].map((value) => ({ value, label: value }));
const PLATFORM_EXPERIENCE = [{ value: 'YES', label: 'Pernah' }, { value: 'NO', label: 'Tidak' }] as const;

/** One-off consent checkbox — not a generic Field variant, since this is the only checkbox in the app. */
function consentField(): Field & { input: HTMLInputElement } {
  const id = 'f-consent';
  const errorNode = h('small', { id: id + '-error', class: 'ce-field-error' });
  const input = h('input', { id, name: 'consent', type: 'checkbox', required: true, 'aria-describedby': id + '-error' });
  const root = h('div', { class: 'ce-field ce-field-consent' },
    h('label', { for: id }, input, ' Saya sudah membaca dan menyetujui hal di atas.'),
    errorNode);
  return { root, input, name: 'consent', value: () => (input.checked ? 'true' : ''), setError(message) { errorNode.textContent = message ?? ''; if (message) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); } };
}

export function renderRegister(root: HTMLElement, options: { onBack: () => void; backLabel?: string }): void {
  const idempotencyKey = crypto.randomUUID();

  const text = {
    full_name: field({ name: 'full_name', label: 'Nama Lengkap', required: true, autocomplete: 'name', maxlength: 120, capitalize: true }),
    whatsapp_number: field({ name: 'whatsapp_number', label: 'Nomor WhatsApp', type: 'tel', required: true, autocomplete: 'tel', inputmode: 'tel', placeholder: 'Contoh: 081234567890', hint: 'Nomor aktif yang dihubungi Admin Cak Ed. Satu nomor hanya untuk satu akun.' }),
    email: field({ name: 'email', label: 'Email Akun Google', type: 'email', required: true, autocomplete: 'email', maxlength: 160, hint: 'Dipakai untuk masuk ke Portal Driver dengan Google.' }),
    nik: field({ name: 'nik', label: 'NIK (16 Digit)', required: true, inputmode: 'numeric', maxlength: 16, minlength: 16 }),
    gender: field({ name: 'gender', label: 'Jenis Kelamin', required: true, options: GENDER, buttons: true }),
    birth_date: field({ name: 'birth_date', label: 'Tanggal Lahir', type: 'date', required: true }),
    education: field({ name: 'education', label: 'Pendidikan Terakhir', options: EDUCATION, hint: 'Opsional.' }),
    address_text: field({ name: 'address_text', label: 'Alamat Lengkap', required: true, multiline: true, maxlength: 500, capitalize: true }),
    region_name: field({ name: 'region_name', label: 'Desa/Kelurahan', required: true, maxlength: 120, placeholder: 'Ketik huruf pertama, lalu pilih dari daftar', hint: 'Pilih dari daftar Desa/Kelurahan Cak Ed. Yang berlabel LAMKOT tampil paling atas.', capitalize: true }),
    vehicle_brand_model: field({ name: 'vehicle_brand_model', label: 'Merek Dan Tipe Motor', required: true, maxlength: 120, placeholder: 'Contoh: Honda Vario 125', capitalize: true }),
    plate_number: field({ name: 'plate_number', label: 'Nomor Plat', required: true, maxlength: 12, placeholder: 'Contoh: S 1234 AB' }),
    vehicle_year: field({ name: 'vehicle_year', label: 'Tahun Pembuatan', type: 'number', required: true, inputmode: 'numeric', min: 1990 }),
    sim_expires_on: field({ name: 'sim_expires_on', label: 'Masa Berlaku SIM', type: 'date', required: true }),
    stnk_expires_on: field({ name: 'stnk_expires_on', label: 'Masa Berlaku STNK', type: 'date', required: true }),
    platform_experience: field({ name: 'platform_experience', label: 'Apakah Pernah Gabung Delivery Lokal / Ojek Online?', required: true, options: PLATFORM_EXPERIENCE, buttons: true }),
    platform_name: field({ name: 'platform_name', label: 'Sebutkan Nama Delivery Lokal / Ojek Online Nya', maxlength: 120, capitalize: true }),
  };
  const photos = {
    selfie_photo: photoField('selfie_photo', 'Foto Selfie', { required: true, camera: true, hint: 'Wajah terlihat jelas, tanpa masker atau kacamata gelap.' }),
    sim_photo: photoField('sim_photo', 'Foto SIM', { required: true, hint: 'Seluruh kartu terlihat dan terbaca.' }),
    stnk_photo: photoField('stnk_photo', 'Foto STNK', { required: true, hint: 'Seluruh dokumen terlihat dan terbaca.' }),
    vehicle_photo: photoField('vehicle_photo', 'Foto Motor', { required: true, hint: 'Tampak samping, plat nomor terlihat.' }),
    ktp_photo: photoField('ktp_photo', 'Foto KTP', { required: true, hint: 'Seluruh kartu terlihat dan terbaca.' }),
  };
  const consent = consentField();
  let regionOptions: RegionOption[] = [];
  attachRegionCombobox(text.region_name, () => regionOptions);
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regionOptions = data; }, () => undefined);

  // "Sebutkan nama..." only applies (and is only required) once the applicant says they've worked a platform before.
  const togglePlatformName = (): void => {
    const show = text.platform_experience.value() === 'YES';
    text.platform_name.root.hidden = !show;
    text.platform_name.input.required = show;
    if (!show) { text.platform_name.input.value = ''; text.platform_name.setError(null); }
  };
  text.platform_experience.input.addEventListener('change', togglePlatformName);
  togglePlatformName();

  const all: Field[] = [...Object.values(text), ...Object.values(photos), consent];

  const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const submit = button('Kirim Pendaftaran', { variant: 'primary', type: 'submit', full: true, large: true, icon: 'check' });
  const next = button('Lanjut', { variant: 'primary', full: true, large: true });
  const back = button('Kembali', { variant: 'ghost', full: true });
  // Three steps as in the design (Data diri, Kendaraan, Berkas); the server still receives one application.
  const steps: { label: string; fields: Field[]; nodes: HTMLElement[] }[] = [
    { label: 'Data diri', fields: [text.full_name, text.whatsapp_number, text.email, text.nik, text.gender, text.birth_date, text.education, text.address_text, text.region_name],
      nodes: [card('Data Diri', [text.full_name.root, text.whatsapp_number.root, text.email.root, text.nik.root, text.gender.root, text.birth_date.root, text.education.root]), card('Alamat', [text.address_text.root, text.region_name.root])] },
    { label: 'Kendaraan', fields: [text.vehicle_brand_model, text.plate_number, text.vehicle_year, text.sim_expires_on, text.stnk_expires_on],
      nodes: [card('Kendaraan Dan Dokumen', [text.vehicle_brand_model.root, text.plate_number.root, text.vehicle_year.root, text.sim_expires_on.root, text.stnk_expires_on.root])] },
    { label: 'Berkas', fields: [...Object.values(photos), text.platform_experience, text.platform_name, consent],
      nodes: [card('Foto Dokumen', [...Object.values(photos).map((item) => item.root), text.platform_experience.root, text.platform_name.root]),
        card('Persetujuan', [
          h('p', { class: 'ce-muted' },
            'Data pribadi dan dokumen yang Anda kirim hanya dipakai untuk verifikasi mitra driver. Setelah disetujui dan Anda mulai bertugas, lokasi GPS dibagikan ke admin operasional selama status ON BID atau BREAK, dan berhenti dibagikan begitu Anda OFF BID.'),
          consent.root,
        ])] },
  ];
  let step = 0;
  const chips = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Langkah pendaftaran' });
  const panels = steps.map((item) => h('div', { class: 'ce-stack' }, item.nodes));
  const actions = h('div', { class: 'ce-stack' }, next, submit, back);
  function showStep(index: number): void {
    step = index;
    summary.hidden = true;
    mount(chips, steps.map((item, i) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(i === step), disabled: i > step, onClick: () => showStep(i) }, item.label)));
    panels.forEach((panel, i) => { panel.hidden = i !== step; });
    next.hidden = step === steps.length - 1;
    submit.hidden = step !== steps.length - 1;
    back.hidden = step === 0;
    window.scrollTo({ top: 0 });
  }
  /** Flags the required fields still empty in one step; true when the step is complete. */
  function stepComplete(index: number): boolean {
    const missing = steps[index]!.fields.filter((item) => item.input.required && item.value() === '');
    for (const item of steps[index]!.fields) item.setError(null);
    if (!missing.length) return true;
    for (const item of missing) item.setError(item === consent ? 'Wajib dicentang.' : 'Wajib diisi.');
    summary.hidden = false;
    summary.textContent = 'Lengkapi ' + missing.length + ' isian wajib yang ditandai.';
    missing[0]!.input.focus();
    return false;
  }
  next.addEventListener('click', () => { if (stepComplete(step)) showStep(step + 1); });
  back.addEventListener('click', () => showStep(step - 1));
  const form = h('form', { class: 'ce-form', novalidate: true }, chips, summary, panels, actions);
  showStep(0);

  function collect(): Record<string, unknown> {
    const body: Record<string, unknown> = {};
    for (const [key, item] of Object.entries({ ...text, ...photos })) {
      const value = item.value();
      if (value !== '') body[key] = key === 'vehicle_year' ? Number(value) : value;
    }
    body.consent = consent.input.checked;
    return body;
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (step < steps.length - 1) { if (stepComplete(step)) showStep(step + 1); return; }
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
    void withBusy(submit, async () => {
      await post('public/driver-applications', collect(), { anonymous: true, idempotencyKey, timeoutMs: 90_000 });
      mount(root, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' },
        brandHeader('PENDAFTARAN TERKIRIM', 'Terima kasih. Tim Cak Ed akan memeriksa data Anda.'),
        h('div', { class: 'ce-auth-body' },
          card('Langkah Berikutnya', h('p', { class: 'ce-muted' }, 'Admin memverifikasi dokumen Anda. Setelah disetujui, masuk ke Portal Driver Cak Ed dengan akun Google yang sama dengan email yang Anda daftarkan.')),
          portalLinkButton('driver'), button(options.backLabel ?? 'Kembali Ke Halaman Masuk', { variant: 'ghost', full: true, onClick: options.onBack })))));
    }, (error) => {
      if (showIssues(all, error)) { summary.hidden = false; summary.textContent = 'Periksa isian yang ditandai merah.'; }
      else toast(error.message, 'error');
    });
  });

  mount(root, h('main', { class: 'ce-auth ce-auth-wide', id: 'main' },
    h('section', { class: 'ce-auth-card' },
      brandHeader('Daftar jadi driver', 'Isi data dan unggah dokumen. Data Anda hanya dipakai untuk verifikasi mitra.'),
      h('div', { class: 'ce-auth-body' }, form, button(options.backLabel ?? 'Sudah Punya Akun? Masuk', { variant: 'ghost', full: true, onClick: options.onBack }))),
    h('p', { class: 'ce-auth-note' }, icon('shield', { size: 14 }), ' Dokumen disimpan privat dan hanya dilihat admin yang berwenang.')));
}
