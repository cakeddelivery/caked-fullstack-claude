import { get, post, put } from '../ui/api.js';
import { badge, button, card, confirmDialog, errorState, field, friendlyError, keyValues, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';

type WaLogin = {
  configured: boolean; enabled: boolean; number: string | null; own_device: boolean; device_state: 'CONNECTED' | 'DISCONNECTED' | 'TOKEN_REJECTED' | 'UNREACHABLE' | null;
  received_at: string | null; received_from: string | null; shown: boolean; without_other_way: { total: number; names: string[] }; webhook_url?: string;
};

const DEVICE: Record<NonNullable<WaLogin['device_state']>, [string, 'success' | 'danger' | 'warning']> = {
  CONNECTED: ['Terhubung', 'success'], DISCONNECTED: ['Terputus', 'danger'], TOKEN_REJECTED: ['Token Ditolak', 'danger'], UNREACHABLE: ['Fonnte Tidak Terjangkau', 'warning'],
};
const PATH = 'admin/settings/whatsapp-login';

/** Owner card for the reversed WhatsApp sign-in: receiving number, webhook address, proof that a message really arrives, then the switch. */
export function waLoginCard(host: HTMLElement): void {
  const load = async () => {
    try { const { data } = await get<WaLogin>(PATH); draw(data); }
    catch (error) { mount(host, card('Login WhatsApp Terbalik', errorState(friendlyError(error as never), () => { void load(); }))); }
  };
  const draw = (state: WaLogin) => {
    const notice = h('div', { class: 'ce-inline-notice ce-inline-notice-danger', role: 'status', hidden: true });
    const fail = (error: Parameters<typeof friendlyError>[0]) => { notice.hidden = false; notice.textContent = friendlyError(error); };
    const token = field({ name: 'wa_login_token', label: 'Token Perangkat Penerima', type: 'password', autocomplete: 'off', maxlength: 200, placeholder: state.own_device ? 'Token Tersimpan. Tempel Yang Baru Untuk Mengganti.' : 'Kosongkan Untuk Memakai Nomor Fonnte Utama', hint: 'Sebaiknya Nomor Khusus, Bukan Nomor Yang Mengirim Notifikasi. Token Disimpan Terenkripsi.' });
    const connect = button(state.configured ? 'Tampilkan Alamat Webhook' : 'Hubungkan Nomor', { variant: state.configured ? 'secondary' : 'primary', icon: 'check', onClick: (_event, self) => {
      void withBusy(self, async () => { const { data } = await put<WaLogin>(PATH, token.value() ? { token: token.value() } : {}); toast('Nomor Penerima Tersimpan.', 'success'); draw(data); }, fail);
    } });
    const rotate = button('Ganti Kunci Webhook', { icon: 'refresh', onClick: (_event, self) => {
      void (async () => {
        if (!(await confirmDialog('Ganti Kunci Webhook?', 'Alamat Lama Langsung Mati. Tombol Masuk Dengan WhatsApp Disembunyikan Sampai Alamat Baru Dipasang Di Fonnte Dan Satu Pesan Masuk Diterima.', 'Ganti', true))) return;
        await withBusy(self, async () => { const { data } = await post<WaLogin>(PATH + '/rotate', {}); toast('Kunci Baru Dibuat.', 'success'); draw(data); }, fail);
      })();
    } });
    const toggle = button(state.enabled ? 'Matikan' : 'Nyalakan', { variant: state.enabled ? 'danger' : 'primary', icon: state.enabled ? 'cross' : 'check', onClick: (_event, self) => {
      void (async () => {
        const stuck = state.without_other_way.total;
        const body = state.enabled ? 'Login Kembali Ke Cara Lama (Kode Dikirim Dari Nomor Cak Ed).'
          : 'Kode Login Tidak Lagi Dikirim. Pelanggan Dan Merchant Mengirim Pesan Ke Nomor Ini, Admin Dan Driver Memakai Google Atau Username.' + (stuck ? ' ' + stuck + ' Akun Admin/Driver Belum Punya Kata Sandi Maupun Email Dan Tidak Akan Bisa Masuk.' : '');
        if (!(await confirmDialog(state.enabled ? 'Matikan Login WhatsApp Terbalik?' : 'Nyalakan Login WhatsApp Terbalik?', body, state.enabled ? 'Matikan' : 'Nyalakan', state.enabled || stuck > 0))) return;
        await withBusy(self, async () => { const { data } = await put<WaLogin>(PATH + '/enabled', { enabled: !state.enabled }); toast(data.enabled ? 'Login WhatsApp Terbalik Dinyalakan.' : 'Login WhatsApp Terbalik Dimatikan.', 'success'); draw(data); }, fail);
      })();
    } });
    toggle.disabled = !state.enabled && !state.received_at;
    const url = state.webhook_url;
    const copy = url ? button('Salin Alamat', { icon: 'copy', onClick: () => { void navigator.clipboard.writeText(url).then(() => toast('Alamat Webhook Disalin.', 'success'), () => toast('Tidak Bisa Menyalin. Blok Alamatnya Lalu Salin.', 'error')); } }) : null;
    const device = state.device_state ? DEVICE[state.device_state] : null;
    const stuck = state.without_other_way;
    mount(host, card('Login WhatsApp Terbalik', h('div', { class: 'ce-stack' },
      h('div', { class: 'ce-switch-row' },
        h('div', null, h('strong', null, 'Status '), state.enabled ? badge('Menyala', 'success') : badge('Mati', 'warning'),
          h('p', { class: 'ce-muted ce-desc-hide' }, 'Pelanggan Dan Merchant Mengirim Kode Ke Nomor Cak Ed. Tidak Ada Pesan Yang Dikirim Dari Nomor Cak Ed.')), toggle),
      keyValues([
        ['Nomor Penerima', state.number ?? 'Belum Dihubungkan'],
        ['Perangkat Fonnte', device ? badge(device[0], device[1]) : '-'],
        ['Pesan Masuk Terakhir', state.received_at ? dateTime(state.received_at) + ' · ' + (state.received_from ?? '-') : badge('Belum Ada', 'warning')],
        ['Tombol Di Halaman Login', state.shown ? badge('Tampil', 'success') : badge('Disembunyikan', state.enabled ? 'danger' : 'neutral')],
      ]),
      stuck.total ? h('div', { class: 'ce-inline-notice ce-inline-notice-danger ce-keep' }, stuck.total + ' Akun Admin/Driver Belum Punya Kata Sandi Maupun Email: ' + stuck.names.join(', ') + (stuck.total > stuck.names.length ? ', Dan Lainnya' : '') + '. Lengkapi Dulu Supaya Mereka Tetap Bisa Masuk.') : null,
      url ? h('div', { class: 'ce-stack' }, h('strong', null, 'Alamat Webhook (Rahasia)'), h('div', { class: 'ce-wa-message' }, url), h('p', { class: 'ce-muted ce-keep' }, 'Tempel Di Dasbor Fonnte, Menu Device, Edit, Kolom Webhook. Nyalakan Autoread, Lalu Kirim Satu Pesan Bebas Ke Nomor Penerima Dan Ketuk Periksa Lagi. Jangan Bagikan Alamat Ini: Siapa Pun Yang Memegangnya Bisa Memalsukan Pesan Masuk.'), copy) : null,
      token.root, notice,
      h('div', { class: 'ce-import-actions' }, connect, button('Periksa Lagi', { icon: 'refresh', onClick: (_event, self) => { void withBusy(self, load); } }), state.configured ? rotate : null))));
  };
  mount(host, skeleton(4));
  void load();
}
