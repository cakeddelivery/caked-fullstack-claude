import { get, put, request } from '../ui/api.js';
import { badge, button, card, confirmDialog, dataTable, errorState, field, formDialog, friendlyError, keyValues, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';
import { waLoginCard } from './admin-wa-login.js';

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
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Kode OTP Dikirim Lewat Perangkat Ini. Bila Tidak Terhubung, Sambungkan Ulang Di Dasbor Fonnte. Diperbarui Tiap 30 Detik.'),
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

type WaTab = 'koneksi' | 'notifikasi' | 'penerima' | 'panduan';
const WA_TABS: readonly (readonly [WaTab, string])[] = [['koneksi', 'Koneksi'], ['notifikasi', 'Notifikasi'], ['penerima', 'Penerima'], ['panduan', 'Panduan']];

export async function whatsappTab(outer: HTMLElement): Promise<void> {
  // Cak Ed, 22 Des 2026: the WhatsApp page was one long stack of cards; it is now four tabs. Every panel stays in the page (only hidden), so the live Fonnte check keeps running.
  const liveHost = h('div');
  const loginHost = h('div');
  const providerHost = h('div');
  const prefsHost = h('div');
  const switchesHost = h('div');
  const recipientsHost = h('div');
  const panels: Record<WaTab, HTMLElement> = {
    koneksi: h('div', { class: 'ce-stack' }, liveHost, loginHost, providerHost),
    notifikasi: h('div', { class: 'ce-stack' }, prefsHost, switchesHost),
    penerima: h('div', { class: 'ce-stack' }, recipientsHost),
    panduan: h('div', { class: 'ce-stack' }, card('Panduan Singkat', h('div', { class: 'ce-stack ce-guide-text' },
      h('h3', null, 'Fonnte'),
      h('p', { class: 'ce-muted ce-keep' }, '1. Masuk Ke Dasbor Fonnte, Tambahkan Perangkat, Lalu Pindai Kode QR Dengan WhatsApp Nomor Cak Ed. 2. Salin Token Perangkat Dan Tempel Di Tab Koneksi. 3. Kirim Pesan Tes Ke Nomor Anda Sendiri.'),
      h('p', { class: 'ce-muted ce-keep' }, 'Fonnte Memakai WhatsApp Tidak Resmi. Gunakan Nomor Khusus (Bukan Nomor Pribadi Owner), Jangan Kirim Massal, Dan Siapkan Cadangan Bila Nomor Dibatasi.'),
      h('h3', null, 'WhatsApp Resmi (Meta)'),
      h('p', { class: 'ce-muted ce-keep' }, '1. Di Meta Business Settings → System Users, Buat Access Token Permanen (Bukan Token Sementara 24 Jam Dari Dashboard App). 2. Salin Phone Number ID Dari WhatsApp > API Setup. 3. Tempel Keduanya Di Tab Koneksi, Lalu Kirim Pesan Tes.'),
      h('p', { class: 'ce-muted ce-keep' }, 'Pesan Bebas Hanya Terkirim Dalam Jendela 24 Jam Sejak Pesan Terakhir Dari Penerima; Di Luar Itu Meta Mewajibkan Template Pesan Pra-disetujui. Cocok Untuk Uji Coba Dengan Nomor Test Dulu Sebelum Dipakai Produksi Penuh.')))),
  };
  let tab: WaTab = 'koneksi';
  const tabBar = h('div', { class: 'ce-tabs ce-tabs-even', role: 'group' });
  const showTab = () => {
    mount(tabBar, WA_TABS.map(([value, label]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === value), onClick: () => { tab = value; showTab(); } }, label)));
    for (const [value, node] of Object.entries(panels)) node.hidden = value !== tab;
  };
  showTab();
  mount(outer, h('div', { class: 'ce-stack' }, tabBar, ...Object.values(panels)));
  liveStatusCard(liveHost);
  waLoginCard(loginHost);
  void waSwitches(switchesHost);
  void waRecipients(recipientsHost);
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
    const otpToggle = button(otpOn ? 'Matikan' : 'Nyalakan', { variant: otpOn ? 'danger' : 'primary', icon: otpOn ? 'cross' : 'check', onClick: (_event, self) => {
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

    const custToggle = button(customerOn ? 'Matikan' : 'Nyalakan', { variant: customerOn ? 'danger' : 'primary', icon: customerOn ? 'cross' : 'check', onClick: (_event, self) => {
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

    mount(providerHost, card('Koneksi WhatsApp (Notifikasi)', h('div', { class: 'ce-stack' },
      keyValues([
        ['Status', state.ready ? badge('Siap Mengirim', 'success') : badge('Belum Dikonfigurasi', 'warning')],
        ['Penyedia Aktif', state.provider ?? '-'],
        ['Sumber Pengaturan', SOURCE_LABEL[state.source]],
        ['Pesan Tes Terakhir', state.last_test ? (state.last_test.ok ? 'Berhasil' : 'Gagal: ' + state.last_test.message) + ' (' + when(state.last_test.at) + ')' : '-'],
      ]),
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Hanya Mengatur Kanal Notifikasi (Invoice, Top-up, Klaim TF, Profil Driver). Kode OTP Login Pelanggan Tetap Lewat Fonnte/File Konfigurasi Server.'),
      state.source === 'environment' ? h('p', { class: 'ce-muted ce-keep' }, 'Saat Ini Memakai Token Fonnte Dari File Konfigurasi Server. Menyimpan Di Sini Menggantikannya Tanpa Restart.') : null,
      providerField.root, fonnteFields, cloudFields, target.root, notice,
      h('div', { class: 'ce-import-actions' }, save, check, state.token_saved ? remove : null))));
    const switchRow = (title: string, description: string, on: boolean, toggle: HTMLElement) => h('div', { class: 'ce-switch-row' },
      h('div', null, h('strong', null, title + ' '), on ? badge('Menyala', 'success') : badge('Mati', 'warning'), h('p', { class: 'ce-muted ce-desc-hide' }, description)), toggle);
    mount(prefsHost, card('Saklar Utama', h('div', { class: 'ce-stack' },
      switchRow('Notifikasi Ke Pelanggan', 'Saat Mati, Pelanggan Tidak Menerima Pesan Otomatis (WhatsApp Maupun Push). Notifikasi Admin Dan Driver Serta OTP Tidak Terpengaruh.', customerOn, custToggle),
      switchRow('Kode OTP WhatsApp', 'Verifikasi Nomor Saat Daftar Marketplace Dan Login Admin/Driver/Merchant Dengan Kode. Diatur Dari ' + (state.whatsapp_otp.source === 'database' ? 'Pengaturan Ini' : 'File Konfigurasi Server (Bawaan Mati)') + '.', otpOn, otpToggle))));
  };
  mount(providerHost, skeleton(4));
  const { data } = await get<Messaging>('admin/settings/messaging');
  customerOn = (await get<{ enabled: boolean }>('admin/settings/customer-notifications')).data.enabled;
  draw(data);
}

// ---- Jenis notifikasi WhatsApp: Owner memilih mana yang boleh terkirim (hemat kuota Fonnte) ----

type WaItem = { kind: string; label: string; group: string; locked: boolean; keep_on: boolean; enabled: boolean; sent_7d: number; sent_30d: number; pending: number; failed: number };
type WaView = { items: WaItem[]; updated_at: string | null };
const WA_GROUPS = ['Pelanggan', 'Driver', 'Pendaftar Driver', 'Admin Dan Owner', 'Sistem'] as const;

async function waSwitches(host: HTMLElement): Promise<void> {
  const openGroups = new Set<string>(['Admin Dan Owner']);
  const draw = (view: WaView) => {
    const reload = async (work: () => Promise<WaView>, done: string) => { try { draw(await work()); toast(done, 'success'); } catch (error) { toast(friendlyError(error as never), 'error'); } };
    const change = (changes: { kind: string; enabled: boolean }[]) => async () => (await put<WaView>('admin/settings/whatsapp-notifications', { changes })).data;
    const total7 = view.items.reduce((sum, item) => sum + item.sent_7d, 0);
    const total30 = view.items.reduce((sum, item) => sum + item.sent_30d, 0);
    const backlog = view.items.reduce((sum, item) => sum + item.pending + item.failed, 0);
    const heavy = [...view.items].sort((a, b) => b.sent_30d - a.sent_30d).filter((item) => item.sent_30d > 0).slice(0, 3);

    const essentialOnly = button('Hanya Yang Penting', { icon: 'cross', onClick: (_event, self) => {
      void (async () => {
        if (!(await confirmDialog('Matikan Semua Kecuali Yang Penting?', 'Semua Jenis Notifikasi WhatsApp Dimatikan Kecuali Yang Bertanda "Disarankan Menyala" (Hasil Top-up/Klaim/Refund Ke Driver, Peringatan Sistem Dan Keamanan). Pesan Yang Masih Mengantre Dibatalkan. Notifikasi Push Tidak Terpengaruh.', 'Matikan', true))) return;
        await withBusy(self, async () => { await reload(change(view.items.filter((item) => !item.locked && !item.keep_on && item.enabled).map((item) => ({ kind: item.kind, enabled: false }))), 'Notifikasi Non-penting Dimatikan.'); });
      })();
    } });
    const allOn = button('Nyalakan Semua', { icon: 'check', onClick: (_event, self) => {
      void withBusy(self, async () => { await reload(change(view.items.filter((item) => !item.enabled).map((item) => ({ kind: item.kind, enabled: true }))), 'Semua Jenis Dinyalakan.'); });
    } });
    // With nothing left to switch, the button would only send an empty change.
    allOn.disabled = view.items.every((item) => item.enabled);
    essentialOnly.disabled = !view.items.some((item) => !item.locked && !item.keep_on && item.enabled);
    const clear = button('Bersihkan Antrean Macet', { variant: 'danger', icon: 'cross', onClick: (_event, self) => {
      void (async () => {
        if (!(await confirmDialog('Bersihkan Antrean WhatsApp?', 'Semua Pesan WhatsApp Yang Masih Mengantre Atau Sudah Gagal Dibatalkan Dan Tidak Akan Dikirim Lagi (Peringatan Keamanan Tetap Dijaga). Ini Membuat Pemeriksaan Kesehatan Sistem Kembali Hijau. Tidak Bisa Dibatalkan.', 'Bersihkan', true))) return;
        await withBusy(self, async () => {
          const { data } = await request<WaView & { cleared: number }>('POST', 'admin/settings/whatsapp-notifications/clear-backlog', { body: {} });
          toast(data.cleared + ' Pesan Dibersihkan.', 'success');
          draw(data);
        }, (error) => toast(friendlyError(error), 'error'));
      })();
    } });

    const sections = WA_GROUPS.map((group) => {
      const items = view.items.filter((item) => item.group === group);
      if (!items.length) return null;
      const off = items.filter((item) => !item.enabled && !item.locked).length;
      const fold = h('details', { class: 'ce-fold ce-fold-card', open: openGroups.has(group) }, h('summary', null, group + ' (' + items.length + ')', h('span', { class: 'ce-fold-count' + (off ? ' is-off' : '') }, off ? off + ' Mati' : 'Semua Menyala')), dataTable(
        [{ label: 'Jenis Notifikasi', title: true }, { label: '7 Hari', num: true }, { label: '30 Hari', num: true }, { label: 'Antre / Gagal', num: true }, { label: 'Status', action: true }],
        items.map((item) => [
          h('span', null, shortKind(item.label), item.label === shortKind(item.label) ? null : h('span', { class: 'ce-desc-hide' }, item.label.slice(shortKind(item.label).length)), item.locked ? ' ' : '', item.locked ? badge('Keamanan, Selalu Menyala', 'info') : item.keep_on ? ' ' : '', !item.locked && item.keep_on ? badge('Disarankan Menyala', 'brand') : null),
          String(item.sent_7d), String(item.sent_30d), item.pending + item.failed ? item.pending + ' / ' + item.failed : '-',
          item.locked ? badge('Menyala', 'success') : button(item.enabled ? 'Menyala' : 'Mati', { variant: item.enabled ? 'secondary' : 'danger', icon: item.enabled ? 'check' : 'cross', onClick: (_event, self) => {
            void (async () => {
              if (item.enabled && item.keep_on && !(await confirmDialog('Matikan Notifikasi Penting?', '"' + item.label + '" Disarankan Tetap Menyala. Yakin Dimatikan?', 'Matikan', true))) return;
              await withBusy(self, async () => { await reload(change([{ kind: item.kind, enabled: !item.enabled }]), item.enabled ? 'Dimatikan: Tidak Lagi Dikirim Lewat WhatsApp.' : 'Dinyalakan.'); });
            })();
          } }),
        ])));
      fold.addEventListener('toggle', () => { if (fold.open) openGroups.add(group); else openGroups.delete(group); });
      return fold;
    });
    mount(host, card('Jenis Notifikasi WhatsApp (Hemat Kuota Fonnte)', h('div', { class: 'ce-stack' },
      keyValues([
        ['Terkirim 7 Hari Terakhir', String(total7) + ' Pesan'],
        ['Terkirim 30 Hari Terakhir', String(total30) + ' Pesan'],
        ['Paling Banyak Memakai Kuota', heavy.length ? heavy.map((item) => item.label.split(' (')[0] + ' (' + item.sent_30d + ')').join(', ') : '-'],
        ['Antre Atau Gagal Sekarang', backlog ? badge(String(backlog) + ' Pesan', 'warning') : badge('Kosong', 'success')],
      ]),
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Jenis Yang Dimatikan Tidak Lagi Dibuat Dan Tidak Menumpuk Di Antrean. Hanya Mengatur WhatsApp: Notifikasi Push Tetap Jalan. Kode OTP WhatsApp Punya Saklar Sendiri Di Atas. Angka Menghitung Pesan Yang Benar-benar Terkirim (Pesan Ke Beberapa Penerima Dihitung Per Penerima).'),
      h('div', { class: 'ce-import-actions' }, essentialOnly, allOn, backlog ? clear : null),
      h('div', { class: 'ce-fold-list' }, ...sections))));
  };
  mount(host, skeleton(4));
  try { draw((await get<WaView>('admin/settings/whatsapp-notifications')).data); }
  catch { mount(host, h('p', { class: 'ce-muted ce-keep' }, 'Pengaturan Jenis Notifikasi Hanya Bisa Dibuka Oleh Owner.')); }
}

// ---- Penerima tambahan: nomor WhatsApp di luar akun staf (mis. nomor Cak Ed) yang ikut menerima notifikasi admin pilihan ----

type WaRecipient = { id?: string; name: string; phone: string; kinds: string[] };
type WaRecipientsView = { recipients: (WaRecipient & { id: string })[]; kinds: { kind: string; label: string }[]; default_kinds: string[]; max: number };

/** Short name of a notice for the list ("Pengajuan top-up driver"): the template label without its "(ke admin, ...)" tail. */
const shortKind = (label: string): string => label.split(' (')[0] ?? label;

async function waRecipients(host: HTMLElement): Promise<void> {
  const save = async (recipients: WaRecipient[]): Promise<WaRecipientsView> => (await put<WaRecipientsView>('admin/settings/whatsapp-recipients', { recipients })).data;
  const draw = (view: WaRecipientsView) => {
    const labelOf = new Map(view.kinds.map((entry) => [entry.kind, shortKind(entry.label)]));
    const plain = (item: WaRecipient): WaRecipient => ({ ...(item.id ? { id: item.id } : {}), name: item.name, phone: item.phone, kinds: item.kinds });
    const others = (except: string | undefined) => view.recipients.filter((item) => item.id !== except).map(plain);

    /** One dialog for both adding and editing; the form is only ever on screen inside it. */
    const openForm = (current: (WaRecipient & { id: string }) | null) => {
      const name = field({ name: 'extra-name', label: 'Nama (Untuk Catatan)', maxlength: 60, value: current?.name ?? '', placeholder: 'Contoh: Cak Ed', required: true });
      const phone = field({ name: 'extra-phone', label: 'Nomor WhatsApp', type: 'tel', inputmode: 'tel', maxlength: 20, value: current?.phone ?? '', placeholder: '0812xxxxxxxx', required: true });
      const chosen = current?.kinds ?? view.default_kinds;
      const ordered = [...view.kinds].sort((a, b) => Number(view.default_kinds.includes(b.kind)) - Number(view.default_kinds.includes(a.kind)));
      const boxes = ordered.map((entry) => ({ kind: entry.kind, label: shortKind(entry.label), box: h('input', { type: 'checkbox', checked: chosen.includes(entry.kind) }) }));
      formDialog({
        title: current ? 'Ubah Penerima Tambahan' : 'Tambah Penerima Tambahan', fields: [name, phone], submitLabel: 'Simpan', successMessage: 'Penerima Tambahan Disimpan.',
        intro: 'Nomor Ini Ikut Menerima WhatsApp Untuk Jenis Yang Dicentang. Tidak Perlu Punya Akun.',
        extra: h('div', { class: 'ce-stack' }, h('strong', null, 'Jenis Notifikasi'), h('div', { class: 'ce-checks' }, boxes.map((entry) => h('label', { class: 'ce-check' }, entry.box, ' ', entry.label)))),
        onSubmit: async () => {
          name.setError(null); phone.setError(null);
          let valid = true;
          if (!name.value().trim()) { name.setError('Nama Wajib Diisi.'); valid = false; }
          if (!/^(\+?62|0)8\d{7,13}$/.test(phone.value().replace(/[\s-]/g, ''))) { phone.setError('Nomor WhatsApp Tidak Valid. Contoh: 0812xxxxxxxx.'); valid = false; }
          if (!valid) throw new Error('Periksa Isian Yang Ditandai.');
          const entry: WaRecipient = { ...(current ? { id: current.id } : {}), name: name.value().trim(), phone: phone.value().trim(), kinds: boxes.filter((item) => item.box.checked).map((item) => item.kind) };
          const next = current ? view.recipients.map((item) => (item.id === current.id ? entry : plain(item))) : [...view.recipients.map(plain), entry];
          draw(await save(next));
        },
      });
    };

    const add = button('Tambah Nomor', { icon: 'plus', onClick: () => {
      if (view.recipients.length >= view.max) { toast('Maksimal ' + view.max + ' Nomor Tambahan.', 'error'); return; }
      openForm(null);
    } });
    const rows = view.recipients.map((item) => {
      const names = item.kinds.map((kind) => labelOf.get(kind) ?? kind);
      const summary = !names.length ? badge('Belum Ada Jenis Dipilih', 'warning') : h('span', null, names.slice(0, 2).join(', '), names.length > 2 ? h('span', { class: 'ce-muted' }, ' +' + (names.length - 2) + ' lainnya') : null);
      return [
        item.name, item.phone, summary,
        h('span', { class: 'ce-row-actions' },
          button('Ubah', { variant: 'secondary', onClick: () => openForm(item) }),
          button('Hapus', { variant: 'danger', icon: 'cross', onClick: (_event, self) => {
            void (async () => {
              if (!(await confirmDialog('Hapus Nomor Ini?', item.name + ' (' + item.phone + ') Tidak Lagi Menerima Notifikasi Admin.', 'Hapus', true))) return;
              await withBusy(self, async () => { draw(await save(others(item.id))); toast('Nomor Dihapus.', 'success'); }, (error) => toast(friendlyError(error), 'error'));
            })();
          } })),
      ];
    });
    mount(host, card('Penerima Tambahan', h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Nomor Di Luar Akun Staf Yang Ikut Menerima WhatsApp Notifikasi Admin Pilihan (Contoh: Top-up, Klaim TF, Refund Driver). Hanya WhatsApp, Tanpa Push. Jenis Yang Dimatikan Di Tab Notifikasi Tidak Terkirim Ke Siapa Pun.'),
      rows.length
        ? dataTable([{ label: 'Nama', title: true }, { label: 'Nomor' }, { label: 'Notifikasi' }, { label: 'Aksi', action: true }], rows)
        : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Nomor Tambahan. Klik Tambah Nomor.')), { action: add }));
  };
  mount(host, skeleton(2));
  try { draw((await get<WaRecipientsView>('admin/settings/whatsapp-recipients')).data); }
  catch { mount(host, h('p', { class: 'ce-muted ce-keep' }, 'Pengaturan Penerima Tambahan Hanya Bisa Dibuka Oleh Owner.')); }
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
          h('p', { class: 'ce-muted ce-desc-hide' }, 'Alamat Database Dan Kunci Penyimpanan (R2) Sengaja Tidak Diatur Dari Layar Ini. Keduanya Dibutuhkan Server Sebelum Aplikasi Bisa Berjalan Dan Bila Salah Diisi Akan Memutus Seluruh Aplikasi. Kunci Itu Juga Tidak Boleh Disimpan Di Database Yang Dibukanya.'),
          h('p', { class: 'ce-muted ce-desc-hide' }, 'Ubah Lewat File Konfigurasi Server (DATABASE_URL, R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) Lalu Restart. Langkah Lengkap Ada Di Docs/DEPLOY.md, Dan Berkas Lama Dipindahkan Dengan Npm Run storage:to-r2. Halaman Ini Akan Menunjukkan Apakah Hasilnya Sudah Terhubung.')), { className: 'ce-desc-hide' })));
    } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Status Sistem Tidak Dapat Dimuat.', () => { void load(); })); }
  };
  await load();
}
