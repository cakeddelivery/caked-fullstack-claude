import { readFileSync } from 'node:fs';
import os from 'node:os';

/** Request counters kept in memory (24 h of per-minute buckets). They reset on every deploy/restart, which the page says. */
export type RequestWindow = { requests: number; errors_5xx: number; errors_4xx: number; avg_ms: number | null; p95_ms: number | null };
type Bucket = { count: number; e4: number; e5: number; sumMs: number; samples: number[] };
const SAMPLE_CAP = 80;
const KEEP_MINUTES = 24 * 60;

export function createRequestMetrics(now: () => number = Date.now) {
  const buckets = new Map<number, Bucket>();
  const startedAt = now();
  return {
    startedAt,
    record(statusCode: number, ms: number): void {
      const minute = Math.floor(now() / 60_000);
      let bucket = buckets.get(minute);
      if (!bucket) {
        bucket = { count: 0, e4: 0, e5: 0, sumMs: 0, samples: [] };
        buckets.set(minute, bucket);
        for (const key of buckets.keys()) if (key < minute - KEEP_MINUTES) buckets.delete(key);
      }
      bucket.count += 1; bucket.sumMs += ms;
      if (statusCode >= 500) bucket.e5 += 1; else if (statusCode >= 400 && statusCode !== 401 && statusCode !== 404) bucket.e4 += 1;
      if (bucket.samples.length < SAMPLE_CAP) bucket.samples.push(ms); else bucket.samples[Math.floor(Math.random() * SAMPLE_CAP)] = ms;
    },
    /** Totals over the last `minutes` minutes. */
    window(minutes: number): RequestWindow {
      const from = Math.floor(now() / 60_000) - minutes + 1;
      return summarize([...buckets.entries()].filter(([key]) => key >= from).map(([, bucket]) => bucket));
    },
    /** One entry per hour, oldest first, for the last `hours` hours (the current hour is partial). */
    hourly(hours = 24): { hour_start: string; requests: number; errors_5xx: number; p95_ms: number | null }[] {
      const currentHour = Math.floor(now() / 3_600_000);
      const out = [];
      for (let hour = currentHour - hours + 1; hour <= currentHour; hour++) {
        const items = [...buckets.entries()].filter(([key]) => Math.floor(key / 60) === hour).map(([, bucket]) => bucket);
        const summary = summarize(items);
        out.push({ hour_start: new Date(hour * 3_600_000).toISOString(), requests: summary.requests, errors_5xx: summary.errors_5xx, p95_ms: summary.p95_ms });
      }
      return out;
    },
  };
}
export type RequestMetrics = ReturnType<typeof createRequestMetrics>;

function summarize(items: Bucket[]): RequestWindow {
  const requests = items.reduce((total, item) => total + item.count, 0);
  if (!requests) return { requests: 0, errors_5xx: 0, errors_4xx: 0, avg_ms: null, p95_ms: null };
  const samples = items.flatMap((item) => item.samples).sort((a, b) => a - b);
  return {
    requests, errors_5xx: items.reduce((total, item) => total + item.e5, 0), errors_4xx: items.reduce((total, item) => total + item.e4, 0),
    avg_ms: Math.round(items.reduce((total, item) => total + item.sumMs, 0) / requests),
    p95_ms: samples.length ? Math.round(samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.95))]!) : null,
  };
}

// ---- Host (VPS) numbers read from inside the container: /proc is the host's, so RAM and CPU are the VPS's. ----

export type HostStats = {
  memory: { total_bytes: number; available_bytes: number; used_percent: number };
  cpu: { percent: number | null; cores: number; load1: number; load5: number; load15: number };
  uptime_seconds: number;
  process: { uptime_seconds: number; rss_bytes: number; node: string; started_at: string };
};

export function parseMeminfo(text: string): { total: number; available: number } | null {
  const read = (name: string) => { const match = new RegExp('^' + name + ':\\s+(\\d+)\\s*kB', 'm').exec(text); return match ? Number(match[1]) * 1024 : null; };
  const total = read('MemTotal'); const available = read('MemAvailable');
  return total && available !== null ? { total, available } : null;
}

let lastCpu: { at: number; idle: number; total: number; percent: number | null } | null = null;
function cpuPercent(): number | null {
  const cpus = os.cpus();
  let idle = 0; let total = 0;
  for (const cpu of cpus) { idle += cpu.times.idle; total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq; }
  const now = Date.now();
  if (!lastCpu) { lastCpu = { at: now, idle, total, percent: null }; return null; }
  if (now - lastCpu.at < 2_000) return lastCpu.percent;
  const totalDelta = total - lastCpu.total; const idleDelta = idle - lastCpu.idle;
  const percent = totalDelta > 0 ? Math.max(0, Math.min(100, Math.round((1 - idleDelta / totalDelta) * 100))) : null;
  lastCpu = { at: now, idle, total, percent };
  return percent;
}

export function readHostStats(startedAt: number): HostStats {
  let mem: { total: number; available: number } | null = null;
  try { mem = parseMeminfo(readFileSync('/proc/meminfo', 'utf8')); } catch { mem = null; }
  const total = mem?.total ?? os.totalmem(); const available = mem?.available ?? os.freemem();
  const [load1 = 0, load5 = 0, load15 = 0] = os.loadavg();
  return {
    memory: { total_bytes: total, available_bytes: available, used_percent: Math.round((1 - available / total) * 1000) / 10 },
    cpu: { percent: cpuPercent(), cores: os.cpus().length || 1, load1: Math.round(load1 * 100) / 100, load5: Math.round(load5 * 100) / 100, load15: Math.round(load15 * 100) / 100 },
    uptime_seconds: Math.round(os.uptime()),
    process: { uptime_seconds: Math.round((Date.now() - startedAt) / 1000), rss_bytes: process.memoryUsage().rss, node: process.version, started_at: new Date(startedAt).toISOString() },
  };
}
