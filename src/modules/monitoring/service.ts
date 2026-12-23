import type { FastifyInstance, FastifyRequest } from 'fastify';
import { statfsSync } from 'node:fs';
import { eq, gte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { aiParserLogs, appSettings } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { within } from '../../shared/within.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { runHealthChecks, type HealthChecks } from '../health/checks.js';
import type { LiveStatus } from '../settings/messaging.js';
import type { RainSatellite } from '../weather/rain-satellite.js';
import { evaluateAlerts, type Alert } from './alerts.js';
import { readHostStats, type HostStats, type RequestMetrics, type RequestWindow } from './metrics.js';
import { loadBackups, loadWal, loadCloudflare, loadDockerStats, checkCertificate, type BackupInfo, type CloudflareInfo, type DockerStats, type SslInfo, type WalInfo } from './sources.js';

export const RENEWAL_KEYS = ['domain', 'vps', 'fonnte', 'kelontong_token'] as const;
export type RenewalKey = typeof RENEWAL_KEYS[number];
export type Renewal = { expires_on: string; days_left: number; source: 'manual' | 'fonnte' };
const RENEWALS_KEY = 'monitoring.renewals';
const DEFAULT_DOMAINS = 'app.caked.id,admin.caked.id,driver.caked.id,merchant.caked.id,www.caked.id';

export type Snapshot = {
  generated_at: string;
  server: HostStats & { disk: { total_bytes: number; free_bytes: number; used_percent: number } | null };
  database: { ok: boolean; latency_ms: number | null; size_bytes: number | null; connections: { total: number; max: number } | null };
  app: { since: string; last_15m: RequestWindow; last_hour: RequestWindow; last_24h: RequestWindow; hourly: ReturnType<RequestMetrics['hourly']> };
  health: { ok: boolean; failing: string[]; checks: HealthChecks };
  backups: BackupInfo;
  wal: WalInfo;
  cloudflare: CloudflareInfo;
  fonnte: LiveStatus | null;
  ssl: SslInfo[];
  docker: DockerStats;
  renewals: Record<RenewalKey, Renewal | null>;
  manual_dates: Record<RenewalKey, string | null>;
  kelontong: { configured: boolean; last_24h: { requests: number; errors: number }; last_30d: { requests: number; errors: number } };
  /** The satellite behind Charge Hujan: its newest picture, and why there is none to use. */
  rain: { newest_at: string | null; error: string | null };
  alerts: Alert[];
};

export type MonitoringOptions = { db: Database; config: Config; messaging: { systemLive?: () => Promise<LiveStatus> }; metrics: RequestMetrics; rainSatellite: RainSatellite; env?: Record<string, string | undefined>; fetcher?: typeof fetch };

const cached = <T>(ttlMs: number, load: () => Promise<T>) => {
  let entry: { at: number; value: T } | null = null;
  return async (): Promise<T> => {
    if (entry && Date.now() - entry.at < ttlMs) return entry.value;
    const value = await load();
    entry = { at: Date.now(), value };
    return value;
  };
};

export const daysUntil = (date: string, now = Date.now()): number => {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const today = new Date(now + 7 * 3_600_000); // WIB calendar day
  return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) / 86_400_000);
};

