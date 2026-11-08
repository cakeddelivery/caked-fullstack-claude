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

const SOURCE_LABEL: Record<Messaging['source'], string> = { database: 'Disimpan Di Pengaturan Ini (Terenkripsi)', environment: 'File Konfigurasi Server (.env)', none: 'Belum Dikonfigurasi' };
const size = (bytes: number | null): string => (bytes === null ? '-' : bytes >= 1_073_741_824 ? (bytes / 1_073_741_824).toFixed(2) + ' GB' : bytes >= 1_048_576 ? (bytes / 1_048_576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB');
const when = dateTime;

// ---- WhatsApp (Fonnte / WhatsApp Resmi Meta) — dipakai untuk NOTIFIKASI (invoice, top-up, klaim, perubahan profil). OTP login pelanggan tetap Fonnte/lingkungan, tidak terpengaruh pilihan di sini. ----

const PROVIDER_OPTIONS = [{ value: 'FONNTE', label: 'Fonnte' }, { value: 'WHATSAPP_CLOUD', label: 'WhatsApp Resmi (Meta)' }] as const;

const LIVE_BADGE: Record<LiveStatus['state'], { label: string; variant: 'success' | 'danger' | 'warning' }> = {
  CONNECTED: { label: 'Terhubung', variant: 'success' },
  DISCONNECTED: { label: 'Perangkat Terputus', variant: 'danger' },
  TOKEN_REJECTED: { label: 'Token Ditolak', variant: 'danger' },
  UNREACHABLE: { label: 'Fonnte Tidak Terjangkau', variant: 'warning' },
  NOT_CONFIGURED: { label: 'Belum Dikonfigurasi', variant: 'warning' },
};
const LIVE_REFRESH_MS = 30_000;

/** Real-time Fonnte health (the device that sends OTP codes): checked against Fonnte on open, every 30 s while the tab is on screen, and on demand. */
function liveStatusCard(liveHost: HTMLElement): void {
  const draw = (status: LiveStatus | null, error?: string) => {
    const test = button('Tes Koneksi Sekarang', { icon: 'refresh', onClick: (_event, self) => { void withBusy(self, async () => { await refresh(); }, () => undefined); } });
    mount(liveHost, card('Status Koneksi Fonnte (Langsung)', h('div', { class: 'ce-stack' },
      keyValues([
        ['Status', status ? badge(LIVE_BADGE[status.state].label, LIVE_BADGE[status.state].variant) : badge(error ? 'Gagal Memeriksa' : 'Memeriksa...', error ? 'warning' : 'neutral')],
        ['Perangkat/Nomor WhatsApp', status ? ([status.device_name, status.device_number].filter(Boolean).join(' · ') || '-') : '-'],
        ['Sumber Token', status ? SOURCE_LABEL[status.source] : '-'],
        ['Diperiksa', status ? when(status.checked_at) : '-'],
      ]),
      h('p', { class: (status && status.state !== 'CONNECTED') || error ? 'ce-inline-notice ce-inline-notice-danger' : 'ce-muted' }, error ?? status?.message ?? ''),
      h('p', { class: 'ce-muted' }, 'Kode OTP Pendaftaran Marketplace Dikirim Lewat Perangkat Ini. Bila Statusnya Bukan Terhubung, Pelanggan Tidak Menerima Kode: Sambungkan Ulang Perangkat Di Dasbor Fonnte. Diperbarui Otomatis Tiap 30 Detik.'),
      h('div', { class: 'ce-import-actions' }, test))));
  };
  const refresh = async () => {
    try { const { data } = await get<LiveStatus>('admin/settings/messaging/live'); draw(data); }
    catch (error) { draw(null, error instanceof Error ? error.message : 'Gagal Memeriksa Koneksi.'); }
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
  let customerOn = false;
  const draw = (state: Messaging) => {
    let selected: 'FONNTE' | 'WHATSAPP_CLOUD' = state.provider === 'WhatsApp Resmi (Meta)' ? 'WHATSAPP_CLOUD' : 'FONNTE';
    const providerField = field({ name: 'provider', label: 'Provider Notifikasi WhatsApp', options: PROVIDER_OPTIONS, value: selected });
    const token = field({ name: 'token', label: 'Token Perangkat Fonnte', type: 'password', autocomplete: 'off', maxlength: 200, placeholder: state.token_saved && selected === 'FONNTE' ? 'Token Tersimpan. Tempel Token Baru Untuk Menggantinya.' : 'Tempel Token Dari Dasbor Fonnte', hint: 'Diperiksa Ke Fonnte Lebih Dulu, Disimpan Terenkripsi, Dan Tidak Pernah Ditampilkan Lagi.' });
    const accessToken = field({ name: 'access_token', label: 'Access Token', type: 'password', autocomplete: 'off', maxlength: 500, placeholder: state.token_saved && selected === 'WHATSAPP_CLOUD' ? 'Access Token Tersimpan. Tempel Yang Baru Untuk Menggantinya.' : 'System User Access Token Dari Meta', hint: 'Diperiksa Ke Meta Lebih Dulu, Disimpan Terenkripsi, Dan Tidak Pernah Ditampilkan Lagi.' });
    const phoneNumberId = field({ name: 'phone_number_id', label: 'Phone Number ID', maxlength: 20, value: state.phone_number_id ?? '', placeholder: 'Angka Dari WhatsApp > API Setup' });
    const target = field({ name: 'to', label: 'Nomor WhatsApp Tujuan Tes', type: 'tel', inputmode: 'tel', maxlength: 16, placeholder: '0812xxxxxxxx', hint: 'Isi Untuk Mengirim Satu Pesan Tes. Kosongkan Untuk Hanya Memeriksa Koneksi.' });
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
        if (!token.value()) { token.setError('Token Wajib Diisi.'); return; }
        token.setError(null);
      } else {
        if (!accessToken.value()) { accessToken.setError('Access Token Wajib Diisi.'); return; }
        if (!phoneNumberId.value()) { phoneNumberId.setError('Phone Number ID Wajib Diisi.'); return; }
        accessToken.setError(null); phoneNumberId.setError(null);
      }
      void withBusy(self, async () => {
        const body = selected === 'FONNTE' ? { provider: 'FONNTE', token: token.value() } : { provider: 'WHATSAPP_CLOUD', access_token: accessToken.value(), phone_number_id: phoneNumberId.value() };
        const { data } = await put<Messaging & { message: string }>('admin/settings/messaging', body);
        toast('Pengaturan Tersimpan. ' + data.message, 'success');
        draw(data);
      }, (error) => say(friendlyError(error), true));
    } });
    const check = button('Periksa Koneksi', { icon: 'refresh', onClick: (_event, self) => {
      void withBusy(self, async () => {
        const { data } = await request<TestResult>('POST', 'admin/settings/messaging/test', { body: target.value() ? { to: target.value() } : {} });
        say(data.message + (data.sent ? ' ' + data.sent.message : ''), !data.valid || Boolean(data.sent && !data.sent.ok) || !data.connected);
        await reload();
      }, (error) => say(friendlyError(error), true));
    } });
    const remove = button('Hapus Pengaturan Tersimpan', { variant: 'danger', icon: 'cross', onClick: (_event, self) => {
      void (async () => {
        if (!(await confirmDialog('Hapus Pengaturan?', 'Notifikasi WhatsApp (Invoice, Top-up, Klaim) Beralih Ke Token Di File Konfigurasi Server Bila Ada, Atau Berhenti Terkirim Bila Tidak Ada.', 'Hapus', true))) return;
        await withBusy(self, async () => { await request<Messaging>('DELETE', 'admin/settings/messaging'); toast('Pengaturan Dihapus.', 'success'); await reload(); }, (error) => say(friendlyError(error), true));
      })();
    } });

    const otpOn = state.whatsapp_otp.enabled;
    const otpToggle = button(otpOn ? 'Matikan Kode OTP WhatsApp' : 'Nyalakan Kode OTP WhatsApp', { variant: otpOn ? 'danger' : 'primary', icon: otpOn ? 'cross' : 'check', onClick: (_event, self) => {
      void (async () => {
        const title = otpOn ? 'Matikan Kode OTP WhatsApp?' : 'Nyalakan Kode OTP WhatsApp?';
        const body = otpOn
          ? 'Pelanggan Baru Tidak Bisa Menyelesaikan Pendaftaran Marketplace, Dan Admin/Driver/Merchant Tidak Bisa Masuk Dengan Kode WhatsApp, Sampai Dinyalakan Lagi.'
          : 'Kode Dikirim Lewat Perangkat Fonnte. Pastikan Status Fonnte Di Atas "Terhubung" Supaya Kode Sampai Ke Penerima.';
        if (!(await confirmDialog(title, body, otpOn ? 'Matikan' : 'Nyalakan', otpOn))) return;
        await withBusy(self, async () => {
          await put('admin/settings/messaging/whatsapp-otp', { enabled: !otpOn });
          toast(otpOn ? 'Kode OTP WhatsApp Dimatikan.' : 'Kode OTP WhatsApp Dinyalakan.', 'success');
          await reload();
        }, (error) => say(friendlyError(error), true));
      })();
    } });

    const custToggle = button(customerOn ? 'Matikan Notifikasi Pelanggan' : 'Nyalakan Notifikasi Pelanggan', { variant: customerOn ? 'danger' : 'primary', icon: customerOn ? 'cross' : 'check', onClick: (_event, self) => {
      void (async () => {
        const body = customerOn
          ? 'Pelanggan Tidak Lagi Menerima Pesan Otomatis (Link Invoice Saat Pesanan Diproses), Sampai Dinyalakan Lagi.'
          : 'Pelanggan Akan Menerima Pesan Otomatis Berisi Link Invoice Saat Pesanan Diproses Driver, Sehingga Mereka Tahu Ada Website Ini.';
        if (!(await confirmDialog(customerOn ? 'Matikan Notifikasi Pelanggan?' : 'Nyalakan Notifikasi Pelanggan?', body, customerOn ? 'Matikan' : 'Nyalakan', customerOn))) return;
        await withBusy(self, async () => {
          const next = !customerOn;
          await put('admin/settings/customer-notifications', { enabled: next });
          customerOn = next;
          toast(next ? 'Notifikasi Pelanggan Dinyalakan.' : 'Notifikasi Pelanggan Dimatikan.', 'success');
          draw(state);
        }, (error) => say(friendlyError(error), true));
      })();
    } });

    const device = state.device;
    mount(host, h('div', { class: 'ce-stack' },
      card('Koneksi WhatsApp (Notifikasi)', h('div', { class: 'ce-stack' },
        keyValues([
          ['Status', state.ready ? badge('Siap Mengirim', 'success') : badge('Belum Dikonfigurasi', 'warning')],
          ['Penyedia Aktif', state.provider ?? '-'],
          ['Sumber Pengaturan', SOURCE_LABEL[state.source]],
          ['Perangkat/Nomor WhatsApp', device ? h('span', null, device.connected ? badge('Terhubung', 'success') : badge('Terputus', 'danger'), ' ', [device.name, device.number].filter(Boolean).join(' · ')) : 'Belum Diperiksa'],
          ['Pemeriksaan Terakhir', device ? when(device.at) : '-'],
          ['Pesan Tes Terakhir', state.last_test ? (state.last_test.ok ? 'Berhasil' : 'Gagal: ' + state.last_test.message) + ' (' + when(state.last_test.at) + ')' : '-'],
        ]),
        h('p', { class: 'ce-muted' }, 'Ini Hanya Mengatur Kanal NOTIFIKASI (Invoice Pelanggan, Hasil Top-up, Klaim TF, Perubahan Profil Driver). Kode OTP Login Pelanggan Tetap Lewat Fonnte/File Konfigurasi Server, Tidak Terpengaruh Pilihan Di Sini.'),
        state.source === 'environment' ? h('p', { class: 'ce-muted' }, 'Saat Ini Memakai Token Fonnte Dari File Konfigurasi Server. Menyimpan Pengaturan Di Sini Akan Menggantikannya Tanpa Perlu Restart.') : null,
        providerField.root, fonnteFields, cloudFields, target.root, notice,
        h('div', { class: 'ce-import-actions' }, save, check, state.token_saved ? remove : null))),
      card('Notifikasi Ke Pelanggan', h('div', { class: 'ce-stack' },
        keyValues([['Status', customerOn ? badge('Menyala', 'success') : badge('Mati', 'warning')]]),
        h('p', { class: 'ce-muted' }, 'Saat Mati, Tidak Ada Pesan Otomatis (WhatsApp Maupun Push) Yang Dikirim Ke Pelanggan, Jadi Pelanggan Belum Tahu Ada Website Ini. Notifikasi Admin Dan Driver Serta Kode OTP Tidak Terpengaruh. Tombol Kirim Invoice Manual Oleh Driver Tetap Ada.'),
        h('div', { class: 'ce-import-actions' }, custToggle))),
      card('Kode OTP WhatsApp (Daftar Marketplace Dan Login Portal)', h('div', { class: 'ce-stack' },
        keyValues([
          ['Status', otpOn ? badge('Menyala', 'success') : badge('Mati', 'warning')],
          ['Diatur Dari', state.whatsapp_otp.source === 'database' ? 'Pengaturan Ini' : 'File Konfigurasi Server (Bawaan Mati)'],
        ]),
        h('p', { class: 'ce-muted' }, 'Saat Menyala: Pelanggan Marketplace Memverifikasi Nomor Dengan Kode Saat Daftar, Dan Admin, Driver Aktif, Serta Merchant Terdaftar Bisa Masuk Dengan Kode WhatsApp. Saat Mati, Semua Kode WhatsApp Berhenti Dikirim Dan Diperiksa.'),
        h('div', { class: 'ce-import-actions' }, otpToggle))),
      card('Panduan Singkat', h('div', { class: 'ce-stack' },
        h('h3', null, 'Fonnte'),
        h('p', { class: 'ce-muted' }, '1. Masuk Ke Dasbor Fonnte, Tambahkan Perangkat, Lalu Pindai Kode QR Dengan WhatsApp Nomor Cak Ed. 2. Salin Token Perangkat Dan Tempel Di Atas. 3. Kirim Pesan Tes Ke Nomor Anda Sendiri.'),
        h('p', { class: 'ce-muted' }, 'Fonnte Memakai WhatsApp Tidak Resmi. Gunakan Nomor Khusus (Bukan Nomor Pribadi Owner), Jangan Kirim Massal, Dan Siapkan Cadangan Bila Nomor Dibatasi.'),
        h('h3', null, 'WhatsApp Resmi (Meta)'),
        h('p', { class: 'ce-muted' }, '1. Di Meta Business Settings → System Users, Buat Access Token Permanen (Bukan Token Sementara 24 Jam Dari Dashboard App). 2. Salin Phone Number ID Dari WhatsApp > API Setup. 3. Tempel Keduanya Di Atas, Lalu Kirim Pesan Tes.'),
        h('p', { class: 'ce-muted' }, 'Pesan Bebas Hanya Terkirim Dalam Jendela 24 Jam Sejak Pesan Terakhir Dari Penerima; Di Luar Itu Meta Mewajibkan Template Pesan Pra-disetujui. Cocok Untuk Uji Coba Dengan Nomor Test Dulu Sebelum Dipakai Produksi Penuh.')))));
  };
  mount(host, skeleton(4));
  const { data } = await get<Messaging>('admin/settings/messaging');
  customerOn = (await get<{ enabled: boolean }>('admin/settings/customer-notifications')).data.enabled;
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
          ['Versi', db.version ?? '-'], ['Waktu Respons', db.latency_ms === null ? '-' : db.latency_ms + ' ms'], ['Ukuran Data', size(db.size_bytes)], ['Migrasi Terpasang', db.migrations === null ? '-' : String(db.migrations)], ['Lingkungan', data.environment],
        ]), { action: button('Periksa Ulang', { icon: 'refresh', onClick: () => { void load(); } }) }),
        card('Penyimpanan Media', keyValues([
          ['Status', media.ok ? badge('Terhubung', 'success') : badge('Bermasalah', 'danger')],
          ['Jenis', media.label], ['Bucket', media.bucket ?? '-'], ['Jumlah Berkas', String(media.files)], ['Total Ukuran', size(media.total_bytes)], ['Keterangan', media.message],
        ])),
        card('Cara Mengubah Koneksi Database Dan Penyimpanan', h('div', { class: 'ce-stack' },
          h('p', { class: 'ce-muted' }, 'Alamat Database Dan Kunci Penyimpanan (R2) Sengaja Tidak Diatur Dari Layar Ini. Keduanya Dibutuhkan Server Sebelum Aplikasi Bisa Berjalan Dan Bila Salah Diisi Akan Memutus Seluruh Aplikasi. Kunci Itu Juga Tidak Boleh Disimpan Di Database Yang Dibukanya.'),
          h('p', { class: 'ce-muted' }, 'Ubah Lewat File Konfigurasi Server (DATABASE_URL, R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) Lalu Restart. Langkah Lengkap Ada Di Docs/DEPLOY.md, Dan Berkas Lama Dipindahkan Dengan Npm Run storage:to-r2. Halaman Ini Akan Menunjukkan Apakah Hasilnya Sudah Terhubung.')))));
    } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Status Sistem Tidak Dapat Dimuat.', () => { void load(); })); }
  };
  await load();
}
