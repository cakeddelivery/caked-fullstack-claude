import { get, post } from '../ui/api.js';
import { badge, button, card, confirmDialog, emptyState, errorState, field, keyValues, openDialog, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';
import type { AppContext } from '../session.js';

type Invite = { role_code: string; role_name: string; token: string; path: string; rotated_at: string | null };
type Application = { id: string; role_code: string; role_name: string; status: string; display_name: string; whatsapp_number: string; email: string; submitted_at: string; reviewed_at: string | null; review_note: string | null };

const fullLink = (invite: Invite) => window.location.origin + invite.path;

/** Owner panel: one permanent registration link per staff role (Admin OPS, HRD, Admin Keuangan) and the applicants waiting for approval. */
export function renderOwnerStaffInvites(host: HTMLElement, _app: AppContext): void {
  const linksHost = h('div', { class: 'ce-stack' }, skeleton(3));
  const listHost = h('div', { class: 'ce-stack' }, skeleton(2));

  async function loadLinks(): Promise<void> {
    try {
      const { data } = await get<Invite[]>('owner/staff-invites');
      mount(linksHost, data.map((invite) => {
        const url = fullLink(invite);
        const box = field({ name: 'link-' + invite.role_code, label: 'Link Pendaftaran', value: url, hint: invite.rotated_at ? 'Terakhir Diganti ' + dateTime(invite.rotated_at) + '.' : 'Link Tetap — Tidak Kedaluwarsa Dan Tidak Berubah Kecuali Anda Menggantinya.' });
        (box.input as HTMLInputElement).readOnly = true;
        return card(invite.role_name, [box.root, h('div', { class: 'ce-row' },
          button('Salin Link', { variant: 'primary', icon: 'file', onClick: () => { void navigator.clipboard.writeText(url).then(() => toast('Link ' + invite.role_name + ' Disalin.', 'success'), () => { (box.input as HTMLInputElement).select(); toast('Salin Manual Dari Kotak Link.', 'info'); }); } }),
          button('Ganti Link', { variant: 'ghost', icon: 'refresh', onClick: (_event, target) => { void resetLink(invite, target); } }))]);
      }));
    } catch (error) { mount(linksHost, errorState(error instanceof Error ? error.message : 'Link Belum Dapat Dimuat.', () => { void loadLinks(); })); }
  }

  async function resetLink(invite: Invite, target: HTMLButtonElement): Promise<void> {
    const ok = await confirmDialog('Ganti Link ' + invite.role_name + '?', 'Link Yang Lama Langsung Tidak Berlaku. Pelamar Yang Sudah Mendaftar Tetap Ada Di Daftar Menunggu.', 'Ganti Link', true);
    if (!ok) return;
    await withBusy(target, async () => { await post('owner/staff-invites/' + invite.role_code + '/reset', {}); toast('Link Baru Dibuat. Bagikan Link Yang Baru.', 'success'); await loadLinks(); }, (error) => toast(error.message, 'error'));
  }

  function decide(row: Application, mode: 'approve' | 'reject'): void {
    const note = field({ name: 'note', label: mode === 'reject' ? 'Alasan Penolakan' : 'Catatan (Opsional)', multiline: true, maxlength: 500, required: mode === 'reject' });
    const dialog = openDialog({ title: (mode === 'approve' ? 'Setujui ' : 'Tolak ') + row.display_name, body: h('div', { class: 'ce-stack' }, h('p', null, mode === 'approve' ? 'Akun ' + row.role_name + ' Dibuat. Pelamar Masuk Dengan Email Dan Kata Sandi Yang Ia Pilih.' : 'Pendaftaran Ditolak Dan Tidak Membuat Akun.'), note.root), footer: [
      button('Batal', { onClick: () => dialog.close() }),
      button(mode === 'approve' ? 'Setujui' : 'Tolak', { variant: mode === 'approve' ? 'primary' : 'danger', onClick: (_event, target) => {
        note.setError(null);
        if (mode === 'reject' && note.value().trim().length < 3) { note.setError('Isi Alasan Penolakan.'); return; }
        void withBusy(target, async () => {
          await post('owner/staff-applications/' + row.id + '/' + mode, note.value().trim() ? { note: note.value().trim() } : {});
          dialog.close(); toast(mode === 'approve' ? 'Akun Staf Dibuat.' : 'Pendaftaran Ditolak.', 'success'); await loadList();
        }, (error) => toast(error.message, 'error'));
      } }),
    ] });
  }

  async function loadList(): Promise<void> {
    try {
      const { data } = await get<Application[]>('owner/staff-applications?status=PENDING');
      if (!data.length) { mount(listHost, emptyState('users', 'Belum Ada Pelamar', 'Pendaftar Dari Link Di Atas Muncul Di Sini Untuk Anda Setujui.')); return; }
      mount(listHost, data.map((row) => h('article', { class: 'ce-list-item' },
        h('div', null, h('strong', null, row.display_name), badge(row.role_name, 'neutral'), keyValues([['WhatsApp', row.whatsapp_number], ['Email', row.email], ['Mendaftar', dateTime(row.submitted_at)]])),
        h('div', { class: 'ce-row' }, button('Setujui', { size: 'sm', variant: 'primary', icon: 'check', onClick: () => decide(row, 'approve') }), button('Tolak', { size: 'sm', variant: 'ghost', onClick: () => decide(row, 'reject') })))));
    } catch (error) { mount(listHost, errorState(error instanceof Error ? error.message : 'Daftar Pelamar Belum Dapat Dimuat.', () => { void loadList(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    h('p', { class: 'ce-hint' }, 'Bagikan Link Sesuai Peran. Link Bersifat Tetap. Pendaftar Tidak Langsung Punya Akun: Anda Menyetujuinya Dulu Di Bawah.'),
    linksHost, card('Pelamar Menunggu Persetujuan', listHost)));
  void loadLinks(); void loadList();
}