export function createMonitoring(options: MonitoringOptions) {
  const { db, config, metrics } = options;
  const env = options.env ?? process.env;
  const domains = (env.MONITOR_DOMAINS ?? DEFAULT_DOMAINS).split(',').map((item) => item.trim()).filter(Boolean);
  const hostFile = env.MONITOR_HOST_STATS_FILE ?? '/host-stats/stats.json';

  const backups = cached(60_000, () => loadBackups(env, config.objectStorage));
  const wal = cached(30_000, () => loadWal(env, config.objectStorage));
  const cloudflare = cached(120_000, () => loadCloudflare(env, options.fetcher));
  const ssl = cached(6 * 3_600_000, () => Promise.all(domains.map(checkCertificate)));
  const docker = cached(30_000, () => loadDockerStats(hostFile));
  const rain = cached(60_000, () => within(8_000, options.rainSatellite.check(), { newest_at: null, error: 'Satelit belum menjawab dalam 8 detik.' }));
  const fonnte = cached(30_000, async () => { try { return (await options.messaging.systemLive?.()) ?? null; } catch { return null; } });

  async function manualDates(): Promise<Record<RenewalKey, string | null>> {
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, RENEWALS_KEY));
    const value = (row?.value ?? {}) as Record<string, unknown>;
    return Object.fromEntries(RENEWAL_KEYS.map((key) => [key, typeof value[key] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value[key] as string) ? (value[key] as string) : null])) as Record<RenewalKey, string | null>;
  }

  async function database(): Promise<Snapshot['database']> {
    const started = Date.now();
    try {
      const rows = (await db.execute(sql`select pg_database_size(current_database())::bigint as size, (select count(*)::int from pg_stat_activity where datname = current_database()) as total, current_setting('max_connections')::int as max`)) as unknown as { size: string; total: number; max: number }[];
      const row = rows[0];
      return { ok: true, latency_ms: Date.now() - started, size_bytes: Number(row?.size ?? 0), connections: row ? { total: Number(row.total), max: Number(row.max) } : null };
    } catch { return { ok: false, latency_ms: null, size_bytes: null, connections: null }; }
  }

  async function kelontong(): Promise<Snapshot['kelontong']> {
    const count = async (since: Date) => {
      const [row] = await db.select({ requests: sql<number>`count(*)::int`, errors: sql<number>`count(*) filter (where ${aiParserLogs.status} = 'ERROR')::int` }).from(aiParserLogs).where(gte(aiParserLogs.createdAt, since));
      return { requests: row?.requests ?? 0, errors: row?.errors ?? 0 };
    };
    try {
      const [day, month] = await Promise.all([count(new Date(Date.now() - 24 * 3_600_000)), count(new Date(Date.now() - 30 * 24 * 3_600_000))]);
      return { configured: month.requests > 0, last_24h: day, last_30d: month };
    } catch { return { configured: false, last_24h: { requests: 0, errors: 0 }, last_30d: { requests: 0, errors: 0 } }; }
  }

  function disk(): Snapshot['server']['disk'] {
    try { const stat = statfsSync('/'); const total = Number(stat.blocks) * Number(stat.bsize); const free = Number(stat.bavail) * Number(stat.bsize); return { total_bytes: total, free_bytes: free, used_percent: Math.round((1 - free / total) * 1000) / 10 }; } catch { return null; }
  }

  async function snapshot(): Promise<Snapshot> {
    const [healthChecks, db1, backupInfo, walInfo, cloudflareInfo, sslInfo, dockerInfo, fonnteInfo, manual, parser, rainInfo] = await Promise.all([runHealthChecks(db), database(), backups(), wal(), cloudflare(), ssl(), docker(), fonnte(), manualDates(), kelontong(), rain()]);
    const failing = Object.entries(healthChecks).filter(([, check]) => check.status === 'fail').map(([name]) => name).sort();
    const renewals = Object.fromEntries(RENEWAL_KEYS.map((key) => {
      const automatic = key === 'fonnte' ? fonnteInfo?.subscription?.expires_on ?? null : null;
      const date = automatic ?? manual[key];
      return [key, date ? { expires_on: date, days_left: daysUntil(date), source: automatic ? 'fonnte' : 'manual' } : null];
    })) as Record<RenewalKey, Renewal | null>;
    const base = {
      generated_at: new Date().toISOString(),
      server: { ...readHostStats(metrics.startedAt), disk: disk() },
      database: db1,
      app: { since: new Date(metrics.startedAt).toISOString(), last_15m: metrics.window(15), last_hour: metrics.window(60), last_24h: metrics.window(24 * 60), hourly: metrics.hourly(24) },
      health: { ok: failing.length === 0, failing, checks: healthChecks },
      backups: backupInfo, wal: walInfo, cloudflare: cloudflareInfo, fonnte: fonnteInfo, ssl: sslInfo, docker: dockerInfo, renewals, manual_dates: manual, kelontong: parser, rain: rainInfo,
    };
    return { ...base, alerts: evaluateAlerts({ ...base, alerts: [] }) };
  }
  const recent = cached(10_000, snapshot);

  return {
    metrics,
    snapshot,
    async view(principal: Principal): Promise<Snapshot> {
      await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
      return recent();
    },
    async saveRenewals(principal: Principal, input: Partial<Record<RenewalKey, string | null>>, requestId: string): Promise<Record<RenewalKey, string | null>> {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
      const before = await manualDates();
      const after = { ...before };
      for (const key of RENEWAL_KEYS) if (key in input) after[key] = input[key] ?? null;
      await db.insert(appSettings).values({ key: RENEWALS_KEY, value: after, updatedBy: actor.user.id }).onConflictDoUpdate({ target: appSettings.key, set: { value: after, updatedBy: actor.user.id, updatedAt: new Date() } });
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'monitoring.renewals.updated', entityType: 'app_setting', entityId: null, before, after });
      return after;
    },
  };
}
export type Monitoring = ReturnType<typeof createMonitoring>;

const renewalsBody = z.object(Object.fromEntries(RENEWAL_KEYS.map((key) => [key, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(value))).nullable().optional()]))).strict();

export function registerMonitoringRoutes(app: FastifyInstance, monitoring: Monitoring, authenticate: (request: FastifyRequest) => Promise<Principal>): void {
  app.get('/api/v1/admin/monitoring', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => ({ data: await monitoring.view(await authenticate(request)), meta: { request_id: request.id } }));
  app.put('/api/v1/admin/monitoring/renewals', async (request) => ({ data: await monitoring.saveRenewals(await authenticate(request), renewalsBody.parse(request.body), request.id), meta: { request_id: request.id } }));
}
