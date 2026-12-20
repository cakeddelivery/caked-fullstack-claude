import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { placesUsage } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import { LAMONGAN_BBOX } from './service.js';

/**
 * Saran alamat Google Places (New), the main source (Cak Ed, 8 Des 2026). The browser never sees a key: this server calls Google, counts the usage per key and month,
 * and the caller falls back to Photon when no key is left. Several keys rotate by week (Senin 00.00 WIB), a key also yields to the next one when its monthly
 * Place Details count reaches the limit. Autocomplete runs inside a session token, so Google bills the session through its Place Details call.
 */
const WEEK_MS = 7 * 24 * 3_600_000;
/** Senin 7 Des 2026 00.00 WIB: the first rotation week starts here. */
const ROTATION_EPOCH = Date.parse('2026-12-06T17:00:00Z');
const TIMEOUT_MS = 4000;
/** Most Google calls (autocomplete + details) per WIB day, all clients together. */
export const DAILY_CAP = 3000;
export const SKU = { autocomplete: 'AUTOCOMPLETE', details: 'DETAILS', photon: 'PHOTON', daily: 'DAILY' } as const;

export type GoogleSuggestion = { label: string; place_id: string };
export type GoogleKeyUsage = { key_hash: string; label: string; details: number; autocomplete: number; limit: number; active: boolean; blocked: boolean };

export const keyHash = (key: string): string => createHash('sha256').update(key).digest('hex').slice(0, 12);
export const periodOf = (now: Date): string => new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 7); // month in WIB
export const rotationIndex = (now: Date, keyCount: number): number => keyCount <= 0 ? 0 : Math.max(0, Math.floor((now.getTime() - ROTATION_EPOCH) / WEEK_MS)) % keyCount;
export const nextRotationAt = (now: Date): Date => new Date(ROTATION_EPOCH + (Math.max(0, Math.floor((now.getTime() - ROTATION_EPOCH) / WEEK_MS)) + 1) * WEEK_MS);
/** The week's key first, then the others in order. */
export const keyOrder = (keys: readonly string[], now: Date): string[] => { const first = rotationIndex(now, keys.length); return [...keys.slice(first), ...keys.slice(0, first)]; };

