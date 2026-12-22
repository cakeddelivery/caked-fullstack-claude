import { post } from '../ui/api.js';
import { button, field, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { brandHeader } from './login.js';

/**
 * Full-screen gate shown to a new driver who still uses the shared starting password (Owner, 8 Nov 2026).
 * Nothing else in the app is reachable until the password is changed.
 */
export function renderForcePasswordChange(root: HTMLElement, options: { onDone: () => void; onLogout: () => void }): void {
  const current = field({ name: 'current_password', label: 'Kata Sandi Awal', type: 'password', required: true, autocomplete: 'current-password', maxlength: 128, hint: 'Kata Sandi Awal Dari Pesan WhatsApp Persetujuan.' });
  const next = field({ name: 'new_password', label: 'Kata Sandi Baru', type: 'password', required: true, autocomplete: 'new-password', maxlength: 128, minlength: 8, hint: 'Minimal 8 Karakter, Huruf Dan Angka. Jangan Pakai Email Atau Nomor WhatsApp.', hintKeep: true });
  const confirm = field({ name: 'confirm_password', label: 'Ulangi Kata Sandi Baru', type: 'password', required: true, autocomplete: 'new-password', maxlength: 128 });
  const fields = [current, next, confirm];
  const submit = button('Simpan Kata Sandi Baru', { variant: 'primary', type: 'submit', full: true });
  const form = h('form', { class: 'ce-form', novalidate: true }, fields.map((item) => item.root), submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    for (const item of fields) item.setError(null);
    if (!current.value()) { current.setError('Isi Kata Sandi Awal.'); return; }
    if (next.value().length < 8) { next.setError('Kata Sandi Minimal 8 Karakter.'); return; }
    if (!/[A-Za-z]/.test(next.value()) || !/\d/.test(next.value())) { next.setError('Kata Sandi Harus Memuat Huruf Dan Angka.'); return; }
    if (next.value() === current.value()) { next.setError('Kata Sandi Baru Harus Berbeda Dari Kata Sandi Awal.'); return; }
    if (next.value() !== confirm.value()) { confirm.setError('Kata Sandi Tidak Sama.'); return; }
    void withBusy(submit, async () => {
      await post('auth/password/first-change', { current_password: current.value(), new_password: next.value() });
      toast('Kata Sandi Berhasil Diganti.', 'success');
      options.onDone();
    }, (error) => { (error.code === 'INVALID_CREDENTIALS' ? current : next).setError(error.message); });
  });
  mount(root, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' },
    brandHeader('GANTI KATA SANDI', 'Wajib Dilakukan Sebelum Memakai Aplikasi.'),
    h('div', { class: 'ce-auth-body' },
      h('p', { class: 'ce-muted ce-keep' }, 'Demi Keamanan Data, Kata Sandi Awal Harus Diganti Sekarang. Jangan Bagikan Kata Sandi Ke Siapa Pun.'),
      form,
      button('Keluar', { onClick: options.onLogout })))));
}
