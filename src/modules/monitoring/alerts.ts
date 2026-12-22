import type { Database } from '../../db/client.js';
import { businessDate } from '../../shared/time.js';
import { enqueueMessage } from '../notifications/outbox.js';
import type { Snapshot } from './service.js';

export type Alert = { key: string; severity: 'critical' | 'warning'; title: string; detail: string };

// Thresholds (Owner, 8 Nov 2026: warn near limits and before anything expires). Renewals warn at 7 days.
export const T = {
  diskFreeWarn: 0.2, diskFreeCritical: 0.1, ramUsedWarn: 85, ramUsedCritical: 95, loadPerCoreWarn: 1.5, cpuWarn: 90,
  backupMaxAgeHours: 9, walHeartbeatMaxMinutes: 10, hostStatsMaxAgeHours: 36, imagesWarnBytes: 20_000_000_000, imagesWarnCount: 40,
  sslWarnDays: 14, r2UsedWarn: 0.8, errorRateWarn: 0.05, errorMinRequests: 30, dbConnectionsWarn: 0.8, dbSizeWarnBytes: 20_000_000_000,
  renewalDays: 7, fonnteQuotaWarn: 100,
} as const;

const gb = (bytes: number) => (bytes / 1_000_000_000).toFixed(1) + ' GB';
export const RENEWAL_LABEL: Record<string, string> = { domain: 'Domain', vps: 'VPS', fonnte: 'Langganan Fonnte', kelontong_token: 'Token KelontongAI' };

