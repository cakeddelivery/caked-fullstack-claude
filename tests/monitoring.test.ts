import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { parseFonnteExpiry } from '../src/adapters/messaging.js';
import { evaluateAlerts, shouldSend } from '../src/modules/monitoring/alerts.js';
import { createRequestMetrics, parseMeminfo } from '../src/modules/monitoring/metrics.js';
import { daysUntil, type Snapshot } from '../src/modules/monitoring/service.js';
import { backupSource, loadCloudflare, loadWal, walSource, parseDockerSize, summarizeBackups } from '../src/modules/monitoring/sources.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const win = { requests: 0, errors_5xx: 0, errors_4xx: 0, avg_ms: null, p95_ms: null };
const healthy = (): Snapshot => ({
  generated_at: new Date().toISOString(),
  server: { memory: { total_bytes: 8e9, available_bytes: 4e9, used_percent: 50 }, cpu: { percent: 10, cores: 2, load1: 0.1, load5: 0.1, load15: 0.1 }, uptime_seconds: 1, process: { uptime_seconds: 1, rss_bytes: 1, node: 'v22', started_at: new Date().toISOString() }, disk: { total_bytes: 99e9, free_bytes: 60e9, used_percent: 40 } },
  database: { ok: true, latency_ms: 2, size_bytes: 1e8, connections: { total: 5, max: 100 } },
  app: { since: new Date().toISOString(), last_15m: win, last_hour: win, last_24h: win, hourly: [] },
  health: { ok: true, failing: [], checks: {} },
  backups: { configured: true, ok: true, error: null, bucket: 'b', prefix: 'db', items: [], last_at: new Date().toISOString(), age_hours: 1, total_bytes: 1, truncated: false },
  wal: { configured: false, ok: false, missing: false, error: null, location: null, status: null, age_minutes: null },
  cloudflare: { configured: false, ok: false, error: null, zone: null, dns: [], buckets: [], r2_free_bytes: 10e9 },
  fonnte: { state: 'CONNECTED', source: 'environment', device_name: null, device_number: null, message: '', checked_at: '' },
  ssl: [{ domain: 'app.caked.id', valid_to: null, days_left: 60, error: null }],
  docker: { available: false, error: null, generated_at: null, age_hours: null, images_count: null, images_bytes: null, reclaimable_bytes: null, containers_running: null, host_disk_total_bytes: null, host_disk_used_bytes: null },
  renewals: { domain: null, vps: null, fonnte: null, kelontong_token: null }, manual_dates: { domain: null, vps: null, fonnte: null, kelontong_token: null },
  kelontong: { configured: false, last_24h: { requests: 0, errors: 0 }, last_30d: { requests: 0, errors: 0 } },
  rain: { newest_at: new Date().toISOString(), error: null },
  alerts: [],
});

