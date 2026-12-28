import type { AppContext } from '../session.js';
import { get, put } from '../ui/api.js';
import { badge, button, card, dataTable, errorState, field, friendlyError, keyValues, pageHead, progressBar, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateOnly, dateTime } from '../ui/format.js';
import { renderAdminRelease } from './admin-release.js';
import { renderAdminStaging } from './admin-staging.js';

type Win = { requests: number; errors_5xx: number; errors_4xx: number; avg_ms: number | null; p95_ms: number | null };
type Renewal = { expires_on: string; days_left: number; source: 'manual' | 'fonnte' } | null;
type RenewalKey = 'domain' | 'vps' | 'fonnte' | 'kelontong_token';
type Snapshot = {
  generated_at: string;
  server: { memory: { total_bytes: number; available_bytes: number; used_percent: number }; cpu: { percent: number | null; cores: number; load1: number; load5: number; load15: number }; uptime_seconds: number; process: { uptime_seconds: number; rss_bytes: number; node: string; started_at: string }; disk: { total_bytes: number; free_bytes: number; used_percent: number } | null };
  database: { ok: boolean; latency_ms: number | null; size_bytes: number | null; connections: { total: number; max: number } | null };
  app: { since: string; last_15m: Win; last_hour: Win; last_24h: Win; hourly: { hour_start: string; requests: number; errors_5xx: number; p95_ms: number | null }[] };
  health: { ok: boolean; failing: string[]; checks: Record<string, { status: 'ok' | 'fail'; detail?: Record<string, unknown> }> };
  backups: { configured: boolean; ok: boolean; error: string | null; bucket: string | null; prefix: string | null; items: { stamp: string; at: string; size_bytes: number; files: number; has_database: boolean }[]; last_at: string | null; age_hours: number | null; total_bytes: number; truncated: boolean };
  wal: { configured: boolean; ok: boolean; missing: boolean; error: string | null; location: string | null; age_minutes: number | null; status: { updated_at: string; healthy: boolean; spool_files: number; spool_oldest_age_seconds: number; conflicts: number; last_upload_at: string | null; last_base_stamp: string | null; last_base_at: string | null; pg_last_archived_at: string | null; pg_archive_failed_count: number; error: string } | null };
  cloudflare: { configured: boolean; ok: boolean; error: string | null; zone: { name: string; status: string; plan: string | null; paused: boolean } | null; dns: { name: string; type: string; proxied: boolean }[]; buckets: { name: string; ok: boolean; object_count: number | null; payload_bytes: number | null; error: string | null }[]; r2_free_bytes: number };
  fonnte: { state: string; device_name: string | null; device_number: string | null; message: string; subscription?: { package: string | null; quota: number | null; expires_on: string | null } | null } | null;
  ssl: { domain: string; valid_to: string | null; days_left: number | null; error: string | null }[];
  docker: { available: boolean; error: string | null; age_hours: number | null; images_count: number | null; images_bytes: number | null; reclaimable_bytes: number | null; containers_running: number | null };
  renewals: Record<RenewalKey, Renewal>;
  manual_dates: Record<RenewalKey, string | null>;
  kelontong: { configured: boolean; last_24h: { requests: number; errors: number }; last_30d: { requests: number; errors: number } };
  rain: { newest_at: string | null; error: string | null };
  alerts: { key: string; severity: 'critical' | 'warning'; title: string; detail: string }[];
};

