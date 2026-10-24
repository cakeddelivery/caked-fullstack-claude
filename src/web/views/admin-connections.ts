import { get, put, request } from '../ui/api.js';
import { badge, button, card, confirmDialog, errorState, field, friendlyError, keyValues, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';

type Messaging = {
  source: 'database' | 'environment' | 'none'; provider: string | null; ready: boolean; token_saved: boolean; environment_token: boolean;
  device: { at: string; connected: boolean; name: string | null; number: string | null } | null; last_test: { at: string; ok: boolean; message: string } | null;
  phone_number_id: string | null;
  whatsapp_otp: { enabled: boolean; source: 'database' | 'environment' };
};
type LiveStatus = { state: 'CONNECTED' | 'DISCONNECTED' | 'TOKEN_REJECTED' | 'UNREACHABLE' | 'NOT_CONFIGURED'; source: Messaging['source']; device_name: string | null; device_number: string | null; message: string; checked_at: string };
type TestResult = { valid: boolean; connected: boolean; device_name: string | null; message: string; sent: { ok: boolean; message: string } | null };
type SystemStatus = {
  environment: string;
  database: { ok: boolean; latency_ms: number | null; version: string | null; size_bytes: number | null; migrations: number | null; message: string };
  storage: { kind: 'LOCAL' | 'R2'; label: string; bucket: string | null; files: number; total_bytes: number; ok: boolean; message: string };
  messaging: Messaging;
};

const SOURCE_LABEL: Record<Messaging['source'], string> = { database: 'Disimpan di pengaturan ini (terenkripsi)', environment: 'File konfigurasi server (.env)', none: 'Belum dikonfigurasi' };
const size = (bytes: number | null): string => (bytes === null ? '-' : bytes >= 1_073_741_824 ? (bytes / 1_073_741_824).toFixed(2) + ' GB' : bytes >= 1_048_576 ? (bytes / 1_048_576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB');
const when = dateTime;

// ---- WhatsApp (Fonnte / WhatsApp Resmi Meta) — dipakai untuk NOTIFIKASI (invoice, top-up, klaim, perubahan profil). OTP login pelanggan tetap Fonnte/lingkungan, tidak terpengaruh pilihan di sini. ----

const PROVIDER_OPTIONS = [{ value: 'FONNTE', label: 'Fonnte' }, { value: 'WHATSAPP_CLOUD', label: 'WhatsApp Resmi (Meta)' }] as const;

const LIVE_BADGE: Record<LiveStatus['state'], { label: string; variant: 'success' | 'danger' | 'warning' }> = {
  CONNECTED: { label: 'Terhubung', variant: 'success' },
  DISCONNECTED: { label: 'Perangkat terputus', variant: 'danger' },
  TOKEN_REJECTED: { label: 'Token ditolak', variant: 'danger' },
  UNREACHABLE: { label: 'Fonnte tidak terjangkau', variant: 'warning' },
  NOT_CONFIGURED: { label: 'Belum dikonfigurasi', variant: 'warning' },
};
const LIVE_REFRESH_MS = 30_000;

/** Real-time Fonnte health (the device that sends OTP codes): checked against Fonnte on open, every 30 s while the tab is on screen, and on demand. */
function liveStatusCard(liveHost: HTMLElement): void {
  const draw = (status: LiveStatus | null, error?: string) => {
    const test = button('Tes koneksi sekarang', { icon: 'refresh', onClick: (_event, self) => { void withBusy(self, async () => { await refresh(); }, () => undefined); } });
    mount(liveHost, card('Status koneksi Fonnte (langsung)', h('div', { class: 'ce-stack' },
      keyValues([
        ['Status', status ? badge(LIVE_BADGE[status.state].label, LIVE_BADGE[status.state].variant) : badge(error ? 'Gagal memeriksa' : 'Memeriksa...', error ? 'warning' : 'neutral')],
        ['Perangkat/nomor WhatsApp', status ? ([status.device_name, status.device_number].filter(Boolean).join(' · ') || '-') : '-'],
        ['Sumber token', status ? SOURCE_LABEL[status.source] : '-'],
        ['Diperiksa', status ? when(status.checked_at) : '-'],
      ]),
      h('p', { class: (status && status.state !== 'CONNECTED') || error ? 'ce-inline-notice ce-inline-notice-danger' : 'ce-muted' }, error ?? status?.message ?? ''),
      h('p', { class: 'ce-muted' }, 'Kode OTP pendaftaran marketplace dikirim lewat perangkat ini. Bila statusnya bukan Terhubung, pelanggan tidak menerima kode: sambungkan ulang perangkat di dasbor Fonnte. Diperbarui otomatis tiap 30 detik.'),
      h('div', { class: 'ce-import-actions' }, test))));
  };
  const refresh = async () => {
    try { const { data } = await get<LiveStatus>('admin/settings/messaging/live'); draw(data); }
    catch (error) { draw(null, error instanceof Error ? error.message : 'Gagal memeriksa koneksi.'); }
  };
  draw(null);
  void refresh();
  const timer = setInterval(() => { if (!liveHost.isConnected) { clearInterval(timer); return; } if (!document.hidden) void refresh(); }, LIVE_REFRESH_MS);
}

export async function whatsappTab(outer: HTMLElement): Promise<void> {
  const liveHost = h('div');
  const host = h('div');
  mount(outer, h('div', { class: 'ce-stack' }, liveHost, host));
  liveStatusCard(liveHost);
  const draw = (state: Messaging) => {
    let selected: 'FONNTE' | 'WHATSAPP_CLOUD' = state.provider === 'WhatsApp Resmi (Meta)' ? 'WHATSAPP_CLOUD' : 'FONNTE';
    const providerField = field({ name: 'provider', label: 'Provider notifikasi WhatsApp', options: PROVIDER_OPTIONS, value: selected });
    const token = field({ name: 'token', label: 'Token perangkat Fonnte', type: 'password', autocomplete: 'off', maxlength: 200, placeholder: state.token_saved && selected === 'FONNTE' ? 'Token tersimpan. Tempel token baru untuk menggantinya.' : 'Tempel token dari dasbor Fonnte', hint: 'Diperiksa ke Fonnte lebih dulu, disimpan terenkripsi, dan tidak pernah ditampilkan lagi.' });
    const accessToken = field({ name: 'access_token', label: 'Access Token', type: 'password', autocomplete: 'off', maxlength: 500, placeholder: state.token_saved && selected === 'WHATSAPP_CLOUD' ? 'Access Token tersimpan. Tempel yang baru untuk menggantinya.' : 'System User Access Token dari Meta', hint: 'Diperiksa ke Meta lebih dulu, disimpan terenkripsi, dan tidak pernah ditampilkan lagi.' });
    const phoneNumberId = field({ name: 'phone_number_id', label: 'Phone Number ID', maxlength: 20, value: state.phone_number_id ?? '', placeholder: 'Angka dari WhatsApp > API Setup' });
    const target = field({ name: 'to', label: 'Nomor WhatsApp tujuan tes', type: 'tel', inputmode: 'tel', maxlength: 16, placeholder: '0812xxxxxxxx', hint: 'Isi untuk mengirim satu pesan tes. Kosongkan untuk hanya memeriksa koneksi.' });
    const notice = h('div', { class: 'ce-inline-notice', role: 'status', hidden: true });
    const say = (message: string, danger = false) => { notice.hidden = false; notice.className = 'ce-inline-notice' + (danger ? ' ce-inline-notice-danger' : ''); notice.textContent = message; };
    const reload = async () => { const { data } = await get<Messaging>('admin/settings/messaging'); draw(data); };

    const fonnteFields = h('div', { class: 'ce-stack' }, token.root);
    const cloudFields = h('div', { class: 'ce-stack' }, accessToken.root, phoneNumberId.root);
    fonnteFields.hidden = selected !== 'FONNTE';
    cloudFields.hidden = selected !== 'WHATSAPP_CLOUD';
    providerField.input.addEventListener('change', () => {
      selected = providerField.value() as 'FONNTE' | 'WHATSAPP_CLOUD';
      fonnteFields.hidden = selected !== 'FONNTE';
      cloudFields.hidden = selected !== 'WHATSAPP_CLOUD';
    });

    const save = button('Simpan', { variant: 'primary', icon: 'check', onClick: (_event, self) => {
      if (selected === 'FONNTE') {
        if (!token.value()) { token.setError('Token wajib diisi.'); return; }
        token.setError(null);
      } else {
        if (!accessToken.value()) { accessToken.setError('Access Token wajib diisi.'); return; }
        if (!phoneNumberId.value()) { phoneNumberId.setError('Phone Number ID wajib diisi.'); return; }
        accessToken.setError(null); phoneNumberId.setError(null);
      }
      void withBusy(self, async () => {
        const body = selected === 'FONNTE' ? { provider: 'FONNTE', token: token.value() } : { provider: 'WHATSAPP_CLOUD', access_token: accessToken.value(), phone_number_id: phoneNumberId.value() };
        const { data } = await put<Messaging & { message: string }>('admin/settings/messaging', body);
        toast('Pengaturan tersimpan. ' + data.message, 'success');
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
    const remove = button('Hapus pengaturan tersimpan', { variant: 'danger', icon: 'cross', onClick: (_event, self) => {
      void (async () => {
        if (!(await confirmDialog('Hapus pengaturan?', 'Notifikasi WhatsApp (invoice, top-up, klaim) beralih ke token di file konfigurasi server bila ada, atau berhenti terkirim bila tidak ada.', 'Hapus', true))) return;
        await withBusy(self, async () => { await request<Messaging>('DELETE', 'admin/settings/messaging'); toast('Pengaturan dihapus.', 'success'); await reload(); }, (error) => say(friendlyError(error), true));
      })();
    } });

    const otpOn = state.whatsapp_otp.enabled;
    const otpToggle = button(otpOn ? 'Matikan kode OTP WhatsApp' : 'Nyalakan kode OTP WhatsApp', { variant: otpOn ? 'danger' : 'primary', icon: otpOn ? 'cross' : 'check', onClick: (_event, self) => {
      void (async () => {
        const title = otpOn ? 'Matikan kode OTP WhatsApp?' : 'Nyalakan kode OTP WhatsApp?';
        const body = otpOn
          ? 'Pelanggan baru tidak bisa menyelesaikan pendaftaran marketplace, dan Admin/Driver/Merchant tidak bisa masuk dengan kode WhatsApp, sampai dinyalakan lagi.'
          : 'Kode dikirim lewat perangkat Fonnte. Pastikan status Fonnte di atas "Terhubung" supaya kode sampai ke penerima.';
        if (!(await confirmDialog(title, body, otpOn ? 'Matikan' : 'Nyalakan', otpOn))) return;
        await withBusy(self, async () => {
          await put('admin/settings/messaging/whatsapp-otp', { enabled: !otpOn });
          toast(otpOn ? 'Kode OTP WhatsApp dimatikan.' : 'Kode OTP WhatsApp dinyalakan.', 'success');
          await reload();
        }, (error) => say(friendlyError(error), true));
      })();
    } });

    const device = state.device;
    mount(host, h('div', { class: 'ce-stack' },
      card('Koneksi WhatsApp (notifikasi)', h('div', { class: 'ce-stack' },
        keyValues([
          ['Status', state.ready ? badge('Siap mengirim', 'success') : badge('Belum dikonfigurasi', 'warning')],
          ['Penyedia aktif', state.provider ?? '-'],
          ['Sumber pengaturan', SOURCE_LABEL[state.source]],
          ['Perangkat/nomor WhatsApp', device ? h('span', null, device.connected ? badge('Terhubung', 'success') : badge('Terputus', 'danger'), ' ', [device.name, device.number].filter(Boolean).join(' · ')) : 'Belum diperiksa'],
          ['Pemeriksaan terakhir', device ? when(device.at) : '-'],
          ['Pesan tes terakhir', state.last_test ? (state.last_test.ok ? 'Berhasil' : 'Gagal: ' + state.last_test.message) + ' (' + when(state.last_test.at) + ')' : '-'],
        ]),
        h('p', { class: 'ce-muted' }, 'Ini hanya mengatur kanal NOTIFIKASI (invoice pelanggan, hasil top-up, klaim TF, perubahan profil driver). Kode OTP login pelanggan tetap lewat Fonnte/file konfigurasi server, tidak terpengaruh pilihan di sini.'),
        state.source === 'environment' ? h('p', { class: 'ce-muted' }, 'Saat ini memakai token Fonnte dari file konfigurasi server. Menyimpan pengaturan di sini akan menggantikannya tanpa perlu restart.') : null,
        providerField.root, fonnteFields, cloudFields, target.root, notice,
        h('div', { class: 'ce-import-actions' }, save, check, state.token_saved ? remove : null))),
      card('Kode OTP WhatsApp (daftar marketplace dan login portal)', h('div', { class: 'ce-stack' },
        keyValues([
          ['Status', otpOn ? badge('Menyala', 'success') : badge('Mati', 'warning')],
          ['Diatur dari', state.whatsapp_otp.source === 'database' ? 'Pengaturan ini' : 'File konfigurasi server (bawaan mati)'],
        ]),
        h('p', { class: 'ce-muted' }, 'Saat menyala: pelanggan marketplace memverifikasi nomor dengan kode saat daftar, dan Admin, Driver aktif, serta Merchant terdaftar bisa masuk dengan kode WhatsApp. Saat mati, semua kode WhatsApp berhenti dikirim dan diperiksa.'),
        h('div', { class: 'ce-import-actions' }, otpToggle))),
      card('Panduan singkat', h('div', { class: 'ce-stack' },
        h('h3', null, 'Fonnte'),
        h('p', { class: 'ce-muted' }, '1. Masuk ke dasbor Fonnte, tambahkan perangkat, lalu pindai kode QR dengan WhatsApp nomor Cak Ed. 2. Salin token perangkat dan tempel di atas. 3. Kirim pesan tes ke nomor Anda sendiri.'),
        h('p', { class: 'ce-muted' }, 'Fonnte memakai WhatsApp tidak resmi. Gunakan nomor khusus (bukan nomor pribadi Owner), jangan kirim massal, dan siapkan cadangan bila nomor dibatasi.'),
        h('h3', null, 'WhatsApp Resmi (Meta)'),
        h('p', { class: 'ce-muted' }, '1. Di Meta Business Settings → System Users, buat Access Token permanen (bukan token sementara 24 jam dari dashboard App). 2. Salin Phone Number ID dari WhatsApp > API Setup. 3. Tempel keduanya di atas, lalu kirim pesan tes.'),
        h('p', { class: 'ce-muted' }, 'Pesan bebas hanya terkirim dalam jendela 24 jam sejak pesan terakhir dari penerima; di luar itu Meta mewajibkan template pesan pra-disetujui. Cocok untuk uji coba dengan nomor test dulu sebelum dipakai produksi penuh.')))));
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
