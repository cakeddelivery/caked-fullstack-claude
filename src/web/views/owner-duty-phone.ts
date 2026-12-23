import { get, patch, post } from '../ui/api.js';
import { badge, button, confirmDialog, emptyState, errorState, field, hubHead, openDialog, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';

type Account = { id: string; username: string; status: 'ACTIVE' | 'INACTIVE'; last_login_at: string | null };

/** The Owner makes and manages the one account of HP Cak Ed (Cak Ed, 23 Des 2026); see src/modules/hr/duty-phone-account.ts. */
export function renderOwnerDutyPhone(host: HTMLElement): void {
  const box = h('div', { class: 'ce-stack' }, skeleton(1));

  function openForm(account: Account | null): void {
    const secret = field({ name: 'password', label: account ? 'Kata Sandi Baru' : 'Kata Sandi', type: 'password', required: true, maxlength: 128, autocomplete: 'new-password', hint: 'Minimal 8 Karakter, Berisi Huruf Dan Angka.' });
    const submit = button('Simpan', { variant: 'primary', icon: 'check', type: 'submit', full: true });
    const form = h('form', { class: 'ce-form', novalidate: true, onSubmit: (event: Event) => {
      event.preventDefault();
      secret.setError(null);
      const typed = secret.value();
      if (typed.length < 8 || !/[A-Za-z]/.test(typed) || !/\d/.test(typed)) { secret.setError('Minimal 8 Karakter, Berisi Huruf Dan Angka.'); return; }
      void withBusy(submit, async () => {
        const { data } = account ? await patch<Account>('owner/duty-phone', { password: typed }) : await post<Account>('owner/duty-phone', { password: typed });
        dialog.close();
        toast(account ? 'Kata Sandi Diganti. HP Perlu Masuk Lagi.' : 'Akun HP Cak Ed Dibuat.', 'success');
        paint(data);
      }, (error) => toast(error.message, 'error'));
    } }, h('p', { class: 'ce-muted ce-keep' }, 'Masuk Di HP Cak Ed Dengan Username ', h('strong', null, 'hpcaked'), ' Dan Kata Sandi Ini.'), secret.root, submit);
    const dialog = openDialog({ title: account ? 'Ganti Kata Sandi HP Cak Ed' : 'Buat Akun HP Cak Ed', variant: 'modal', body: form });
  }

  function paint(account: Account | null): void {
    if (!account) {
      mount(box, emptyState('key', 'Akun HP Cak Ed Belum Dibuat', 'Setelah Dibuat, Laporan Shift Diisi Di HP Cak Ed Dan Absen Pulang Menunggu Laporan Itu.', button('Buat Akun', { variant: 'primary', icon: 'plus', onClick: () => openForm(null) })));
      return;
    }
    const active = account.status === 'ACTIVE';
    mount(box, h('article', { class: 'ce-list-item' },
      h('div', null, h('strong', null, 'HP Cak Ed'), badge(active ? 'Aktif' : 'Nonaktif', active ? 'success' : 'neutral'), h('small', { class: 'ce-block' }, 'Username ' + account.username), h('small', { class: 'ce-block' }, account.last_login_at ? 'Terakhir Masuk ' + dateTime(account.last_login_at) : 'Belum Pernah Masuk')),
      h('div', { class: 'ce-row' }, button('Ganti Kata Sandi', { size: 'sm', variant: 'secondary', icon: 'key', onClick: () => openForm(account) }),
        button(active ? 'Nonaktifkan' : 'Aktifkan', { size: 'sm', variant: 'ghost', onClick: (_event, target) => {
          void confirmDialog(active ? 'Nonaktifkan HP Cak Ed?' : 'Aktifkan HP Cak Ed?', active ? 'HP Langsung Keluar. Laporan Shift Kembali Diisi Di Akun Pribadi Saat Absen Pulang.' : 'Laporan Shift Diisi Di HP Cak Ed, Dan Absen Pulang Menunggu Laporan Itu.', active ? 'Nonaktifkan' : 'Aktifkan', active).then((ok) => {
            if (ok) void withBusy(target, async () => { paint((await patch<Account>('owner/duty-phone', { status: active ? 'INACTIVE' : 'ACTIVE' })).data); toast(active ? 'HP Cak Ed Dinonaktifkan.' : 'HP Cak Ed Diaktifkan.', 'success'); }, (error) => toast(error.message, 'error'));
          });
        } }))));
  }

  async function load(): Promise<void> {
    try { paint((await get<Account | null>('owner/duty-phone')).data); }
    catch (error) { mount(box, errorState(error instanceof Error ? error.message : 'Akun Belum Dapat Dimuat.', () => { void load(); })); }
  }
  mount(host, h('div', { class: 'ce-stack' }, hubHead('Satu Akun Untuk HP Yang Dipegang Admin Bertugas: Verifikasi Top-up Dan Laporan Shift.'), box));
  void load();
}
