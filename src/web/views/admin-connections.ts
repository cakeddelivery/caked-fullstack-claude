import { get, put, request } from '../ui/api.js';
import { badge, button, card, confirmDialog, errorState, field, friendlyError, keyValues, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';

type Messaging = {
  source: 'database' | 'environment' | 'none'; provider: string | null; ready: boolean; token_saved: boolean; environment_token: boolean;
  device: { at: string; connected: boolean; name: string | null; number: string | null } | null; last_test: { at: string; ok: boolean; message: string } | null;
};
type TestResult = { valid: boolean; connected: boolean; device_name: string | null; message: string; sent: { ok: boolean; message: string } | null };
type SystemStatus = {
  environment: string;
  database: { ok: boolean; latency_ms: number | null; version: string | null; size_bytes: number | null; migrations: number | null; message: string };
  storage: { kind: 'LOCAL' | 'R2'; label: string; bucket: string | null; files: number; total_bytes: number; ok: boolean; message: string };
  messaging: Messaging;
};

const SOURCE_LABEL: Record<Messaging['source'], string> = { database: 'Disimpan di pengaturan ini (terenkripsi)', environment: 'File konfigurasi server (.env)', none: 'Belum dikonfigurasi' };
const size = (bytes: number | null): string => (bytes === null ? '-' : bytes >= 1_073_741_824 ? (bytes / 1_073_741_824).toFixed(2) + ' GB' : bytes >= 1_048_576 ? (bytes / 1_048_576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB');
const when = (iso: string): string => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });

// ---- WhatsApp (Fonnte) --------------------------------------------------------------------------

export async function whatsappTab(host: HTMLElement): Promise<void> {
  const draw = (state: Messaging) => {
    const token = field({ name: 'token', label: 'Token perangkat Fonnte', type: 'password', autocomplete: 'off', maxlength: 200, placeholder: state.token_saved ? 'Token tersimpan. Tempel token baru untuk menggantinya.' : 'Tempel token dari dasbor Fonnte', hint: 'Diperiksa ke Fonnte lebih dulu, disimpan terenkripsi, dan tidak pernah ditampilkan lagi.' });
    const target = field({ name: 'to', label: 'Nomor WhatsApp tujuan tes', type: 'tel', inputmode: 'tel', maxlength: 16, placeholder: '0812xxxxxxxx', hint: 'Isi untuk mengirim satu pesan tes. Kosongkan untuk hanya memeriksa koneksi.' });
    const notice = h('div', { class: 'ce-inline-notice', role: 'status', hidden: true });
    const say = (message: string, danger = false) => { notice.hidden = false; notice.className = 'ce-inline-notice' + (danger ? ' ce-inline-notice-danger' : ''); notice.textContent = message; };
    const reload = async () => { const { data } = await get<Messaging>('admin/settings/messaging'); draw(data); };

    const save = button('Simpan token', { variant: 'primary', icon: 'check', onClick: (_event, self) => {
      if (!token.value()) { token.setError('Token wajib diisi.'); return; }
      token.setError(null);
      void withBusy(self, async () => {
        const { data } = await put<Messaging & { message: string }>('admin/settings/messaging', { token: token.value() });
        toast('Token tersimpan. ' + data.message, 'success');
        draw(data);
      }, (error) => say(friendlyError(error), true));
    } });
    const check = button('Periksa koneksi', { icon: 'refresh', onClick: (_event, self) => {
      void withBusy(self, async () => {
        const { data } = await request<TestResult>('POST', 'admin/settings/messaging/test', { body: target.value() ? { to: target.value() } : {} });
        say(data.message + (data.sent ? ' ' + data.sent.message : ''), !data.valid || Boolean(data.sent && !data.sent.ok) || !data.connected);
        await reload();
      }, (error) => say(friendlyError(error), true));
    } });
    const remove = button('Hapus token tersimpan', { variant: 'danger', icon: 'cross', onClick: (_event, self) => {
      void (async () => {
        if (!(await confirmDialog('Hapus token?', 'Pengiriman WhatsApp beralih ke token di file konfigurasi server. Bila tidak ada, OTP dan invoice tidak akan terkirim.', 'Hapus', true))) return;
        await withBusy(self, async () => { await request<Messaging>('DELETE', 'admin/settings/messaging'); toast('Token dihapus.', 'success'); await reload(); }, (error) => say(friendlyError(error), true));
      })();
    } });

    const device = state.device;
    mount(host, h('div', { class: 'ce-stack' },
      card('Koneksi WhatsApp (Fonnte)', h('div', { class: 'ce-stack' },
        keyValues([
          ['Status', state.ready ? badge('Siap mengirim', 'success') : badge('Belum dikonfigurasi', 'warning')],
          ['Penyedia aktif', state.provider ?? '-'],
          ['Sumber pengaturan', SOURCE_LABEL[state.source]],
          ['Perangkat WhatsApp', device ? h('span', null, device.connected ? badge('Terhubung', 'success') : badge('Terputus', 'danger'), ' ', [device.name, device.number].filter(Boolean).join(' · ')) : 'Belum diperiksa'],
          ['Pemeriksaan terakhir', device ? when(device.at) : '-'],
          ['Pesan tes terakhir', state.last_test ? (state.last_test.ok ? 'Berhasil' : 'Gagal: ' + state.last_test.message) + ' (' + when(state.last_test.at) + ')' : '-'],
        ]),
        state.source === 'environment' ? h('p', { class: 'ce-muted' }, state.provider === 'Fonnte' ? 'Saat ini memakai token Fonnte dari file konfigurasi server. Menyimpan token di sini akan menggantikannya tanpa perlu restart.' : 'Saat ini memakai penyedia OTP dari file konfigurasi server (bukan Fonnte, mis. penerima OTP lokal untuk uji coba). Menyimpan token Fonnte di sini akan menggantikannya: kode OTP dan invoice langsung dikirim lewat WhatsApp sungguhan.') : null,
        token.root, target.root, notice,
        h('div', { class: 'ce-import-actions' }, save, check, state.token_saved ? remove : null))),
      card('Panduan singkat', h('div', { class: 'ce-stack' },
        h('p', { class: 'ce-muted' }, '1. Masuk ke dasbor Fonnte, tambahkan perangkat, lalu pindai kode QR dengan WhatsApp nomor Cak Ed. 2. Salin token perangkat dan tempel di atas. 3. Kirim pesan tes ke nomor Anda sendiri.'),
        h('p', { class: 'ce-muted' }, 'Fonnte memakai WhatsApp tidak resmi. Gunakan nomor khusus (bukan nomor pribadi Owner), jangan kirim massal, dan siapkan cadangan bila nomor dibatasi. OTP login dan invoice memakai token yang sama.')))));
  };
  mount(host, skeleton(4));
  const { data } = await get<Messaging>('admin/settings/messaging');
  draw(data);
}

// ---- System status ------------------------------------------------------------------------------

export async function systemTab(host: HTMLElement): Promise<void> {
  const load = async () => {
    mount(host, skeleton(5));
    try {
      const { data } = await get<SystemStatus>('admin/system/status');
      const db = data.database; const media = data.storage;
      mount(host, h('div', { class: 'ce-stack' },
        card('Database', keyValues([
          ['Status', db.ok ? badge('Terhubung', 'success') : badge('Terputus', 'danger')],
          ['Versi', db.version ?? '-'], ['Waktu respons', db.latency_ms === null ? '-' : db.latency_ms + ' ms'], ['Ukuran data', size(db.size_bytes)], ['Migrasi terpasang', db.migrations === null ? '-' : String(db.migrations)], ['Lingkungan', data.environment],
        ]), { action: button('Periksa ulang', { icon: 'refresh', onClick: () => { void load(); } }) }),
        card('Penyimpanan media', keyValues([
          ['Status', media.ok ? badge('Terhubung', 'success') : badge('Bermasalah', 'danger')],
          ['Jenis', media.label], ['Bucket', media.bucket ?? '-'], ['Jumlah berkas', String(media.files)], ['Total ukuran', size(media.total_bytes)], ['Keterangan', media.message],
        ])),
        card('Cara mengubah koneksi database dan penyimpanan', h('div', { class: 'ce-stack' },
          h('p', { class: 'ce-muted' }, 'Alamat database dan kunci penyimpanan (R2) sengaja tidak diatur dari layar ini. Keduanya dibutuhkan server sebelum aplikasi bisa berjalan dan bila salah diisi akan memutus seluruh aplikasi. Kunci itu juga tidak boleh disimpan di database yang dibukanya.'),
          h('p', { class: 'ce-muted' }, 'Ubah lewat file konfigurasi server (DATABASE_URL, R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) lalu restart. Langkah lengkap ada di docs/DEPLOY.md, dan berkas lama dipindahkan dengan npm run storage:to-r2. Halaman ini akan menunjukkan apakah hasilnya sudah terhubung.')))));
    } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Status sistem tidak dapat dimuat.', () => { void load(); })); }
  };
  await load();
}