const REFRESH_MS = 15_000;
const bytes = (value: number | null | undefined): string => (value === null || value === undefined ? '-' : value >= 1e9 ? (value / 1e9).toFixed(2) + ' GB' : value >= 1e6 ? (value / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(value / 1e3)) + ' KB');
const duration = (seconds: number): string => { const days = Math.floor(seconds / 86400); const hours = Math.floor((seconds % 86400) / 3600); const minutes = Math.floor((seconds % 3600) / 60); return days ? days + ' Hari ' + hours + ' Jam' : hours ? hours + ' Jam ' + minutes + ' Menit' : minutes + ' Menit'; };
const toneFor = (percent: number, warn: number, critical: number): Tone => (percent >= critical ? 'danger' : percent >= warn ? 'warning' : 'success');
const meter = (label: string, percent: number, detail: string, warn: number, critical: number): HTMLElement =>
  h('div', { class: 'ce-stack' }, h('div', null, h('strong', null, label + ' '), badge(Math.round(percent) + '%', toneFor(percent, warn, critical))), progressBar(percent, label), h('small', { class: 'ce-muted' }, detail));
const RENEWAL_LABEL: Record<RenewalKey, string> = { domain: 'Domain', vps: 'VPS', fonnte: 'Langganan Fonnte', kelontong_token: 'Token KelontongAI' };

function alertsCard(data: Snapshot): HTMLElement {
  if (!data.alerts.length) return card('Peringatan', h('p', null, badge('Semua Aman', 'success'), ' Tidak Ada Yang Perlu Dilakukan Saat Ini.'));
  return card('Peringatan (' + data.alerts.length + ')', h('div', { class: 'ce-stack' }, data.alerts.map((alert) =>
    h('div', { class: 'ce-inline-notice ce-inline-notice-' + (alert.severity === 'critical' ? 'danger' : 'warning'), role: 'alert' }, h('strong', null, alert.title), h('div', null, alert.detail)))));
}

function serverCard(data: Snapshot): HTMLElement {
  const { server, database } = data;
  return card('Server (VPS) Dan Database', h('div', { class: 'ce-stack' },
    server.disk ? meter('Disk', server.disk.used_percent, bytes(server.disk.total_bytes - server.disk.free_bytes) + ' Terpakai Dari ' + bytes(server.disk.total_bytes) + ' · Sisa ' + bytes(server.disk.free_bytes), 80, 90) : h('p', { class: 'ce-muted ce-keep' }, 'Disk Tidak Terbaca.'),
    meter('RAM', server.memory.used_percent, bytes(server.memory.total_bytes - server.memory.available_bytes) + ' Terpakai Dari ' + bytes(server.memory.total_bytes), 85, 95),
    meter('CPU', server.cpu.percent ?? 0, server.cpu.percent === null ? 'Mengukur...' : 'Load ' + server.cpu.load1 + ' / ' + server.cpu.load5 + ' / ' + server.cpu.load15 + ' (' + server.cpu.cores + ' Core)', 70, 90),
    keyValues([
      ['Server Menyala', duration(server.uptime_seconds)],
      ['Aplikasi Berjalan Sejak', dateTime(server.process.started_at) + ' (' + duration(server.process.uptime_seconds) + ')'],
      ['Memori Aplikasi', bytes(server.process.rss_bytes) + ' · Node ' + server.process.node],
      ['Database', database.ok ? badge('Terhubung ' + (database.latency_ms ?? '-') + ' ms', 'success') : badge('Tidak Bisa Diakses', 'danger')],
      ['Ukuran Database', bytes(database.size_bytes)],
      ['Koneksi Database', database.connections ? database.connections.total + ' Dari ' + database.connections.max : '-'],
    ])));
}

