import { get, post } from '../ui/api.js';
import { button, card, field, showIssues, toast, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { brandHeader } from './login.js';

/** Public sign-up page behind a permanent staff link (/daftar-staf/<token>). The applicant waits for the Owner's approval, then signs in with email + this password. */
export function renderRegisterStaff(root: HTMLElement, token: string, options: { onBack: () => void }): void {
  const shell = (title: string, subtitle: string, ...body: (HTMLElement | null)[]) => mount(root, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' }, brandHeader(title, subtitle), h('div', { class: 'ce-auth-body' }, ...body))));
  shell('Pendaftaran Staf', 'Memeriksa Link…');
  void get<{ role_code: string; role_name: string }>('public/staff-invites/' + encodeURIComponent(token), { anonymous: true }).then(({ data }) => form(data.role_name), (error: unknown) => {
    shell('Link Tidak Berlaku', error instanceof Error ? error.message : 'Link Pendaftaran Tidak Dikenal.', button('Ke Halaman Masuk', { variant: 'primary', full: true, onClick: options.onBack }));
  });

  function form(roleName: string): void {
    const name = field({ name: 'display_name', label: 'Nama Lengkap', required: true, maxlength: 120, autocomplete: 'name', capitalize: true });
    const phone = field({ name: 'whatsapp_number', label: 'Nomor WhatsApp', type: 'tel', required: true, maxlength: 30, autocomplete: 'tel', placeholder: '08xxxxxxxxxx' });
    const email = field({ name: 'email', label: 'Email', type: 'email', required: true, maxlength: 200, autocomplete: 'email', hint: 'Email Ini Dipakai Sebagai Nama Pengguna Saat Masuk.' });
    const password = field({ name: 'password', label: 'Kata Sandi', type: 'password', required: true, minlength: 8, maxlength: 128, autocomplete: 'new-password', hint: 'Minimal 8 Karakter, Memuat Huruf Dan Angka.' });
    const again = field({ name: 'password_again', label: 'Ulangi Kata Sandi', type: 'password', required: true, minlength: 8, maxlength: 128, autocomplete: 'new-password' });
    const consentError = h('small', { id: 'f-consent-error', class: 'ce-field-error' });
    const consentInput = h('input', { id: 'f-consent', name: 'consent', type: 'checkbox', required: true, 'aria-describedby': 'f-consent-error' });
    const consent: Field = {
      root: h('div', { class: 'ce-field ce-field-consent' }, h('label', { for: 'f-consent' }, consentInput, ' Data Saya Benar Dan Boleh Diperiksa Owner Cak Ed.'), consentError),
      input: consentInput, name: 'consent', value: () => (consentInput.checked ? 'yes' : ''),
      setError: (message) => { consentError.textContent = message ?? ''; consentInput.setAttribute('aria-invalid', message ? 'true' : 'false'); },
    };
    const all = [name, phone, email, password, again, consent];
    const summary = h('p', { class: 'ce-inline-notice ce-inline-notice-danger', role: 'alert', hidden: true });
    const submit = button('Kirim Pendaftaran', { variant: 'primary', full: true, type: 'submit' });
    const idempotencyKey = crypto.randomUUID();
    const formNode = h('form', { class: 'ce-stack', novalidate: true }, ...all.map((item) => item.root), summary, submit);
    formNode.addEventListener('submit', (event) => {
      event.preventDefault();
      summary.hidden = true;
      for (const item of all) item.setError(null);
      const missing = all.filter((item) => item.input.required && item.value() === '');
      if (missing.length) { for (const item of missing) item.setError(item === consent ? 'Wajib Dicentang.' : 'Wajib Diisi.'); missing[0]!.input.focus(); return; }
      if (password.value() !== again.value()) { again.setError('Kata Sandi Tidak Sama.'); again.input.focus(); return; }
      void withBusy(submit, async () => {
        await post('public/staff-invites/' + encodeURIComponent(token) + '/applications', { display_name: name.value(), whatsapp_number: phone.value(), email: email.value(), password: password.value(), consent: true }, { anonymous: true, idempotencyKey });
        shell('Pendaftaran Terkirim', 'Terima Kasih. Owner Akan Memeriksa Pendaftaran Anda.',
          card('Langkah Berikutnya', h('p', { class: 'ce-muted' }, 'Setelah Disetujui, Masuk Dengan Email Dan Kata Sandi Yang Baru Anda Buat. Hubungi Owner Bila Belum Ada Kabar.')),
          button('Ke Halaman Masuk', { variant: 'ghost', full: true, onClick: options.onBack }));
      }, (error) => {
        if (showIssues(all, error)) { summary.hidden = false; summary.textContent = 'Periksa Isian Yang Ditandai Merah.'; }
        else { summary.hidden = false; summary.textContent = error.message; toast(error.message, 'error'); }
      });
    });
    shell('Daftar Sebagai ' + roleName, 'Isi Data Anda. Akun Aktif Setelah Disetujui Owner.', formNode, button('Sudah Punya Akun? Masuk', { variant: 'ghost', full: true, onClick: options.onBack }));
  }
}