describe('monitoring: pure pieces', () => {
  it('folds the R2 listing into one row per backup run and reports the age of the newest database dump', () => {
    const now = Date.parse('2026-11-08T12:00:00Z');
    const result = summarizeBackups([
      { Key: 'db/2026-11-08_06-30/db.dump.enc', Size: 100, LastModified: new Date('2026-11-08T06:31:00Z') },
      { Key: 'db/2026-11-08_06-30/SHA256SUMS', Size: 1, LastModified: new Date('2026-11-08T06:31:01Z') },
      { Key: 'db/2026-11-08_02-30/db.dump.enc', Size: 90, LastModified: new Date('2026-11-08T02:31:00Z') },
      { Key: 'db/random-file.txt', Size: 5, LastModified: new Date('2026-11-08T11:00:00Z') },
    ], 'db', now);
    expect(result.items.map((item) => item.stamp)).toEqual(['2026-11-08_06-30', '2026-11-08_02-30']);
    expect(result.items[0]).toMatchObject({ files: 2, size_bytes: 101, has_database: true });
    expect(result.age_hours).toBe(5.5);
  });
  it('reads bucket and prefix from BACKUP_OFFSITE_PATH and falls back to the rclone keys', () => {
    expect(backupSource({ BACKUP_OFFSITE_PATH: 'caked-backup/db', RCLONE_CONFIG_OFFSITE_ENDPOINT: 'https://x', RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID: 'a', RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY: 's' })).toMatchObject({ bucket: 'caked-backup', prefix: 'db' });
    expect(backupSource({})).toBeNull();
  });
  it('parses Docker sizes, meminfo, Fonnte expiry and day counts', () => {
    expect(parseDockerSize('43.6GB')).toBe(43_600_000_000);
    expect(parseDockerSize('650MB')).toBe(650_000_000);
    expect(parseDockerSize('nonsense')).toBeNull();
    expect(parseMeminfo('MemTotal:  8000000 kB\nMemAvailable:  2000000 kB\n')).toEqual({ total: 8_192_000_000, available: 2_048_000_000 });
    expect(parseFonnteExpiry('2026-12-01 10:00:00')).toBe('2026-12-01');
    expect(parseFonnteExpiry(1_796_000_000)).toMatch(/^2026-/);
    expect(parseFonnteExpiry('')).toBeNull();
    expect(daysUntil('2026-11-15', Date.parse('2026-11-08T05:00:00Z'))).toBe(7);
    expect(daysUntil('2026-11-07', Date.parse('2026-11-08T05:00:00Z'))).toBe(-1);
  });
  it('counts 5xx and slow requests per window', () => {
    let clock = Date.parse('2026-11-08T10:00:00Z');
    const metrics = createRequestMetrics(() => clock);
    for (let i = 0; i < 20; i++) metrics.record(200, 10 + i);
    metrics.record(500, 300); metrics.record(404, 5); metrics.record(422, 5);
    expect(metrics.window(15)).toMatchObject({ requests: 23, errors_5xx: 1, errors_4xx: 1 });
    clock += 30 * 60_000;
    expect(metrics.window(15).requests).toBe(0);
    expect(metrics.window(60).requests).toBe(23);
  });
});

describe('monitoring: alerts', () => {
  it('stays quiet when everything is healthy', () => { expect(evaluateAlerts(healthy())).toEqual([]); });
  it('warns on low disk, high RAM, stale backups, expiring SSL and a disconnected Fonnte device', () => {
    const snapshot = healthy();
    snapshot.server.disk = { total_bytes: 99e9, free_bytes: 5e9, used_percent: 95 };
    snapshot.server.memory.used_percent = 96;
    snapshot.backups.age_hours = 12;
    snapshot.ssl = [{ domain: 'app.caked.id', valid_to: null, days_left: 5, error: null }];
    snapshot.fonnte = { ...snapshot.fonnte!, state: 'DISCONNECTED' };
    const keys = evaluateAlerts(snapshot).map((alert) => alert.key);
    expect(keys).toEqual(expect.arrayContaining(['disk', 'ram', 'backup-old', 'ssl-app.caked.id', 'fonnte']));
  });
  it('reminds about renewals from 7 days out, and only sends at 7, 3, 1, 0 and overdue', () => {
    const snapshot = healthy();
    snapshot.renewals.domain = { expires_on: '2026-11-15', days_left: 8, source: 'manual' };
    expect(evaluateAlerts(snapshot)).toEqual([]);
    snapshot.renewals.domain = { expires_on: '2026-11-15', days_left: 7, source: 'manual' };
    snapshot.renewals.vps = { expires_on: '2026-11-09', days_left: 1, source: 'manual' };
    const alerts = evaluateAlerts(snapshot);
    expect(alerts.map((alert) => alert.key).sort()).toEqual(['renewal-domain', 'renewal-vps']);
    expect(alerts.find((alert) => alert.key === 'renewal-vps')?.severity).toBe('critical');
    const alert = alerts[0]!;
    expect([8, 7, 6, 3, 2, 1, 0, -2].map((days) => shouldSend(alert, days))).toEqual([false, true, false, true, false, true, true, true]);
  });
  it('flags a Fonnte quota running out and a KelontongAI that mostly fails', () => {
    const snapshot = healthy();
    snapshot.fonnte = { ...snapshot.fonnte!, subscription: { package: 'x', quota: 20, expires_on: null } };
    snapshot.kelontong = { configured: true, last_24h: { requests: 20, errors: 15 }, last_30d: { requests: 20, errors: 15 } };
    expect(evaluateAlerts(snapshot).map((alert) => alert.key).sort()).toEqual(['fonnte-quota', 'kelontong-errors']);
  });
  it('says so when the rain satellite cannot be reached (Cak Ed, 22 Des 2026): without it no rain is ever detected', () => {
    const snapshot = healthy();
    snapshot.rain = { newest_at: null, error: 'Satelit tidak bisa dihubungi.' };
    const alerts = evaluateAlerts(snapshot);
    expect(alerts).toMatchObject([{ key: 'rain-satellite', severity: 'warning' }]);
    expect(alerts[0]!.detail).toContain('Satelit tidak bisa dihubungi.');
  });
});