function trafficCard(data: Snapshot): HTMLElement {
  const row = (label: string, win: Win): (string | HTMLElement)[] => [label, String(win.requests), win.errors_5xx ? badge(String(win.errors_5xx), 'danger') : '0', String(win.errors_4xx), win.avg_ms === null ? '-' : win.avg_ms + ' ms', win.p95_ms === null ? '-' : win.p95_ms + ' ms'];
  const max = Math.max(1, ...data.app.hourly.map((item) => item.requests));
  const bars = h('div', { class: 'ce-bars', role: 'img', 'aria-label': 'Permintaan per jam, 24 jam terakhir' }, data.app.hourly.map((item) => {
    const bar = h('span', { class: item.errors_5xx ? 'ce-bar is-error' : 'ce-bar', title: dateTime(item.hour_start) + ': ' + item.requests + ' permintaan, ' + item.errors_5xx + ' galat 5xx' });
    bar.style.height = Math.max(2, Math.round((item.requests / max) * 100)) + '%';
    return bar;
  }));
  return card('Aplikasi: Permintaan Dan Galat', h('div', { class: 'ce-stack' },
    dataTable([{ label: 'Rentang', title: true }, { label: 'Permintaan', num: true }, { label: 'Galat 5xx', num: true }, { label: 'Galat 4xx', num: true }, { label: 'Rata-Rata', num: true }, { label: 'P95', num: true }],
      [row('15 Menit', data.app.last_15m), row('1 Jam', data.app.last_hour), row('24 Jam', data.app.last_24h)]),
    bars,
    h('small', { class: 'ce-muted ce-desc-hide' }, 'Batang Per Jam (Merah = Ada Galat Server). Dihitung Sejak Aplikasi Berjalan (' + dateTime(data.app.since) + '); Reset Tiap Deploy. 401 Dan 404 Tidak Dihitung Sebagai Galat.')));
}

function healthCard(data: Snapshot): HTMLElement {
  const labels: Record<string, string> = { db: 'Database', outbox: 'Antrean WhatsApp', disk: 'Disk', daily_close: 'Tutup Buku Harian' };
  return card('Kesehatan Sistem', keyValues(Object.entries(data.health.checks).map(([name, check]) => [labels[name] ?? name, h('span', { class: 'ce-health-value' }, badge(check.status === 'ok' ? 'Normal' : 'Bermasalah', check.status === 'ok' ? 'success' : 'danger'), check.detail && name === 'outbox' ? h('span', null, 'Gagal ' + String(check.detail.failed) + ' · Tertahan ' + String(check.detail.stuck_pending)) : null)])));
}

function backupCard(data: Snapshot): HTMLElement {
  const b = data.backups;
  if (!b.configured) return card('Riwayat Cadangan', h('p', { class: 'ce-muted ce-keep' }, 'Belum Dipantau: Isi BACKUP_OFFSITE_PATH Dan Kunci R2 Di .env.production.'));
  if (!b.ok) return card('Riwayat Cadangan', h('div', { class: 'ce-inline-notice ce-inline-notice-danger' }, b.error ?? 'Gagal Membaca.'));
  const age = b.age_hours;
  return card('Riwayat Cadangan', h('div', { class: 'ce-stack' },
    keyValues([
      ['Cadangan Terakhir', b.last_at ? dateTime(b.last_at) + ' (' + age + ' Jam Lalu)' : 'Belum Ada'],
      ['Status', age === null ? badge('Belum Ada Cadangan', 'danger') : age > 9 ? badge('Terlambat', 'danger') : badge('Terjadwal Normal', 'success')],
      ['Lokasi', 'R2 ' + (b.bucket ?? '') + '/' + (b.prefix ?? '')],
      ['Total Ukuran', bytes(b.total_bytes) + (b.truncated ? ' (Sebagian)' : '')],
    ]),
    dataTable([{ label: 'Waktu', title: true }, { label: 'Nama Folder' }, { label: 'Berkas', num: true }, { label: 'Ukuran', num: true }, { label: 'Database' }],
      b.items.slice(0, 20).map((item) => [dateTime(item.at), item.stamp, String(item.files), bytes(item.size_bytes), item.has_database ? badge('Ada', 'success') : badge('Tidak Ada', 'warning')]))));
}