/** Pure: every problem visible in the snapshot right now. */
export function evaluateAlerts(snapshot: Snapshot): Alert[] {
  const alerts: Alert[] = [];
  const add = (key: string, severity: Alert['severity'], title: string, detail: string) => alerts.push({ key, severity, title, detail });
  const { server, database, app, backups, wal, cloudflare, fonnte, ssl, docker, renewals, kelontong, rain } = snapshot;

  if (server.disk) {
    const free = 1 - server.disk.used_percent / 100;
    if (free < T.diskFreeCritical) add('disk', 'critical', 'Disk server hampir penuh', 'Sisa ' + Math.round(free * 100) + '%. Jalankan pembersihan image Docker dan cek ukuran database.');
    else if (free < T.diskFreeWarn) add('disk', 'warning', 'Disk server mulai menipis', 'Sisa ' + Math.round(free * 100) + '%. Jalankan: sh ~/cleanup-docker-images.sh --apply');
  }
  if (server.memory.used_percent >= T.ramUsedCritical) add('ram', 'critical', 'RAM server hampir habis', 'Terpakai ' + server.memory.used_percent + '%. Aplikasi bisa dimatikan sistem; cek proses berat atau tambah RAM.');
  else if (server.memory.used_percent >= T.ramUsedWarn) add('ram', 'warning', 'RAM server tinggi', 'Terpakai ' + server.memory.used_percent + '%.');
  if (server.cpu.load5 / server.cpu.cores >= T.loadPerCoreWarn || (server.cpu.percent !== null && server.cpu.percent >= T.cpuWarn)) add('cpu', 'warning', 'Beban CPU tinggi', 'Load 5 menit ' + server.cpu.load5 + ' untuk ' + server.cpu.cores + ' core, CPU ' + (server.cpu.percent ?? '-') + '%.');
  if (!database.ok) add('db', 'critical', 'Database tidak bisa diakses', 'Aplikasi tidak bisa menyimpan data.');
  else {
    if (database.connections && database.connections.max > 0 && database.connections.total / database.connections.max >= T.dbConnectionsWarn) add('db-connections', 'warning', 'Koneksi database hampir penuh', database.connections.total + ' dari ' + database.connections.max + ' koneksi terpakai.');
    if (database.size_bytes !== null && database.size_bytes >= T.dbSizeWarnBytes) add('db-size', 'warning', 'Database makin besar', 'Ukuran ' + gb(database.size_bytes) + '. Cek pembersihan data lama dan sisa disk.');
  }
  const last15 = app.last_15m;
  if (last15.requests >= T.errorMinRequests && last15.errors_5xx / last15.requests >= T.errorRateWarn) add('errors', 'critical', 'Banyak galat server (5xx)', last15.errors_5xx + ' dari ' + last15.requests + ' permintaan 15 menit terakhir gagal.');
  if (!snapshot.health.ok) for (const name of snapshot.health.failing) add('health-' + name, 'critical', HEALTH_LABEL[name] ?? 'Pemeriksaan ' + name + ' gagal', 'Lihat detail di halaman ini dan /health/ready.');

  if (!backups.configured) add('backup-config', 'warning', 'Cadangan off-site belum dipantau', 'Isi BACKUP_OFFSITE_PATH dan kunci R2 agar riwayat cadangan terbaca.');
  else if (!backups.ok) add('backup-read', 'warning', 'Riwayat cadangan tidak terbaca', backups.error ?? '');
  else if (backups.age_hours === null) add('backup-none', 'critical', 'Belum ada cadangan database di R2', 'Jalankan cadangan manual dan cek container backup.');
  else if (backups.age_hours > T.backupMaxAgeHours) add('backup-old', 'critical', 'Cadangan terakhir sudah lama', 'Cadangan database terakhir ' + backups.age_hours + ' jam lalu (jadwal tiap 4 jam). Cek container backup.');

  // Continuous WAL archiving (point-in-time recovery). WAL_ARCHIVE=off in .env.production silences this on installations without it.
  if (wal.configured && process.env.WAL_ARCHIVE !== 'off') {
    if (!wal.ok) add('wal-read', 'warning', 'Status arsip WAL tidak terbaca', wal.error ?? '');
    else if (wal.missing || !wal.status) add('wal-none', 'warning', 'Arsip WAL belum aktif', 'Belum ada status dari container wal di R2. Ikuti langkah di docs/PEMULIHAN_BENCANA.md, atau isi WAL_ARCHIVE=off di .env.production jika memang tidak dipakai.');
    else if (wal.age_minutes !== null && wal.age_minutes > T.walHeartbeatMaxMinutes) add('wal-stale', 'critical', 'Arsip WAL berhenti', 'Container wal terakhir melapor ' + wal.age_minutes + ' menit lalu. Cek: docker compose logs --tail 50 wal');
    else if (!wal.status.healthy) add('wal-unhealthy', 'critical', 'Arsip WAL bermasalah', (wal.status.error || 'Antrean segmen menumpuk atau cadangan dasar terlambat') + ' (antrean ' + wal.status.spool_files + ' segmen, ' + wal.status.conflicts + ' konflik). Cek: docker compose logs --tail 50 wal');
  }

  if (cloudflare.configured) {
    if (!cloudflare.ok && cloudflare.error) add('cloudflare', 'warning', 'Data Cloudflare tidak terbaca', cloudflare.error);
    if (cloudflare.zone && (cloudflare.zone.status !== 'active' || cloudflare.zone.paused)) add('cf-zone', 'critical', 'Zona Cloudflare bermasalah', 'Status ' + cloudflare.zone.status + (cloudflare.zone.paused ? ', dijeda' : '') + '.');
    for (const bucket of cloudflare.buckets) if (bucket.ok && bucket.payload_bytes !== null && bucket.payload_bytes >= cloudflare.r2_free_bytes * T.r2UsedWarn) add('r2-' + bucket.name, 'warning', 'Penyimpanan R2 mendekati batas gratis', bucket.name + ' memakai ' + gb(bucket.payload_bytes) + ' dari ' + gb(cloudflare.r2_free_bytes) + ' (batas gratis).');
  }
  if (fonnte) {
    if (fonnte.state === 'DISCONNECTED') add('fonnte', 'critical', 'Perangkat Fonnte terputus', 'Pesan WhatsApp dan kode OTP tidak terkirim. Sambungkan ulang di dasbor Fonnte.');
    else if (fonnte.state === 'TOKEN_REJECTED') add('fonnte', 'critical', 'Token Fonnte ditolak', 'Periksa token atau masa aktif langganan Fonnte.');
    else if (fonnte.state === 'UNREACHABLE') add('fonnte', 'warning', 'Fonnte tidak terjangkau', fonnte.message);
    else if (fonnte.state === 'NOT_CONFIGURED') add('fonnte', 'warning', 'Token Fonnte belum diisi', fonnte.message);
    const quota = fonnte.subscription?.quota;
    if (typeof quota === 'number' && quota <= T.fonnteQuotaWarn) add('fonnte-quota', 'warning', 'Kuota pesan Fonnte menipis', 'Sisa kuota ' + quota + ' pesan.');
  }
  for (const item of ssl) {
    if (item.error) add('ssl-' + item.domain, 'warning', 'Sertifikat ' + item.domain + ' tidak bisa diperiksa', item.error);
    else if (item.days_left !== null && item.days_left <= T.sslWarnDays) add('ssl-' + item.domain, item.days_left <= 3 ? 'critical' : 'warning', 'Sertifikat SSL ' + item.domain + ' segera habis', 'Tersisa ' + item.days_left + ' hari. Cek Caddy dan Cloudflare.');
  }
  if (docker.available) {
    if ((docker.age_hours ?? 0) > T.hostStatsMaxAgeHours) add('host-stats', 'warning', 'Statistik VPS tidak diperbarui', 'Cron host-stats.sh berhenti ' + docker.age_hours + ' jam lalu.');
    if ((docker.images_bytes ?? 0) >= T.imagesWarnBytes || (docker.images_count ?? 0) >= T.imagesWarnCount) add('docker-images', 'warning', 'Image Docker menumpuk', (docker.images_count ?? '?') + ' image, ' + gb(docker.images_bytes ?? 0) + '. Jalankan: sh ~/cleanup-docker-images.sh --apply');
  }
  for (const [key, item] of Object.entries(renewals)) {
    if (!item || item.days_left === null || item.days_left > T.renewalDays) continue;
    const label = RENEWAL_LABEL[key] ?? key;
    add('renewal-' + key, item.days_left <= 1 ? 'critical' : 'warning', label + (item.days_left < 0 ? ' sudah kedaluwarsa' : ' segera berakhir'), item.days_left < 0 ? 'Lewat ' + Math.abs(item.days_left) + ' hari (' + item.expires_on + '). Segera perpanjang.' : 'Berakhir ' + item.expires_on + ' (H-' + item.days_left + '). Mohon diperpanjang.');
  }
  if (rain.error) add('rain-satellite', 'warning', 'Data hujan satelit tidak tersedia', 'Hujan tidak terdeteksi otomatis; driver tetap bisa menyalakan Charge Hujan dengan foto. Keterangan: ' + rain.error);
  if (kelontong.configured && kelontong.last_24h.requests >= 10 && kelontong.last_24h.errors / kelontong.last_24h.requests >= 0.5) add('kelontong-errors', 'warning', 'KelontongAI sering gagal', kelontong.last_24h.errors + ' dari ' + kelontong.last_24h.requests + ' permintaan parser 24 jam terakhir gagal. Cek token dan masa aktifnya.');
  return alerts;
}

