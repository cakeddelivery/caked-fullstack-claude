import { get, post } from '../ui/api.js';
import { button, card, field, showIssues, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { applyValues, clearDraft, collectValues, loadDraft, saveDraft } from '../ui/drafts.js';
import { compressImage } from '../ui/files.js';
import { icon } from '../ui/icons.js';
import { attachRegionCombobox, findRegion, type RegionOption } from '../ui/region-combobox.js';
import { brandHeader } from './login.js';
import { portalLinkButton } from './portal-link.js';

export type PhotoField = Field & { input: HTMLInputElement; restore(url: string): void };

/**
 * Applicant drafts survive the phone killing the page while the camera app is open (common on iPhone/low-memory Android):
 * text goes to localStorage (draft helper, kept 3 days for registration forms, Owner 1 Des 2026), compressed photos to IndexedDB (too big for localStorage).
 */
const DRAFT_KEY = 'driver-register';
export const REGISTER_DRAFT_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const PHOTO_DB = 'ce-register-photos';
function photoStore<T>(run: (store: IDBObjectStore) => IDBRequest<T>, mode: IDBTransactionMode = 'readonly'): Promise<T | undefined> {
  return new Promise((resolve) => {
    try {
      const open = window.indexedDB.open(PHOTO_DB, 1);
      open.onupgradeneeded = () => { open.result.createObjectStore('photos'); };
      open.onerror = () => resolve(undefined);
      open.onsuccess = () => {
        const request = run(open.result.transaction('photos', mode).objectStore('photos'));
        request.onsuccess = () => { resolve(request.result); open.result.close(); };
        request.onerror = () => { resolve(undefined); open.result.close(); };
      };
    } catch { resolve(undefined); }
  });
}
export const savePhoto = (name: string, url: string): Promise<unknown> => photoStore((store) => store.put({ at: Date.now(), url }, name), 'readwrite');
export const dropPhoto = (name: string): Promise<unknown> => photoStore((store) => store.delete(name), 'readwrite');
export async function loadPhoto(name: string): Promise<string> {
  const row = await photoStore((store) => store.get(name)) as { at: number; url: string } | undefined;
  return row && Date.now() - row.at < REGISTER_DRAFT_TTL_MS ? row.url : '';
}

/** Photo input that compresses on the phone before upload and previews what will be sent. */
export function photoField(name: string, label: string, options: { required?: boolean; hint?: string; camera?: boolean; persist?: boolean | string; onChange?: () => void }): PhotoField {
  let dataUrl = '';
  const id = 'f-' + name;
  const errorNode = h('small', { id: id + '-error', class: 'ce-field-error' });
  const preview = h('img', { class: 'ce-photo-preview', alt: 'Pratinjau ' + label, hidden: true });
  const input = h('input', { id, name, type: 'file', accept: 'image/jpeg,image/png', capture: options.camera ? 'user' : undefined, required: options.required, 'aria-describedby': (options.hint ? id + '-hint ' : '') + id + '-error' });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    dataUrl = '';
    preview.hidden = true;
    errorNode.textContent = '';
    options.onChange?.();
    if (!file) return;
    void compressImage(file).then(
      (result) => { dataUrl = result; preview.src = result; preview.hidden = false; if (options.persist) void savePhoto(typeof options.persist === 'string' ? options.persist + ':' + name : name, result); options.onChange?.(); },
      (error: unknown) => { input.value = ''; errorNode.textContent = error instanceof Error ? error.message : 'Foto Tidak Dapat Diproses.'; },
    );
  });
  const restore = (url: string): void => { dataUrl = url; preview.src = url; preview.hidden = false; };
  const root = h('div', { class: 'ce-field' }, h('label', { for: id }, label, options.required ? h('span', { class: 'ce-required' }, ' *') : null), input, preview, options.hint ? h('small', { id: id + '-hint', class: 'ce-hint' }, options.hint) : null, errorNode);
  return { root, input, name, restore, value: () => dataUrl, setError(message) { errorNode.textContent = message ?? ''; if (message) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); } };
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
    h('label', { for: id }, input, ' Saya Sudah Membaca Dan Menyetujui Hal Di Atas.'),
    errorNode);
  return { root, input, name: 'consent', value: () => (input.checked ? 'true' : ''), setError(message) { errorNode.textContent = message ?? ''; if (message) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); } };
}