function walCard(data: Snapshot): HTMLElement | null {
  const w = data.wal;
  if (!w.configured) return null;
  if (!w.ok) return card('Arsip WAL (Pulih Ke Menit Tertentu)', h('div', { class: 'ce-inline-notice ce-inline-notice-danger' }, w.error ?? 'Gagal Membaca.'));
  if (w.missing || !w.status) return card('Arsip WAL (Pulih Ke Menit Tertentu)', h('p', { class: 'ce-muted ce-keep' }, 'Belum Aktif: Container wal Belum Melapor. Lihat docs/PEMULIHAN_BENCANA.md.'));
  const s = w.status;
  const stale = (w.age_minutes ?? 0) > 10;
  return card('Arsip WAL (Pulih Ke Menit Tertentu)', h('div', { class: 'ce-stack' },
    s.error ? h('div', { class: 'ce-inline-notice ce-inline-notice-danger' }, s.error) : null,
    keyValues([
      ['Status', stale ? badge('Berhenti', 'danger') : s.healthy ? badge('Normal', 'success') : badge('Bermasalah', 'danger')],
      ['Laporan Terakhir', dateTime(s.updated_at) + ' (' + (w.age_minutes ?? 0) + ' Menit Lalu)'],
      ['Segmen Terakhir Terkirim', s.last_upload_at ? dateTime(s.last_upload_at) : '-'],
      ['Antrean Menunggu Kirim', String(s.spool_files) + ' Segmen'],
      ['Cadangan Dasar Terakhir', s.last_base_at ? dateTime(s.last_base_at) : 'Belum Ada'],
      ['Lokasi', 'R2 ' + (w.location ?? '')],
    ])));
}

function cloudflareCard(data: Snapshot): HTMLElement {
  const c = data.cloudflare;
  if (!c.configured) return card('Cloudflare', h('p', { class: 'ce-muted ce-keep' }, 'Belum Tersambung. Buat API Token Cloudflare Read-Only Lalu Isi CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, Dan CLOUDFLARE_ZONE_ID Di .env.production (Lihat docs/MONITORING.md).'));
  return card('Cloudflare', h('div', { class: 'ce-stack' },
    c.error ? h('div', { class: 'ce-inline-notice ce-inline-notice-warning' }, c.error) : null,
    c.zone ? keyValues([['Zona', c.zone.name], ['Status', badge(c.zone.status === 'active' && !c.zone.paused ? 'Aktif' : c.zone.status, c.zone.status === 'active' && !c.zone.paused ? 'success' : 'danger')], ['Paket', c.zone.plan ?? '-']]) : null,
    ...c.buckets.map((bucket) => bucket.ok && bucket.payload_bytes !== null
      ? meter('R2 ' + bucket.name, Math.min(100, (bucket.payload_bytes / c.r2_free_bytes) * 100), bytes(bucket.payload_bytes) + ' Dari ' + bytes(c.r2_free_bytes) + ' Batas Gratis · ' + (bucket.object_count ?? 0) + ' Objek', 80, 95)
      : h('p', { class: 'ce-muted ce-keep' }, 'R2 ' + bucket.name + ': ' + (bucket.error ?? 'Tidak Terbaca'))),
    c.dns.length ? dataTable([{ label: 'Nama DNS', title: true }, { label: 'Tipe' }, { label: 'Proxy' }], c.dns.map((record) => [record.name, record.type, record.proxied ? badge('Proxied', 'info') : badge('DNS Only', 'neutral')])) : null));
}