const HEALTH_LABEL: Record<string, string> = { db: 'Database tidak bisa diakses', outbox: 'Antrean WhatsApp bermasalah', disk: 'Disk server hampir penuh', daily_close: 'Tutup buku harian gagal atau macet' };

// ---- WhatsApp to the Owner ----------------------------------------------------------------------------------------

const TICK_MS = 10 * 60_000;
const CONFIRM_PASSES = 2;

/** Renewal reminders go out at 7, 3, 1 and 0 days left, then daily while overdue; other alerts once per day while they last. */
export function shouldSend(alert: Alert, daysLeft: number | null): boolean {
  if (!alert.key.startsWith('renewal-')) return true;
  return daysLeft !== null && (daysLeft <= 0 || daysLeft === 1 || daysLeft === 3 || daysLeft === 7);
}

export function startMonitoringAlertScheduler(db: Database, phones: string[], snapshot: () => Promise<Snapshot>, log: { info: (message: string) => void; error: (message: string) => void }): () => void {
  if (!phones.length) return () => undefined;
  let busy = false;
  const seen = new Map<string, number>();
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const data = await snapshot();
      const active = new Set<string>();
      const today = businessDate();
      for (const alert of evaluateAlerts(data)) {
        active.add(alert.key);
        const passes = (seen.get(alert.key) ?? 0) + 1;
        seen.set(alert.key, passes);
        const renewal = alert.key.startsWith('renewal-') ? (data.renewals as Record<string, Snapshot['renewals'][keyof Snapshot['renewals']]>)[alert.key.slice('renewal-'.length)] ?? null : null;
        if (!renewal && passes < CONFIRM_PASSES) continue;
        if (!shouldSend(alert, renewal?.days_left ?? null)) continue;
        const text = (alert.severity === 'critical' ? 'PENTING - Monitoring Cak Ed:\n' : 'Peringatan Monitoring Cak Ed:\n') + alert.title + '\n' + alert.detail + '\n\nDetail: halaman Monitoring di portal admin.';
        const dedupe = 'monitor:' + alert.key + ':' + today + (renewal ? ':' + renewal.days_left : '');
        for (const phone of phones) await enqueueMessage(db, { kind: 'MONITOR_ALERT', recipient: phone, body: text, dedupeKey: dedupe + ':' + phone, entityType: 'monitoring', ttlHours: 12 });
        log.info('Monitoring alert queued: ' + alert.key);
      }
      for (const key of [...seen.keys()]) if (!active.has(key)) seen.delete(key);
    } catch (error) {
      log.error('Monitoring alert pass failed: ' + (error instanceof Error ? error.message : 'unknown'));
    } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), TICK_MS);
  timer.unref();
  return () => clearInterval(timer);
}
