import { GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { readFile } from 'node:fs/promises';
import tls from 'node:tls';
import { createR2Client } from '../../adapters/storage.js';

type Env = Record<string, string | undefined>;
const errorText = (error: unknown): string => (error instanceof Error ? error.message : 'tidak diketahui').slice(0, 200);

// ---- Backups: what is really in the off-site bucket (not what the backup container says about itself) ----------

export type BackupItem = { stamp: string; at: string; size_bytes: number; files: number; has_database: boolean };
export type BackupInfo = { configured: boolean; ok: boolean; error: string | null; bucket: string | null; prefix: string | null; items: BackupItem[]; last_at: string | null; age_hours: number | null; total_bytes: number; truncated: boolean };

const STAMP = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}$/;
type Listed = { Key?: string; Size?: number; LastModified?: Date };

/** Pure: folds the object listing into one row per backup run (db/<stamp>/db.dump.enc, ...). */
export function summarizeBackups(objects: readonly Listed[], prefix: string, now = Date.now()): { items: BackupItem[]; last_at: string | null; age_hours: number | null; total_bytes: number } {
  const byStamp = new Map<string, BackupItem>();
  let total = 0;
  for (const object of objects) {
    const key = object.Key ?? '';
    const rest = key.startsWith(prefix) ? key.slice(prefix.length).replace(/^\//, '') : key;
    const [stamp, file] = rest.split('/');
    if (!stamp || !file || !STAMP.test(stamp)) continue;
    const size = object.Size ?? 0; total += size;
    const at = (object.LastModified ?? new Date(0)).toISOString();
    const current = byStamp.get(stamp) ?? { stamp, at, size_bytes: 0, files: 0, has_database: false };
    current.size_bytes += size; current.files += 1; if (at > current.at) current.at = at;
    if (file.startsWith('db.dump')) current.has_database = true;
    byStamp.set(stamp, current);
  }
  const items = [...byStamp.values()].sort((a, b) => b.at.localeCompare(a.at));
  const last = items.find((item) => item.has_database) ?? null;
  return { items, last_at: last?.at ?? null, age_hours: last ? Math.round(((now - Date.parse(last.at)) / 3_600_000) * 10) / 10 : null, total_bytes: total };
}

/** Bucket and prefix come from BACKUP_OFFSITE_PATH ("bucket/db"); keys fall back to the rclone OFFSITE variables the backup container already uses. */
export function backupSource(env: Env, media?: { endpoint: string; accessKeyId: string; secretAccessKey: string }): { bucket: string; prefix: string; client: { endpoint: string; accessKeyId: string; secretAccessKey: string } } | null {
  const path = (env.MONITOR_BACKUP_PATH ?? env.BACKUP_OFFSITE_PATH ?? '').replace(/^\/+|\/+$/g, '');
  if (!path) return null;
  const endpoint = env.MONITOR_BACKUP_ENDPOINT ?? env.RCLONE_CONFIG_OFFSITE_ENDPOINT ?? media?.endpoint;
  const accessKeyId = env.MONITOR_BACKUP_ACCESS_KEY_ID ?? env.RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID ?? media?.accessKeyId;
  const secretAccessKey = env.MONITOR_BACKUP_SECRET_ACCESS_KEY ?? env.RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY ?? media?.secretAccessKey;
  if (!endpoint || !accessKeyId || !secretAccessKey) return null;
  const [bucket, ...rest] = path.split('/');
  return { bucket: bucket!, prefix: rest.join('/'), client: { endpoint, accessKeyId, secretAccessKey } };
}

export async function loadBackups(env: Env, media: Parameters<typeof backupSource>[1], send?: (command: unknown) => Promise<unknown>): Promise<BackupInfo> {
  const source = backupSource(env, media);
  if (!source) return { configured: false, ok: false, error: null, bucket: null, prefix: null, items: [], last_at: null, age_hours: null, total_bytes: 0, truncated: false };
  const client = send ? { send } : createR2Client(source.client);
  const objects: Listed[] = [];
  let token: string | undefined; let truncated = false;
  try {
    for (let page = 0; page < 6; page++) {
      const result = (await client.send(new ListObjectsV2Command({ Bucket: source.bucket, Prefix: source.prefix ? source.prefix + '/' : undefined, ContinuationToken: token, MaxKeys: 1000 }))) as { Contents?: Listed[]; IsTruncated?: boolean; NextContinuationToken?: string };
      objects.push(...(result.Contents ?? []));
      if (!result.IsTruncated || !result.NextContinuationToken) break;
      token = result.NextContinuationToken;
      if (page === 5) truncated = true;
    }
  } catch (error) {
    const name = (error as { name?: string }).name;
    const hint = name === 'AccessDenied' ? ' Token R2 belum punya izin baca bucket ini.' : '';
    return { configured: true, ok: false, error: 'Daftar cadangan tidak bisa dibaca (' + (name ?? errorText(error)) + ').' + hint, bucket: source.bucket, prefix: source.prefix, items: [], last_at: null, age_hours: null, total_bytes: 0, truncated: false };
  }
  const summary = summarizeBackups(objects, source.prefix);
  return { configured: true, ok: true, error: null, bucket: source.bucket, prefix: source.prefix, items: summary.items.slice(0, 40), last_at: summary.last_at, age_hours: summary.age_hours, total_bytes: summary.total_bytes, truncated };
}

// ---- WAL archiving: heartbeat written by the "wal" container (deploy/backup/wal-agent.sh) to <BACKUP_OFFSITE_PATH>-wal/status.json ----

export type WalStatus = {
  updated_at: string; healthy: boolean; spool_files: number; spool_oldest_age_seconds: number; conflicts: number;
  last_upload_at: string | null; last_base_stamp: string | null; last_base_at: string | null; pg_last_archived_at: string | null; pg_archive_failed_count: number; error: string;
};
export type WalInfo = { configured: boolean; ok: boolean; missing: boolean; error: string | null; location: string | null; status: WalStatus | null; age_minutes: number | null };

/** Bucket and key of status.json: MONITOR_WAL_PATH / WAL_OFFSITE_PATH ("bucket/path") or, by default, BACKUP_OFFSITE_PATH + "-wal". */
export function walSource(env: Env, media?: Parameters<typeof backupSource>[1]): { bucket: string; key: string; location: string; client: { endpoint: string; accessKeyId: string; secretAccessKey: string } } | null {
  const base = backupSource(env, media);
  if (!base) return null;
  const path = (env.MONITOR_WAL_PATH ?? env.WAL_OFFSITE_PATH ?? ((env.MONITOR_BACKUP_PATH ?? env.BACKUP_OFFSITE_PATH ?? '') + '-wal')).replace(/^\/+|\/+$/g, '');
  const [bucket, ...rest] = path.split('/');
  if (!bucket || rest.length === 0) return null;
  return { bucket, key: rest.join('/') + '/status.json', location: path, client: base.client };
}

export async function loadWal(env: Env, media: Parameters<typeof backupSource>[1], send?: (command: unknown) => Promise<unknown>, now = Date.now()): Promise<WalInfo> {
  const source = walSource(env, media);
  const empty: WalInfo = { configured: false, ok: false, missing: false, error: null, location: null, status: null, age_minutes: null };
  if (!source) return empty;
  const client = send ? { send } : createR2Client(source.client);
  try {
    const result = (await client.send(new GetObjectCommand({ Bucket: source.bucket, Key: source.key }))) as { Body?: { transformToString: () => Promise<string> } };
    const status = JSON.parse((await result.Body?.transformToString()) ?? '') as WalStatus;
    const age = Math.max(0, Math.round((now - Date.parse(status.updated_at)) / 60_000));
    return { configured: true, ok: true, missing: false, error: null, location: source.location, status, age_minutes: Number.isFinite(age) ? age : null };
  } catch (error) {
    const name = (error as { name?: string }).name;
    if (name === 'NoSuchKey' || name === 'NotFound') return { ...empty, configured: true, ok: true, missing: true, location: source.location };
    return { ...empty, configured: true, error: 'Status arsip WAL tidak bisa dibaca (' + (name ?? errorText(error)) + ').', location: source.location };
  }
}

// ---- Cloudflare (read-only token): zone status, DNS proxy state, R2 usage per bucket ---------------------------

export type CloudflareInfo = {
  configured: boolean; ok: boolean; error: string | null;
  zone: { name: string; status: string; plan: string | null; paused: boolean } | null;
  dns: { name: string; type: string; proxied: boolean }[];
  buckets: { name: string; ok: boolean; object_count: number | null; payload_bytes: number | null; error: string | null }[];
  r2_free_bytes: number;
};
type Fetcher = typeof fetch;

export async function loadCloudflare(env: Env, fetcher: Fetcher = fetch): Promise<CloudflareInfo> {
  const token = env.CLOUDFLARE_API_TOKEN; const account = env.CLOUDFLARE_ACCOUNT_ID; const zoneId = env.CLOUDFLARE_ZONE_ID;
  const freeBytes = Number(env.MONITOR_R2_FREE_GB ?? 10) * 1_000_000_000;
  const empty: CloudflareInfo = { configured: false, ok: false, error: null, zone: null, dns: [], buckets: [], r2_free_bytes: freeBytes };
  if (!token || (!account && !zoneId)) return empty;
  const call = async <T>(path: string): Promise<T> => {
    const response = await fetcher('https://api.cloudflare.com/client/v4' + path, { headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(12_000) });
    const body = (await response.json().catch(() => null)) as { success?: boolean; result?: T; errors?: { message?: string }[] } | null;
    if (!response.ok || !body?.success) throw new Error(body?.errors?.[0]?.message ?? 'HTTP ' + response.status);
    return body.result as T;
  };
  const info: CloudflareInfo = { ...empty, configured: true, ok: true };
  const problems: string[] = [];
  if (zoneId) {
    try {
      const zone = await call<{ name: string; status: string; paused: boolean; plan?: { name?: string } }>('/zones/' + zoneId);
      info.zone = { name: zone.name, status: zone.status, plan: zone.plan?.name ?? null, paused: zone.paused };
      const records = await call<{ name: string; type: string; proxied?: boolean }[]>('/zones/' + zoneId + '/dns_records?per_page=100');
      info.dns = records.filter((record) => ['A', 'AAAA', 'CNAME'].includes(record.type)).map((record) => ({ name: record.name, type: record.type, proxied: Boolean(record.proxied) }));
    } catch (error) { problems.push('Zona: ' + errorText(error)); }
  }
  if (account) {
    const names = (env.MONITOR_R2_BUCKETS ?? 'caked-media,caked-backup').split(',').map((name) => name.trim()).filter(Boolean);
    for (const name of names) {
      try {
        const usage = await call<{ objectCount?: number | string; payloadSize?: number | string; metadataSize?: number | string }>('/accounts/' + account + '/r2/buckets/' + encodeURIComponent(name) + '/usage');
        info.buckets.push({ name, ok: true, object_count: Number(usage.objectCount ?? 0), payload_bytes: Number(usage.payloadSize ?? 0) + Number(usage.metadataSize ?? 0), error: null });
      } catch (error) { info.buckets.push({ name, ok: false, object_count: null, payload_bytes: null, error: errorText(error) }); problems.push('R2 ' + name + ': ' + errorText(error)); }
    }
  }
  if (problems.length) { info.ok = false; info.error = problems.join(' · '); }
  return info;
}

// ---- SSL certificates -------------------------------------------------------------------------------------------

export type SslInfo = { domain: string; valid_to: string | null; days_left: number | null; error: string | null };

export function checkCertificate(domain: string): Promise<SslInfo> {
  return new Promise((resolve) => {
    const socket = tls.connect({ host: domain, port: 443, servername: domain, timeout: 8_000 }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      const validTo = cert?.valid_to ? new Date(cert.valid_to) : null;
      if (!validTo || Number.isNaN(validTo.getTime())) { resolve({ domain, valid_to: null, days_left: null, error: 'Tanggal sertifikat tidak terbaca' }); return; }
      resolve({ domain, valid_to: validTo.toISOString(), days_left: Math.floor((validTo.getTime() - Date.now()) / 86_400_000), error: null });
    });
    socket.on('timeout', () => { socket.destroy(); resolve({ domain, valid_to: null, days_left: null, error: 'Tidak ada respons' }); });
    socket.on('error', (error) => resolve({ domain, valid_to: null, days_left: null, error: errorText(error) }));
  });
}