function servicesCard(data: Snapshot): HTMLElement {
  const f = data.fonnte;
  const sub = f?.subscription;
  const k = data.kelontong;
  const rain = data.rain;
  const fonnteTone: Tone = f?.state === 'CONNECTED' ? 'success' : f?.state === 'UNREACHABLE' || f?.state === 'NOT_CONFIGURED' ? 'warning' : 'danger';
  return card('Layanan Pihak Ketiga', h('div', { class: 'ce-stack' },
    h('strong', null, 'Fonnte (WhatsApp)'),
    f ? keyValues([
      ['Status', badge(f.state === 'CONNECTED' ? 'Terhubung' : f.state === 'DISCONNECTED' ? 'Perangkat Terputus' : f.state === 'TOKEN_REJECTED' ? 'Token Ditolak' : f.state === 'UNREACHABLE' ? 'Tidak Terjangkau' : 'Belum Dikonfigurasi', fonnteTone)],
      ['Perangkat', [f.device_name, f.device_number].filter(Boolean).join(' · ') || '-'],
      ['Paket', sub?.package ?? '-'], ['Sisa Kuota Pesan', sub?.quota === null || sub?.quota === undefined ? '-' : String(sub.quota)],
      ['Masa Aktif', sub?.expires_on ? dateOnly(sub.expires_on) : 'Isi Manual Di Bawah'],
    ]) : h('p', { class: 'ce-muted ce-keep' }, 'Status Fonnte Belum Terbaca.'),
    h('strong', null, 'KelontongAI (Parser Order)'),
    keyValues([
      ['Pemakaian 24 Jam', k.last_24h.requests + ' Permintaan · ' + k.last_24h.errors + ' Gagal'],
      ['Pemakaian 30 Hari', k.last_30d.requests + ' Permintaan · ' + k.last_30d.errors + ' Gagal'],
      ['Masa Aktif Token', data.renewals.kelontong_token ? dateOnly(data.renewals.kelontong_token.expires_on) : 'Isi Manual Di Bawah'],
    ]),
    h('small', { class: 'ce-muted ce-desc-hide' }, 'Pemakaian KelontongAI Dihitung Dari Log Parser Aplikasi Ini, Bukan Dari Dasbor KelontongAI.'),
    h('strong', null, 'Satelit Hujan (NOAA Himawari-9)'),
    keyValues([
      ['Status', badge(rain.error ? 'Tidak Tersedia' : 'Terhubung', rain.error ? 'warning' : 'success')],
      ['Citra Terbaru', rain.newest_at ? dateTime(rain.newest_at) : '-'],
      ...(rain.error ? [['Keterangan', rain.error] as const] : []),
    ]),
    h('small', { class: 'ce-muted ce-desc-hide' }, 'Dipakai Untuk Mengecek Charge Hujan. Citra Baru Terbit Setiap 10 Menit Dan Terlambat Sekitar 20 Menit.')));
}

function sslDockerCard(data: Snapshot): HTMLElement {
  const d = data.docker;
  return card('Sertifikat SSL Dan Docker', h('div', { class: 'ce-stack' },
    dataTable([{ label: 'Domain', title: true }, { label: 'Berlaku Sampai' }, { label: 'Sisa Hari', num: true }],
      data.ssl.map((item) => [item.domain, item.error ? item.error : dateOnly(item.valid_to), item.days_left === null ? '-' : badge(item.days_left + ' Hari', item.days_left <= 7 ? 'danger' : item.days_left <= 14 ? 'warning' : 'success')])),
    d.available ? keyValues([['Image Docker', (d.images_count ?? '-') + ' Image · ' + bytes(d.images_bytes)], ['Bisa Dibersihkan', bytes(d.reclaimable_bytes)], ['Container Berjalan', String(d.containers_running ?? '-')], ['Data VPS Diperbarui', d.age_hours === null ? '-' : d.age_hours + ' Jam Lalu']])
      : h('p', { class: 'ce-muted ce-keep' }, d.error ?? 'Statistik VPS Belum Tersedia.')));
}