describe('monitoring: WAL archiving', () => {
  const status = { updated_at: '2026-11-09T05:00:00Z', healthy: true, spool_files: 0, spool_oldest_age_seconds: 0, conflicts: 0, last_upload_at: '2026-11-09T04:58:00Z', last_base_stamp: '2026-11-09_03-15', last_base_at: '2026-11-08T20:15:00Z', pg_last_archived_at: '2026-11-09T04:58:00Z', pg_archive_failed_count: 0, error: '' };
  const withWal = (patch: Omit<Partial<Snapshot['wal']>, 'status'> & { status?: Partial<typeof status> | null }): Snapshot => {
    const snapshot = healthy();
    snapshot.wal = { configured: true, ok: true, missing: false, error: null, location: 'b/db-wal', age_minutes: 1, ...patch, status: patch.status === null ? null : { ...status, ...patch.status } } as Snapshot['wal'];
    return snapshot;
  };
  it('finds status.json next to the nightly backups (BACKUP_OFFSITE_PATH + "-wal") unless told otherwise', () => {
    const keys = { RCLONE_CONFIG_OFFSITE_ENDPOINT: 'https://x', RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID: 'a', RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY: 's' };
    expect(walSource({ ...keys, BACKUP_OFFSITE_PATH: 'caked-backup/db' })).toMatchObject({ bucket: 'caked-backup', key: 'db-wal/status.json' });
    expect(walSource({ ...keys, BACKUP_OFFSITE_PATH: 'caked-backup/db', WAL_OFFSITE_PATH: 'caked-wal/prod' })).toMatchObject({ bucket: 'caked-wal', key: 'prod/status.json' });
    expect(walSource({})).toBeNull();
  });
  it('reads the heartbeat, treats a missing file as "not active yet" and a failing read as an error', async () => {
    const env = { BACKUP_OFFSITE_PATH: 'b/db' };
    const media = { endpoint: 'https://x', accessKeyId: 'a', secretAccessKey: 's' };
    const ok = await loadWal(env, media, async () => ({ Body: { transformToString: async () => JSON.stringify(status) } }), Date.parse('2026-11-09T05:03:00Z'));
    expect(ok).toMatchObject({ configured: true, ok: true, missing: false, age_minutes: 3, status: { healthy: true } });
    const missing = await loadWal(env, media, async () => { throw Object.assign(new Error('x'), { name: 'NoSuchKey' }); });
    expect(missing).toMatchObject({ configured: true, ok: true, missing: true, status: null });
    const broken = await loadWal(env, media, async () => { throw Object.assign(new Error('x'), { name: 'AccessDenied' }); });
    expect(broken).toMatchObject({ configured: true, ok: false });
    expect(broken.error).toContain('AccessDenied');
    expect((await loadWal({}, undefined)).configured).toBe(false);
  });
  it('stays quiet while healthy and when WAL is not monitored', () => {
    expect(evaluateAlerts(withWal({}))).toEqual([]);
    expect(evaluateAlerts(healthy())).toEqual([]);
  });
  it('raises alerts for a missing, silent or unhealthy archiver', () => {
    expect(evaluateAlerts(withWal({ missing: true, status: null })).map((alert) => alert.key)).toEqual(['wal-none']);
    expect(evaluateAlerts(withWal({ age_minutes: 25 }))).toMatchObject([{ key: 'wal-stale', severity: 'critical' }]);
    expect(evaluateAlerts(withWal({ status: { healthy: false, spool_files: 12, error: 'upload of 0001 failed' } }))).toMatchObject([{ key: 'wal-unhealthy', severity: 'critical' }]);
    expect(evaluateAlerts(withWal({ ok: false, status: null, error: 'Status arsip WAL tidak bisa dibaca (AccessDenied).' })).map((alert) => alert.key)).toEqual(['wal-read']);
  });
});