// ---- Docker images: the app container cannot see Docker, so a cron script on the VPS writes a small JSON file ----

export type DockerStats = { available: boolean; error: string | null; generated_at: string | null; age_hours: number | null; images_count: number | null; images_bytes: number | null; reclaimable_bytes: number | null; containers_running: number | null; host_disk_total_bytes: number | null; host_disk_used_bytes: number | null };

/** "43.6GB", "650MB", "1.2kB" → bytes (Docker prints human sizes). */
export function parseDockerSize(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const match = /^([\d.]+)\s*([kKMGT]?i?B)/.exec(value.trim());
  if (!match) return null;
  const unit = match[2]!.toLowerCase().replace('i', '');
  const power = { b: 0, kb: 1, mb: 2, gb: 3, tb: 4 }[unit] ?? 0;
  return Math.round(Number(match[1]) * 1000 ** power);
}

export async function loadDockerStats(file: string, now = Date.now()): Promise<DockerStats> {
  const none = { images_count: null, images_bytes: null, reclaimable_bytes: null, containers_running: null, host_disk_total_bytes: null, host_disk_used_bytes: null, generated_at: null, age_hours: null };
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>; }
  catch { return { available: false, error: 'Berkas statistik VPS belum ada (' + file + '). Pasang skrip deploy/host-stats.sh di VPS.', ...none }; }
  const generated = typeof raw.generated_at === 'string' ? Date.parse(raw.generated_at) : NaN;
  const count = (value: unknown) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : null);
  return {
    available: true, error: null, generated_at: Number.isNaN(generated) ? null : new Date(generated).toISOString(),
    age_hours: Number.isNaN(generated) ? null : Math.round(((now - generated) / 3_600_000) * 10) / 10,
    images_count: count(raw.images_count), images_bytes: parseDockerSize(raw.images_size), reclaimable_bytes: parseDockerSize(raw.images_reclaimable),
    containers_running: count(raw.containers_running), host_disk_total_bytes: count(raw.disk_total_bytes), host_disk_used_bytes: count(raw.disk_used_bytes),
  };
}