export function renderRegister(root: HTMLElement, options: { onBack: () => void; backLabel?: string }): void {
  const idempotencyKey = crypto.randomUUID();

  const text = {
    full_name: field({ name: 'full_name', label: 'Nama Lengkap', required: true, autocomplete: 'name', maxlength: 120, capitalize: true }),
    whatsapp_number: field({ name: 'whatsapp_number', label: 'Nomor WhatsApp', type: 'tel', required: true, autocomplete: 'tel', inputmode: 'tel', placeholder: 'Contoh: 081234567890', hint: 'Nomor Aktif Yang Dihubungi Admin Cak Ed. Satu Nomor Hanya Untuk Satu Akun.' }),
    email: field({ name: 'email', label: 'Email Akun Google', type: 'email', required: true, autocomplete: 'email', maxlength: 160, hint: 'Dipakai Untuk Masuk Ke Portal Driver Dengan Google.' }),
    nik: field({ name: 'nik', label: 'NIK (16 Digit)', required: true, inputmode: 'numeric', maxlength: 16, minlength: 16 }),
    gender: field({ name: 'gender', label: 'Gender', required: true, options: GENDER, buttons: true }),
    birth_date: field({ name: 'birth_date', label: 'Tanggal Lahir', type: 'date', required: true }),
    education: field({ name: 'education', label: 'Pendidikan Terakhir', options: EDUCATION, hint: 'Opsional.' }),
    address_text: field({ name: 'address_text', label: 'Alamat Lengkap', required: true, multiline: true, maxlength: 500, capitalize: true }),
    region_name: field({ name: 'region_name', label: 'Desa/Kelurahan', required: true, maxlength: 120, placeholder: 'Ketik Huruf Pertama, Lalu Pilih Dari Daftar', capitalize: true }),
    vehicle_brand_model: field({ name: 'vehicle_brand_model', label: 'Merek Dan Tipe Motor', required: true, maxlength: 120, placeholder: 'Contoh: Honda Vario 125', capitalize: true }),
    plate_number: field({ name: 'plate_number', label: 'Nomor Plat', required: true, maxlength: 12, placeholder: 'Contoh: S 1234 AB' }),
    vehicle_year: field({ name: 'vehicle_year', label: 'Tahun Pembuatan', type: 'number', required: true, inputmode: 'numeric', min: 1990 }),
    sim_expires_on: field({ name: 'sim_expires_on', label: 'Masa Berlaku SIM', type: 'date', required: true }),
    stnk_expires_on: field({ name: 'stnk_expires_on', label: 'Masa Berlaku STNK', type: 'date', required: true }),
    platform_experience: field({ name: 'platform_experience', label: 'Apakah Pernah Gabung Delivery Lokal / Ojek Online?', required: true, options: PLATFORM_EXPERIENCE, buttons: true }),
    platform_name: field({ name: 'platform_name', label: 'Sebutkan Nama Delivery Lokal / Ojek Online Nya', maxlength: 120, capitalize: true }),
  };
  const photos = {
    selfie_photo: photoField('selfie_photo', 'Foto Selfie', { required: true, camera: true, persist: true, hint: 'Wajah Terlihat Jelas, Tanpa Masker Atau Kacamata Gelap.' }),
    sim_photo: photoField('sim_photo', 'Foto SIM', { required: true, persist: true, hint: 'Seluruh Kartu Terlihat Dan Terbaca.' }),
    stnk_photo: photoField('stnk_photo', 'Foto STNK', { required: true, persist: true, hint: 'Seluruh Dokumen Terlihat Dan Terbaca.' }),
    vehicle_photo: photoField('vehicle_photo', 'Foto Motor', { required: true, persist: true, hint: 'Tampak Samping, Plat Nomor Terlihat.' }),
    ktp_photo: photoField('ktp_photo', 'Foto KTP', { required: true, persist: true, hint: 'Seluruh Kartu Terlihat Dan Terbaca.' }),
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
    { label: 'Data Diri', fields: [text.full_name, text.whatsapp_number, text.email, text.nik, text.gender, text.birth_date, text.education, text.address_text, text.region_name],
      nodes: [card('Data Diri', [text.full_name.root, text.whatsapp_number.root, text.email.root, text.nik.root, text.gender.root, text.birth_date.root, text.education.root]), card('Alamat', [text.address_text.root, text.region_name.root])] },
    { label: 'Kendaraan', fields: [text.vehicle_brand_model, text.plate_number, text.vehicle_year, text.sim_expires_on, text.stnk_expires_on],
      nodes: [card('Kendaraan Dan Dokumen', [text.vehicle_brand_model.root, text.plate_number.root, text.vehicle_year.root, text.sim_expires_on.root, text.stnk_expires_on.root])] },
    { label: 'Berkas', fields: [...Object.values(photos), text.platform_experience, text.platform_name, consent],
      nodes: [card('Foto Dokumen', [...Object.values(photos).map((item) => item.root), text.platform_experience.root, text.platform_name.root]),
        card('Persetujuan', [
          h('p', { class: 'ce-muted ce-consent-text' },
            'Data Pribadi Dan Dokumen Yang Anda Kirim Hanya Dipakai Untuk Verifikasi Mitra Driver. Setelah Disetujui Dan Anda Mulai Bertugas, Lokasi GPS Dibagikan Ke Admin OPS Selama Status ON BID Atau BREAK, Dan Berhenti Dibagikan Begitu Anda OFF BID.'),
          consent.root,
        ])] },
  ];
  let step = 0;
  const chips = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Langkah Pendaftaran' });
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
  /** Opens the step that holds a field and brings it into view, so an error is never left on a hidden step (Cak Ed, 16 Nov 2026). */
  function reveal(item: { input: HTMLElement }, notice: string): void {
    const index = steps.findIndex((entry) => (entry.fields as { input: HTMLElement }[]).includes(item));
    if (index >= 0 && index !== step) showStep(index);
    summary.hidden = false;
    summary.textContent = notice;
    item.input.scrollIntoView({ block: 'center', behavior: 'smooth' });
    item.input.focus({ preventScroll: true });
  }
  /** Flags the required fields still empty in one step; true when the step is complete. */
  function stepComplete(index: number): boolean {
    const missing = steps[index]!.fields.filter((item) => item.input.required && item.value() === '');
    for (const item of steps[index]!.fields) item.setError(null);
    if (!missing.length) return true;
    for (const item of missing) item.setError(item === consent ? 'Wajib Dicentang.' : 'Wajib Diisi.');
    summary.hidden = false;
    summary.textContent = 'Lengkapi ' + missing.length + ' Isian Wajib Yang Ditandai.';
    missing[0]!.input.focus();
    return false;
  }
  next.addEventListener('click', () => { if (stepComplete(step)) showStep(step + 1); });
  back.addEventListener('click', () => showStep(step - 1));
  const form = h('form', { class: 'ce-form', novalidate: true }, chips, summary, panels, actions);
  showStep(0);

  // Draft: restore what was typed (and the step) if the phone reloaded the page while the camera was open.
  let draftTimer = 0;
  const persistDraft = (): void => { window.clearTimeout(draftTimer); draftTimer = window.setTimeout(() => saveDraft(DRAFT_KEY, { ...collectValues(form), _step: String(step) }, false, REGISTER_DRAFT_TTL_MS), 300); };
  const savedDraft = loadDraft(DRAFT_KEY);
  if (savedDraft) {
    const restored = applyValues(form, savedDraft);
    togglePlatformName();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const savedStep = Number(savedDraft._step);
    if (Number.isInteger(savedStep) && savedStep > 0 && savedStep < steps.length) showStep(savedStep);
    if (restored) toast('Isian Sebelumnya Dipulihkan.', 'info');
  }
  for (const [key, item] of Object.entries(photos)) void loadPhoto(key).then((url) => { if (url && item.value() === '') item.restore(url); });
  form.addEventListener('input', persistDraft);
  form.addEventListener('change', persistDraft);
  next.addEventListener('click', persistDraft);
  back.addEventListener('click', persistDraft);

  function collect(): Record<string, unknown> {
    const body: Record<string, unknown> = {};
    for (const [key, item] of Object.entries({ ...text, ...photos })) {
      const value = item.value();
      if (value !== '') body[key] = key === 'vehicle_year' ? Number(value) : value;
    }
    body.consent = consent.input.checked;
    const area = new URLSearchParams(window.location.search).get('area');
    if (area) body.area_code = area;
    return body;
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (step < steps.length - 1) { if (stepComplete(step)) showStep(step + 1); return; }
    summary.hidden = true;
    for (const item of all) item.setError(null);
    const missing = all.filter((item) => item.input.required && item.value() === '');
    if (missing.length) {
      for (const item of missing) item.setError(item === consent ? 'Wajib Dicentang.' : 'Wajib Diisi.');
      const firstMissing = steps.flatMap((entry) => entry.fields).find((item) => missing.includes(item)) ?? missing[0]!;
      reveal(firstMissing, 'Lengkapi ' + missing.length + ' Isian Wajib Yang Ditandai.');
      return;
    }
    const typedRegion = text.region_name.value();
    if (regionOptions.length) {
      const known = findRegion(regionOptions, typedRegion);
      if (!known) {
        text.region_name.setError('Pilih Desa/Kelurahan Dari Daftar.');
        reveal(text.region_name, 'Desa/Kelurahan Harus Dipilih Dari Daftar.');
        return;
      }
      text.region_name.input.value = known.name;
    }
    void withBusy(submit, async () => {
      await post('public/driver-applications', collect(), { anonymous: true, idempotencyKey, timeoutMs: 90_000 });
      window.clearTimeout(draftTimer);
      clearDraft(DRAFT_KEY);
      for (const key of Object.keys(photos)) void dropPhoto(key);
      mount(root, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' },
        brandHeader('PENDAFTARAN TERKIRIM', 'Terima Kasih. Tim Cak Ed Akan Memeriksa Data Anda.'),
        h('div', { class: 'ce-auth-body' },
          card('Langkah Berikutnya', h('p', { class: 'ce-muted ce-keep' }, 'Admin Memverifikasi Dokumen Anda. Setelah Disetujui, Masuk Ke Portal Driver Cak Ed Dengan Akun Google Yang Sama Dengan Email Yang Anda Daftarkan.')),
          portalLinkButton('driver'), button(options.backLabel ?? 'Kembali Ke Halaman Masuk', { variant: 'ghost', full: true, onClick: options.onBack })))));
    }, (error) => {
      if (showIssues(all, error)) {
        const firstInvalid = steps.flatMap((entry) => entry.fields).find((item) => item.input.getAttribute('aria-invalid') === 'true');
        if (firstInvalid) reveal(firstInvalid, 'Periksa Isian Yang Ditandai Merah.'); else { summary.hidden = false; summary.textContent = 'Periksa Isian Yang Ditandai Merah.'; }
      }
      else toast(error.message, 'error');
    });
  });

  mount(root, h('main', { class: 'ce-auth ce-auth-wide', id: 'main' },
    h('section', { class: 'ce-auth-card' },
      brandHeader('Daftar Jadi Driver', 'Isi Data Dan Unggah Dokumen. Data Anda Hanya Dipakai Untuk Verifikasi Mitra.'),
      h('div', { class: 'ce-auth-body' }, form, button(options.backLabel ?? 'Sudah Punya Akun? Masuk', { variant: 'ghost', full: true, onClick: options.onBack }))),
    h('p', { class: 'ce-auth-note' }, icon('shield', { size: 14 }), ' Dokumen Disimpan Privat Dan Hanya Dilihat Admin Yang Berwenang.')));
}