describe('monitoring: Cloudflare', () => {
  const reply = (result: unknown, ok = true) => new Response(JSON.stringify({ success: ok, result, errors: ok ? [] : [{ message: 'Authentication error' }] }), { status: ok ? 200 : 403 });
  it('is simply "not configured" without a token', async () => { expect((await loadCloudflare({})).configured).toBe(false); });
  it('reads zone status, DNS proxy state and R2 usage with a read-only token', async () => {
    const seen: string[] = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      seen.push(url);
      expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
      if (url.endsWith('/zones/z1')) return reply({ name: 'caked.id', status: 'active', paused: false, plan: { name: 'Free' } });
      if (url.includes('/dns_records')) return reply([{ name: 'www.caked.id', type: 'A', proxied: true }, { name: 'caked.id', type: 'TXT' }]);
      return reply({ objectCount: '12', payloadSize: '3000000000', metadataSize: '1000' });
    }) as unknown as typeof fetch;
    const info = await loadCloudflare({ CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ACCOUNT_ID: 'a1', CLOUDFLARE_ZONE_ID: 'z1' }, fetcher);
    expect(info).toMatchObject({ configured: true, ok: true, zone: { status: 'active' }, dns: [{ name: 'www.caked.id', proxied: true }] });
    expect(info.buckets.map((bucket) => bucket.name)).toEqual(['caked-media', 'caked-backup']);
    expect(info.buckets[0]).toMatchObject({ object_count: 12, payload_bytes: 3_000_001_000 });
  });
  it('reports an invalid token instead of throwing', async () => {
    const info = await loadCloudflare({ CLOUDFLARE_API_TOKEN: 'bad', CLOUDFLARE_ZONE_ID: 'z1' }, (async () => reply(null, false)) as unknown as typeof fetch);
    expect(info).toMatchObject({ configured: true, ok: false });
    expect(info.error).toContain('Authentication error');
  });
});

const databaseUrl = requireTestDatabase();
describe.skipIf(!databaseUrl)('monitoring: Owner-only endpoint', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-monitoring-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => { process.env.MONITOR_DOMAINS = ''; await prepareDatabase(resources.db); app = await buildApp(testConfig(databaseUrl!, storageDir, 3098)); });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('refuses other roles and signed-out visitors', async () => {
    const ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Monitoring');
    expect((await app.inject({ url: '/api/v1/admin/monitoring' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/v1/admin/monitoring', headers: authHeader(ops.token) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/monitoring/renewals', headers: { ...authHeader(ops.token), 'content-type': 'application/json' }, payload: '{"domain":"2026-12-01"}' })).statusCode).toBe(403);
  });
  it('gives the Owner the live snapshot and remembers renewal dates', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Monitoring');
    const saved = await app.inject({ method: 'PUT', url: '/api/v1/admin/monitoring/renewals', headers: { ...authHeader(owner.token), 'content-type': 'application/json' }, payload: JSON.stringify({ domain: '2030-01-01', vps: null }) });
    expect(saved.statusCode).toBe(200);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/monitoring/renewals', headers: { ...authHeader(owner.token), 'content-type': 'application/json' }, payload: '{"domain":"besok"}' })).statusCode).toBe(400);
    const response = await app.inject({ url: '/api/v1/admin/monitoring', headers: authHeader(owner.token) });
    expect(response.statusCode).toBe(200);
    const data = response.json().data as Snapshot;
    expect(data.database.ok).toBe(true);
    expect(data.server.memory.total_bytes).toBeGreaterThan(0);
    expect(data.manual_dates.domain).toBe('2030-01-01');
    expect(data.renewals.domain?.days_left).toBeGreaterThan(30);
    expect(data.backups.configured).toBe(false);
    expect(data.docker.available).toBe(false);
  });
});