function renewalCard(data: Snapshot, reload: () => void): HTMLElement {
  const inputs = (Object.keys(RENEWAL_LABEL) as RenewalKey[]).map((key) => {
    const current = data.renewals[key];
    const input = field({ name: key, label: RENEWAL_LABEL[key] + ' Berakhir', type: 'date', required: false, value: data.manual_dates[key] ?? '', hint: current ? (current.days_left < 0 ? 'Sudah Lewat ' + Math.abs(current.days_left) + ' Hari' : current.days_left + ' Hari Lagi') + (current.source === 'fonnte' ? ' (Terbaca Otomatis Dari Fonnte)' : '') : 'Belum Diisi. Pengingat WhatsApp Dikirim H-7, H-3, H-1, Dan Hari H.' });
    return { key, input };
  });
  const notice = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  return card('Langganan Dan Masa Aktif', h('div', { class: 'ce-form' },
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Isi Tanggal Berakhir Tiap Langganan. WhatsApp Peringatan Dikirim Ke Owner Mulai H-7.'),
    ...inputs.map((item) => item.input.root),
    notice,
    button('Simpan Tanggal', { variant: 'primary', icon: 'check', onClick: (_event, target) => {
      notice.hidden = true;
      void withBusy(target, async () => {
        await put('admin/monitoring/renewals', Object.fromEntries(inputs.map((item) => [item.key, item.input.value() || null])));
        toast('Tanggal Langganan Disimpan.', 'success');
        reload();
      }, (error) => { notice.hidden = false; notice.textContent = friendlyError(error); });
    } })));
}

function renderSystemMonitoring(host: HTMLElement, _app: AppContext, tabs: HTMLElement): void {
  const body = h('div', { class: 'ce-stack ce-monitoring' }, skeleton(6));
  const stamp = h('small', { class: 'ce-muted' }, 'Memuat...');
  mount(host, h('div', { class: 'ce-stack' }, pageHead('Monitoring Sistem', 'Kondisi Server, Cadangan, Cloudflare, Layanan, Dan Masa Aktif Langganan. Diperbarui Otomatis Tiap 15 Detik.', stamp), tabs, body));
  let loading = false;
  let timer = 0;
  const load = async (): Promise<void> => {
    if (loading) return;
    loading = true;
    try {
      const { data } = await get<Snapshot>('admin/monitoring');
      stamp.textContent = 'Diperbarui ' + dateTime(data.generated_at);
      // One list, split into two columns by the browser so both end at about the same height (Cak Ed, 28 Des 2026).
      const cards = h('div', { class: 'ce-monitor-grid' }, serverCard(data), trafficCard(data), healthCard(data), backupCard(data), walCard(data), cloudflareCard(data), servicesCard(data), sslDockerCard(data), renewalCard(data, () => { void load(); }));
      // Keep a half-typed date form from being wiped by the poll: only redraw the cards when no field is focused.
      if (!body.contains(document.activeElement) || document.activeElement === document.body) mount(body, alertsCard(data), cards);
    } catch (error) {
      mount(body, errorState(error instanceof Error ? error.message : 'Gagal Memuat Monitoring.', () => { void load(); }));
    } finally { loading = false; }
  };
  void load();
  timer = window.setInterval(() => { if (!host.isConnected) { window.clearInterval(timer); return; } if (!document.hidden) void load(); }, REFRESH_MS);
}

/** Two tabs on one page: the server health view and the release monitor (Pantau Rilis). Each tab gets its own host so the other tab's timers stop by themselves. */
export function renderAdminMonitoring(host: HTMLElement, app: AppContext, which: 'system' | 'release' | 'staging' = 'system'): void {
  // Each tab is also a menu of its own, so it opens that menu: the title, the active menu, and the address always agree.
  const tabs = h('div', { class: 'ce-tabs ce-rel-tabs', role: 'group', 'aria-label': 'Bagian Monitoring' },
    ([['system', 'Sistem', '/monitoring'], ['release', 'Pantau Rilis', '/pantau-rilis'], ['staging', 'Uji Staging', '/uji-staging']] as const).map(([key, label, path]) =>
      h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(key === which), onClick: () => { if (key !== which) window.location.hash = '#' + path; } }, label)));
  if (which === 'release') renderAdminRelease(host, app, tabs); else if (which === 'staging') renderAdminStaging(host, app, tabs); else renderSystemMonitoring(host, app, tabs);
}