export function createGoogleSuggester(config: { keys: string[]; monthlyLimit: number }, db: Database, fetcher: typeof fetch = fetch, clock: () => Date = () => new Date()) {
  const blockedUntil = new Map<string, number>(); // key hash -> epoch ms; a key Google refused rests until the next hour
  // Global daily cap across all clients, kept in places_usage so a restart does not reset it (audit 19 Des 2026, N33): many IPs cannot burn the paid quota; beyond it callers fall back to Photon.
  const dayOf = (): string => new Date(clock().getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
  const underDailyCap = async (): Promise<boolean> => {
    const [row] = await db.select({ count: placesUsage.count }).from(placesUsage).where(and(eq(placesUsage.keyHash, 'daily'), eq(placesUsage.period, dayOf()), eq(placesUsage.sku, SKU.daily))).limit(1);
    return (row?.count ?? 0) < DAILY_CAP;
  };
  const bumpDaily = async (): Promise<void> => {
    await db.insert(placesUsage).values({ keyHash: 'daily', period: dayOf(), sku: SKU.daily, count: 1 }).onConflictDoUpdate({ target: [placesUsage.keyHash, placesUsage.period, placesUsage.sku], set: { count: sql`${placesUsage.count} + 1` } });
  };

  async function counts(hash: string, period: string): Promise<{ details: number; autocomplete: number }> {
    const rows = await db.select({ sku: placesUsage.sku, count: placesUsage.count }).from(placesUsage).where(and(eq(placesUsage.keyHash, hash), eq(placesUsage.period, period)));
    return { details: rows.find((row) => row.sku === SKU.details)?.count ?? 0, autocomplete: rows.find((row) => row.sku === SKU.autocomplete)?.count ?? 0 };
  }
  async function bump(hash: string, sku: string): Promise<void> {
    await db.insert(placesUsage).values({ keyHash: hash, period: periodOf(clock()), sku, count: 1 }).onConflictDoUpdate({ target: [placesUsage.keyHash, placesUsage.period, placesUsage.sku], set: { count: sql`${placesUsage.count} + 1` } });
  }
  /** Keys that may still serve a request, in rotation order. */
  async function usable(): Promise<string[]> {
    const now = clock();
    const period = periodOf(now);
    const result: string[] = [];
    for (const key of keyOrder(config.keys, now)) {
      const hash = keyHash(key);
      if ((blockedUntil.get(hash) ?? 0) > now.getTime()) continue;
      if ((await counts(hash, period)).details >= config.monthlyLimit) continue;
      result.push(key);
    }
    return result;
  }
  const refuse = (hash: string): void => { blockedUntil.set(hash, clock().getTime() + 3_600_000); };

  async function call(key: string, url: string, init: RequestInit): Promise<Response | null> {
    try {
      const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'content-type': 'application/json', 'x-goog-api-key': key, ...(init.headers as Record<string, string> | undefined) } });
      if (response.status === 403 || response.status === 429) { refuse(keyHash(key)); return null; }
      return response.ok ? response : null;
    } catch {
      return null;
    }
  }

  return {
    async available(): Promise<boolean> { return config.keys.length > 0 && (await usable()).length > 0; },
    /** Suggestions for a typed text, Lamongan biased; null when no key could answer (the caller falls back to Photon). */
    async search(q: string, session: string, limit: number): Promise<GoogleSuggestion[] | null> {
      const [west, south, east, north] = LAMONGAN_BBOX.split(',').map(Number) as [number, number, number, number];
      if (!(await underDailyCap())) return null;
      for (const key of await usable()) {
        const response = await call(key, 'https://places.googleapis.com/v1/places:autocomplete', { method: 'POST', body: JSON.stringify({
          input: q, sessionToken: session, languageCode: 'id', regionCode: 'ID',
          locationBias: { rectangle: { low: { latitude: south, longitude: west }, high: { latitude: north, longitude: east } } },
        }) });
        if (!response) continue;
        await bumpDaily();
        await bump(keyHash(key), SKU.autocomplete);
        const body = (await response.json()) as { suggestions?: { placePrediction?: { placeId?: string; text?: { text?: string } } }[] };
        return (body.suggestions ?? []).flatMap((item) => item.placePrediction?.placeId && item.placePrediction.text?.text ? [{ label: item.placePrediction.text.text, place_id: item.placePrediction.placeId }] : []).slice(0, limit);
      }
      return null;
    },
    /** The map point of a chosen suggestion (Place Details, location only = the cheapest tier); counts toward the key's monthly limit. */
    async detail(placeId: string, session: string): Promise<{ latitude: number; longitude: number }> {
      if (!(await underDailyCap())) throw new AppError(503, 'PLACES_UNAVAILABLE', 'Titik tempat belum bisa diambil. Geser pin di peta atau coba lagi.');
      for (const key of await usable()) {
        const response = await call(key, 'https://places.googleapis.com/v1/places/' + encodeURIComponent(placeId) + '?sessionToken=' + encodeURIComponent(session), { method: 'GET', headers: { 'x-goog-fieldmask': 'location' } });
        if (!response) continue;
        await bumpDaily();
        await bump(keyHash(key), SKU.details);
        const body = (await response.json()) as { location?: { latitude?: number; longitude?: number } };
        if (typeof body.location?.latitude === 'number' && typeof body.location.longitude === 'number') return { latitude: body.location.latitude, longitude: body.location.longitude };
      }
      throw new AppError(503, 'PLACES_UNAVAILABLE', 'Titik tempat belum bisa diambil. Geser pin di peta atau coba lagi.');
    },
    /** Owner dashboard: usage per key this month, which key is active this week. */
    async usage(): Promise<{ period: string; limit: number; keys: GoogleKeyUsage[]; next_rotation_at: string }> {
      const now = clock();
      const period = periodOf(now);
      const active = keyHash(keyOrder(config.keys, now)[0] ?? '');
      const keys: GoogleKeyUsage[] = [];
      for (const [index, key] of config.keys.entries()) {
        const hash = keyHash(key);
        const used = await counts(hash, period);
        keys.push({ key_hash: hash, label: 'Kunci ' + (index + 1) + ' (…' + key.slice(-4) + ')', ...used, limit: config.monthlyLimit, active: hash === active, blocked: (blockedUntil.get(hash) ?? 0) > now.getTime() });
      }
      return { period, limit: config.monthlyLimit, keys, next_rotation_at: nextRotationAt(now).toISOString() };
    },
  };
}

export async function photonUsage(db: Database, now: Date): Promise<number> {
  const [row] = await db.select({ count: placesUsage.count }).from(placesUsage).where(and(eq(placesUsage.keyHash, 'photon'), eq(placesUsage.period, periodOf(now)), eq(placesUsage.sku, SKU.photon))).limit(1);
  return row?.count ?? 0;
}
export async function bumpPhoton(db: Database, now: Date): Promise<void> {
  await db.insert(placesUsage).values({ keyHash: 'photon', period: periodOf(now), sku: SKU.photon, count: 1 }).onConflictDoUpdate({ target: [placesUsage.keyHash, placesUsage.period, placesUsage.sku], set: { count: sql`${placesUsage.count} + 1` } });
}
