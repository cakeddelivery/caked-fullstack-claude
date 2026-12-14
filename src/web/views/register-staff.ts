import { get, post } from '../ui/api.js';
import { button, card, field, showIssues, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { brandHeader } from './login.js';
import { photoField } from './register.js';

type RoleOption = { code: string; name: string };

/** Public sign-up page behind the one permanent staff link (/daftar-staf/<token>). The applicant picks the Jabatan; the Owner verifies, may change it, then approves. */
export function renderRegisterStaff(root: HTMLElement, token: string, options: { onBack: () => void }): void {
  const shell = (title: string, subtitle: string, ...body: (HTMLElement | null)[]) => mount(root, h('main', { class: 'ce-auth ce-auth-wide', id: 'main' }, h('section', { class: 'ce-auth-card' }, brandHeader(title, subtitle), h('div', { class: 'ce-auth-body' }, ...body))));
  shell('Pendaftaran Staf', 'Memeriksa Link…');
  void get<{ roles: RoleOption[] }>('public/staff-invites/' + encodeURIComponent(token), { anonymous: true }).then(({ data }) => form(data.roles), (error: unknown) => {
    shell('Link Tidak Berlaku', error instanceof Error ? error.message : 'Link Pendaftaran Tidak Dikenal.', button('Ke Halaman Masuk', { variant: 'primary', full: true, onClick: options.onBack }));
  });

  function form(roleOptions: RoleOption[]): void {
    const role = field({ name: 'role_code', label: 'Jabatan', required: true, options: roleOptions.map((item) => ({ value: item.code, label: item.name })), hint: 'Owner Akan Memeriksa Dan Bisa Menyesuaikan Jabatan Ini.' });
    const name = field({ name: 'display_name', label: 'Nama Lengkap', required: true, maxlength: 120, autocomplete: 'name', capitalize: true });
    const nik = field({ name: 'nik', label: 'NIK (16 Digit)', required: true, inputmode: 'numeric', maxlength: 16, minlength: 16 });
    const birthPlace = field({ name: 'birth_place', label: 'Tempat Lahir', required: true, maxlength: 80, capitalize: true });
    const birthDate = field({ name: 'birth_date', label: 'Tanggal Lahir', type: 'date', required: true });
    const address = field({ name: 'address_text', label: 'Alamat Lengkap', required: true, multiline: true, maxlength: 500, capitalize: true, hint: 'Jalan, RT/RW, Desa/Kelurahan, Kecamatan, Kabupaten/Kota.' });
    const phone = field({ name: 'whatsapp_number', label: 'Nomor WhatsApp', type: 'tel', required: true, maxlength: 30, autocomplete: 'tel', placeholder: '08xxxxxxxxxx' });
    const email = field({ name: 'email', label: 'Email', type: 'email', required: true, maxlength: 200, autocomplete: 'email', hint: 'Email Ini Dipakai Sebagai Nama Pengguna Saat Masuk.' });
    const simPhoto = photoField('sim_photo', 'Foto SIM', { required: true, hint: 'Seluruh Kartu Terlihat Dan Terbaca.' });
    const simExpires = field({ name: 'sim_expires_on', label: 'Masa Berlaku SIM', type: 'date', required: true });
    const password = field({ name: 'password', label: 'Kata Sandi', type: 'password', required: true, minlength: 8, maxlength: 128, autocomplete: 'new-password', hint: 'Minimal 8 Karakter, Memuat Huruf Dan Angka.' });
    const again = field({ name: 'password_again', label: 'Ulangi Kata Sandi', type: 'password', required: true, minlength: 8, maxlength: 128, autocomplete: 'new-password' });
    const consentError = h('small', { id: 'f-consent-error', class: 'ce-field-error' });
    const consentInput = h('input', { id: 'f-consent', name: 'consent', type: 'checkbox', required: true, 'aria-describedby': 'f-consent-error' });
    const consent: Field = {
      root: h('div', { class: 'ce-field ce-field-consent' }, h('label', { for: 'f-consent' }, consentInput, ' Data Saya Benar Dan Boleh Diperiksa Owner Cak Ed.'), consentError),
      input: consentInput, name: 'consent', value: () => (consentInput.checked ? 'yes' : ''),
      setError: (message) => { consentError.textContent = message ?? ''; consentInput.setAttribute('aria-invalid', message ? 'true' : 'false'); },
    };
    const all: Field[] = [role, name, nik, birthPlace, birthDate, address, phone, email, simPhoto, simExpires, password, again, consent];
    const summary = h('p', { class: 'ce-inline-notice ce-inline-notice-danger', role: 'alert', hidden: true });
    const submit = button('Kirim Pendaftaran', { variant: 'primary', full: true, type: 'submit' });
    const idempotencyKey = crypto.randomUUID();
    const formNode = h('form', { class: 'ce-stack', novalidate: true },
      card('Jabatan', role.root), card('Data Diri', [name.root, nik.root, birthPlace.root, birthDate.root, address.root, phone.root, email.root]),
      card('SIM', [simPhoto.root, simExpires.root]), card('Akun Masuk', [password.root, again.root]), consent.root, summary, submit);
    formNode.addEventListener('submit', (event) => {
      event.preventDefault();
      summary.hidden = true;
      for (const item of all) item.setError(null);
      const missing = all.filter((item) => item.input.required && item.value() === '');
      if (missing.length) { for (const item of missing) item.setError(item === consent ? 'Wajib Dicentang.' : 'Wajib Diisi.'); summary.hidden = false; summary.textContent = 'Lengkapi ' + missing.length + ' Isian Wajib Yang Ditandai.'; missing[0]!.input.focus(); return; }
      if (password.value() !== again.value()) { again.setError('Kata Sandi Tidak Sama.'); again.input.focus(); return; }
      void withBusy(submit, async () => {
        await post('public/staff-invites/' + encodeURIComponent(token) + '/applications', {
          role_code: role.value(), display_name: name.value(), nik: nik.value(), birth_place: birthPlace.value(), birth_date: birthDate.value(), address_text: address.value(),
          whatsapp_number: phone.value(), email: email.value(), sim_photo: simPhoto.value(), sim_expires_on: simExpires.value(), password: password.value(), consent: true,
        }, { anonymous: true, idempotencyKey, timeoutMs: 90_000 });
        shell('Pendaftaran Terkirim', 'Terima Kasih. Owner Akan Memeriksa Pendaftaran Anda.',
          card('Langkah Berikutnya', h('p', { class: 'ce-muted' }, 'Setelah Disetujui, Masuk Dengan Email Dan Kata Sandi Yang Baru Anda Buat. Hubungi Owner Bila Belum Ada Kabar.')),
          button('Ke Halaman Masuk', { variant: 'ghost', full: true, onClick: options.onBack }));
      }, (error) => {
        if (showIssues(all, error)) { summary.hidden = false; summary.textContent = 'Periksa Isian Yang Ditandai Merah.'; }
        else { summary.hidden = false; summary.textContent = error.message; toast(error.message, 'error'); }
      });
    });
    shell('Pendaftaran Staf', 'Isi Data Anda Dengan Lengkap. Akun Aktif Setelah Disetujui Owner.', formNode, button('Sudah Punya Akun? Masuk', { variant: 'ghost', full: true, onClick: options.onBack }));
  }
}
