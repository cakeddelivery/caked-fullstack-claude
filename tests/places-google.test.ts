import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDatabase } from '../src/db/client.js';
import { placesUsage } from '../src/db/schema.js';
import { createGoogleSuggester, DAILY_CAP, keyHash, keyOrder, nextRotationAt, periodOf, rotationIndex } from '../src/modules/places/google.js';
import { prepareDatabase, requireTestDatabase } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe('Saran alamat Google: rotasi kunci mingguan', () => {
  const keys = ['KUNCI-SATU-1111', 'KUNCI-DUA-2222', 'KUNCI-TIGA-3333'];
  it('berganti tiap Senin 00.00 WIB dan memutar urutan kunci', () => {
    expect(rotationIndex(new Date('2026-12-07T00:00:00+07:00'), 3)).toBe(0);
    expect(rotationIndex(new Date('2026-12-13T23:59:00+07:00'), 3)).toBe(0);
    expect(rotationIndex(new Date('2026-12-14T00:00:00+07:00'), 3)).toBe(1);
    expect(rotationIndex(new Date('2026-12-28T00:00:00+07:00'), 3)).toBe(0);
    expect(keyOrder(keys, new Date('2026-12-14T10:00:00+07:00'))).toEqual(['KUNCI-DUA-2222', 'KUNCI-TIGA-3333', 'KUNCI-SATU-1111']);
    expect(nextRotationAt(new Date('2026-12-08T10:00:00+07:00')).toISOString()).toBe(new Date('2026-12-14T00:00:00+07:00').toISOString());
    expect(periodOf(new Date('2026-12-31T20:00:00Z'))).toBe('2027-01'); // 03.00 WIB on 1 Jan
  });
});

describe.skipIf(!databaseUrl)('Saran alamat Google: kuota dan cadangan', () => {
  const resources = createDatabase(databaseUrl!);
  const keys = ['KUNCI-SATU-1111', 'KUNCI-DUA-2222'];
  const now = new Date('2026-12-08T10:00:00+07:00'); // week 0: key one first
  const calls: { url: string; key: string }[] = [];
  let refuseFirst = false;
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const key = (init?.headers as Record<string, string>)['x-goog-api-key']!;
    calls.push({ url: String(url), key });
    if (refuseFirst && key === keys[0]) return new Response('quota', { status: 429 });
    if (String(url).includes('autocomplete')) return new Response(JSON.stringify({ suggestions: [{ placePrediction: { placeId: 'PLACE-1', text: { text: 'Stasiun Lamongan, Jawa Timur' } } }, { queryPrediction: { text: { text: 'abaikan' } } }] }), { status: 200 });
    return new Response(JSON.stringify({ location: { latitude: -7.1167, longitude: 112.4167 } }), { status: 200 });
  }) as unknown as typeof fetch;

  beforeAll(async () => { await prepareDatabase(resources.db); for (const key of keys) await resources.db.delete(placesUsage).where(eq(placesUsage.keyHash, keyHash(key))); });
  afterAll(async () => { for (const key of keys) await resources.db.delete(placesUsage).where(eq(placesUsage.keyHash, keyHash(key))); await resources.client.end(); });

  it('memakai kunci minggu ini, hanya memetakan saran tempat, dan menghitung pemakaian per kunci', async () => {
    const google = createGoogleSuggester({ keys, monthlyLimit: 2 }, resources.db, fetcher, () => now);
    const found = await google.search('stasiun lamongan', 'sesi-12345678', 6);
    expect(found).toEqual([{ label: 'Stasiun Lamongan, Jawa Timur', place_id: 'PLACE-1' }]);
    expect(calls.at(-1)!.key).toBe(keys[0]);
    expect(await google.detail('PLACE-1', 'sesi-12345678')).toEqual({ latitude: -7.1167, longitude: 112.4167 });
    const usage = await google.usage();
    expect(usage.keys[0]).toMatchObject({ details: 1, autocomplete: 1, active: true, limit: 2 });
    expect(usage.keys[1]).toMatchObject({ details: 0, active: false });
    expect(usage.keys[0]!.label).toBe('Kunci 1 (…1111)'); // never the whole key
  });

  it('pindah ke kunci berikutnya saat kuota Place Details habis, dan null bila semua habis', async () => {
    const google = createGoogleSuggester({ keys, monthlyLimit: 2 }, resources.db, fetcher, () => now);
    await google.detail('PLACE-2', 's-2-12345678'); // key one reaches 2
    calls.length = 0;
    await google.detail('PLACE-3', 's-3-12345678');
    expect(calls.at(-1)!.key).toBe(keys[1]);
    await google.detail('PLACE-4', 's-4-12345678'); // key two reaches 2
    expect(await google.available()).toBe(false);
    expect(await google.search('stasiun', 's-5-12345678', 6)).toBeNull(); // the caller falls back to Photon
    await expect(google.detail('PLACE-5', 's-5-12345678')).rejects.toMatchObject({ statusCode: 503 });
  });

  it('kunci yang ditolak Google (429) dilewati dan kunci cadangan menjawab', async () => {
    for (const key of keys) await resources.db.delete(placesUsage).where(eq(placesUsage.keyHash, keyHash(key)));
    refuseFirst = true;
    const google = createGoogleSuggester({ keys, monthlyLimit: 9500 }, resources.db, fetcher, () => now);
    calls.length = 0;
    expect(await google.search('stasiun lamongan', 's-6-12345678', 6)).toHaveLength(1);
    expect(calls.map((call) => call.key)).toEqual([keys[0], keys[1]]);
    expect((await google.usage()).keys[0]).toMatchObject({ blocked: true });
    refuseFirst = false;
  });

  it('batas harian global tersimpan di database: setelah DAILY_CAP, pencarian null dan detail ditolak, juga setelah restart', async () => {
    await resources.db.delete(placesUsage).where(eq(placesUsage.keyHash, 'daily'));
    await resources.db.insert(placesUsage).values({ keyHash: 'daily', period: '2026-12-08', sku: 'DAILY', count: DAILY_CAP - 1 });
    const make = () => createGoogleSuggester({ keys: ['KUNCI-CAP-9999'], monthlyLimit: 1_000_000 }, resources.db, fetcher, () => now);
    expect(await make().search('stasiun', 'sesi-12345678', 5)).not.toBeNull(); // the last call of the day
    const restarted = make(); // a new instance (server restart) still knows the day is used up
    expect(await restarted.search('stasiun', 'sesi-12345678', 5)).toBeNull();
    await expect(restarted.detail('PLACE-CAP', 'sesi-12345678')).rejects.toMatchObject({ statusCode: 503 });
    await resources.db.delete(placesUsage).where(eq(placesUsage.keyHash, 'daily'));
    await resources.db.delete(placesUsage).where(eq(placesUsage.keyHash, keyHash('KUNCI-CAP-9999')));
  });
});
