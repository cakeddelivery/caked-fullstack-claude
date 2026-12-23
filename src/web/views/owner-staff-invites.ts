import { get, patch, post } from '../ui/api.js';
import { badge, button, card, confirmDialog, emptyState, errorState, field, keyValues, openDialog, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateOnly, dateTime } from '../ui/format.js';
import { createListLoader, type LoadMode } from '../ui/list-loader.js';
import { liveRefresh } from '../ui/realtime.js';
import type { AppContext } from '../session.js';

type RoleOption = { code: string; name: string };
type Invite = { token: string; path: string; rotated_at: string | null; roles: RoleOption[] };
type Application = {
  id: string; role_code: string; role_name: string; status: string; display_name: string; whatsapp_number: string; email: string; submitted_at: string; reviewed_at: string | null; review_note: string | null;
  nickname: string | null; address_text: string | null; birth_place: string | null; birth_date: string | null; nik: string | null; sim_file_id: string | null; sim_expires_on: string | null;
};
type Tab = 'PENDING' | 'APPROVED';

/** Owner panel: the one permanent staff registration link, the applicants waiting for verification, and accepted staff whose Posisi HRD or the Owner can still change. */
export function renderOwnerStaffInvites(host: HTMLElement, app: AppContext): void {
  const isOwner = app.identity.permissions.includes('owner.users.manage');
  let roles: RoleOption[] = [{ code: 'OPS_ADMIN', name: 'Admin OPS' }, { code: 'HRD', name: 'HRD' }, { code: 'FINANCE_ADMIN', name: 'Admin Keuangan' }];
  let tab: Tab = 'PENDING';
  const linkHost = h('div', { class: 'ce-stack' }, skeleton(2));
  const listHost = h('div', { class: 'ce-stack' }, skeleton(2));
  const tabsHost = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Status Pelamar' });

  async function loadLink(): Promise<void> {
    try {
      const { data } = await get<Invite>('owner/staff-invite');
      roles = data.roles;
      const url = window.location.origin + data.path;
      const box = field({ name: 'staff-link', label: 'Link Pendaftaran Staf', value: url, hint: data.rotated_at ? 'Terakhir Diganti ' + dateTime(data.rotated_at) + '.' : 'Link Tetap — Tidak Kedaluwarsa Dan Tidak Berubah Kecuali Anda Menggantinya.' });
      (box.input as HTMLInputElement).readOnly = true;
      mount(linkHost, card('Satu Link Untuk Semua Staf', [box.root, h('div', { class: 'ce-row' },
        button('Salin Link', { variant: 'primary', icon: 'file', onClick: () => { void navigator.clipboard.writeText(url).then(() => toast('Link Pendaftaran Disalin.', 'success'), () => { (box.input as HTMLInputElement).select(); toast('Salin Manual Dari Kotak Link.', 'info'); }); } }),
        isOwner ? button('Ganti Link', { variant: 'ghost', icon: 'refresh', onClick: (_event, target) => { void resetLink(target); } }) : null)]));
    } catch (error) { mount(linkHost, errorState(error instanceof Error ? error.message : 'Link Belum Dapat Dimuat.', () => { void loadLink(); })); }
  }

  async function resetLink(target: HTMLButtonElement): Promise<void> {
    const ok = await confirmDialog('Ganti Link Pendaftaran?', 'Link Yang Lama Langsung Tidak Berlaku. Pelamar Yang Sudah Mendaftar Tetap Ada Di Daftar.', 'Ganti Link', true);
    if (!ok) return;
    await withBusy(target, async () => { await post('owner/staff-invite/reset', {}); toast('Link Baru Dibuat. Bagikan Link Yang Baru.', 'success'); await loadLink(); }, (error) => toast(error.message, 'error'));
  }

  // HRD verifies applicants but only the Owner may give or change the HRD and Admin Keuangan Posisi (audit 19 Des 2026, N28).
  const ownerOnly = ['HRD', 'FINANCE_ADMIN'];
  const roleField = (value: string) => { const shown = roles.filter((role) => isOwner || !ownerOnly.includes(role.code) || role.code === value); const item = field({ name: 'role_code', label: 'Posisi', required: true, options: shown.map((role) => ({ value: role.code, label: role.name })), ...(isOwner ? {} : { hint: 'Posisi HRD Dan Admin Keuangan Hanya Bisa Ditetapkan Owner.' }) }); item.input.value = value; return item; };

  function detail(row: Application, mode: 'review' | 'view'): void {
    const jabatan = roleField(row.role_code);
    const note = field({ name: 'note', label: row.status === 'PENDING' ? 'Catatan (Wajib Saat Menolak)' : 'Catatan', multiline: true, maxlength: 500 });
    const info = card('Data Pelamar', keyValues([['Nama', row.display_name], ['Nama Panggilan', row.nickname ?? '—'], ['NIK', row.nik ?? '—'], ['Tempat, Tanggal Lahir', (row.birth_place ?? '—') + ', ' + (row.birth_date ? dateOnly(row.birth_date) : '—')], ['Alamat Lengkap', row.address_text ?? '—'], ['WhatsApp', row.whatsapp_number], ['Email', row.email], ['Mendaftar', dateTime(row.submitted_at)]]));
    const sim = card('SIM', [keyValues([['Masa Berlaku', row.sim_expires_on ? dateOnly(row.sim_expires_on) : '—']]), row.sim_file_id ? authImage(row.sim_file_id, 'Foto SIM ' + row.display_name) : h('p', { class: 'ce-muted ce-keep' }, 'Foto SIM Tidak Ada.')]);
    const footer = row.status === 'PENDING' ? [
      button('Tolak', { variant: 'danger', onClick: (_event, target) => {
        note.setError(null);
        if (note.value().trim().length < 3) { note.setError('Isi Alasan Penolakan.'); return; }
        void withBusy(target, async () => { await post('owner/staff-applications/' + row.id + '/reject', { note: note.value().trim() }); dialog.close(); toast('Pendaftaran Ditolak.', 'success'); await loadList(); }, (error) => toast(error.message, 'error'));
      } }),
      button('Setujui', { variant: 'primary', icon: 'check', onClick: (_event, target) => {
        void withBusy(target, async () => {
          const { data } = await post<{ login_email: string; initial_password: string }>('owner/staff-applications/' + row.id + '/approve', { role_code: jabatan.value(), ...(note.value().trim() ? { note: note.value().trim() } : {}) });
          dialog.close(); toast('Akun Staf Dibuat Sebagai ' + (roles.find((role) => role.code === jabatan.value())?.name ?? '') + '.', 'success'); await loadList();
          showCredentials(row, data.login_email, data.initial_password);
        }, (error) => toast(error.message, 'error'));
      } }),
    ] : [
      button('Simpan Posisi', { variant: 'primary', onClick: (_event, target) => {
        if (jabatan.value() === row.role_code) { dialog.close(); return; }
        void withBusy(target, async () => { await patch('owner/staff-applications/' + row.id + '/role', { role_code: jabatan.value() }); dialog.close(); toast('Posisi Diubah.', 'success'); await loadList(); }, (error) => toast(error.message, 'error'));
      } }),
    ];
    const dialog = openDialog({ title: (mode === 'review' ? 'Verifikasi ' : 'Detail ') + row.display_name, variant: 'drawer', body: h('div', { class: 'ce-stack' }, info, sim,
      h('p', { class: 'ce-hint ce-desc-hide' }, row.status === 'PENDING' ? 'Periksa Data Dan Foto SIM, Sesuaikan Posisi Bila Perlu, Lalu Setujui Atau Tolak.' : 'Mengubah Posisi Mencabut Posisi Lama Dan Memberi Posisi Baru Pada Akun Yang Sama.'),
      jabatan.root, row.status === 'PENDING' ? note.root : null), footer });
  }

  /** Shown once after approval: the WhatsApp message with the same details was queued, this is the fallback if it does not arrive. */
  function showCredentials(row: Application, email: string, password: string): void {
    const dialog = openDialog({ title: 'Akun Dibuat: ' + row.display_name, body: h('div', { class: 'ce-stack' },
      h('p', null, 'Pesan WhatsApp Berisi Link Masuk Dan Kata Sandi Awal Sudah Dikirim Ke ' + row.whatsapp_number + '. Bila Belum Sampai, Berikan Data Ini Langsung. Kata Sandi Awal Hanya Tampil Sekali Ini; Staf Wajib Memasang Kata Sandi Baru Saat Masuk Pertama.'),
      keyValues([['Link Masuk', window.location.origin], ['Email', email], ['Kata Sandi Awal', password]])), footer: [
      button('Salin Data Masuk', { onClick: () => { void navigator.clipboard.writeText('Link: ' + window.location.origin + '\nEmail: ' + email + '\nKata sandi awal: ' + password).then(() => toast('Data Masuk Disalin.', 'success'), () => toast('Salin Manual Dari Layar.', 'info')); } }),
      button('Selesai', { variant: 'primary', onClick: () => dialog.close() }),
    ] });
  }

  function paintTabs(): void {
    mount(tabsHost, [['PENDING', 'Menunggu Verifikasi'], ['APPROVED', 'Sudah Diterima']].map(([key, label]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === key), onClick: () => { tab = key as Tab; void loadList(); } }, label!)));
  }

  const loadList: (mode?: LoadMode) => Promise<void> = createListLoader({
    read: async () => (await get<Application[]>('owner/staff-applications?status=' + tab)).data,
    wait: () => { paintTabs(); mount(listHost, skeleton(2)); },
    draw: (data) => {
      if (!data.length) { mount(listHost, emptyState('users', tab === 'PENDING' ? 'Belum Ada Pelamar' : 'Belum Ada Staf Diterima', tab === 'PENDING' ? 'Pendaftar Dari Link Di Atas Muncul Di Sini Untuk Diverifikasi.' : 'Staf Yang Disetujui Tampil Di Sini; Posisinya Masih Bisa Diubah.')); return; }
      mount(listHost, data.map((row) => h('article', { class: 'ce-list-item' },
        h('div', null, h('strong', null, row.display_name), badge(row.role_name, 'neutral'), h('small', { class: 'ce-block' }, row.whatsapp_number + ' · ' + row.email), h('small', { class: 'ce-block' }, 'Mendaftar ' + dateTime(row.submitted_at))),
        button(tab === 'PENDING' ? 'Verifikasi' : 'Ubah Posisi', { size: 'sm', variant: tab === 'PENDING' ? 'primary' : 'secondary', icon: tab === 'PENDING' ? 'check' : 'sliders', onClick: () => detail(row, tab === 'PENDING' ? 'review' : 'view') }))));
    },
    fail: (error) => { mount(listHost, errorState(error instanceof Error ? error.message : 'Daftar Belum Dapat Dimuat.', () => { void loadList(); })); },
  });

  mount(host, h('div', { class: 'ce-stack' },
    h('p', { class: 'ce-hint ce-desc-hide' }, 'Bagikan Satu Link Ini Ke Calon Staf. Pelamar Memilih Posisi Sendiri Dan Mengisi Data Lengkap; Owner Atau HRD Memverifikasi Lalu Menyetujui; Posisi HRD Dan Admin Keuangan Hanya Owner Yang Menetapkan.'),
    linkHost, card('Pelamar Dan Staf', [tabsHost, listHost])));
  void loadLink(); void loadList();
  liveRefresh(listHost, ['review'], () => loadList('quiet'), 60_000);
}
