import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGroqNotaReader, type NotaReader } from '../src/adapters/nota-reader.js';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { NOTA_UNREAD, notaFill, type NotaResult } from '../src/shared/nota-total.js';
import { authHeader, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const key = 'gsk-uji-1234567890';
const photo = tinyJpeg(41);
const answer = (content: string) => (async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })) as typeof fetch;
const reader = (fetcher: typeof fetch) => createGroqNotaReader({ apiKey: key, model: 'qwen/uji', fetcher });

describe('cadangan AI pembaca nota', () => {
  it('mengirim hanya instruksi dan foto, dengan kunci di header', async () => {
    let seen: { url: string; headers: Record<string, string>; body: { model: string; reasoning_effort?: string; messages: { role: string; content: { type: string; text?: string; image_url?: { url: string } }[] }[] } } | null = null;
    const fetcher = (async (input: URL | RequestInfo, init?: RequestInit) => {
      seen = { url: String(input), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) };
      return answer('{"total":47500,"cash":50000,"change":2500}')(input);
    }) as typeof fetch;
    expect(await reader(fetcher).read(photo)).toEqual({ total: 47500, quantity: null, items: null });
    const sent = seen!;
    expect(sent.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(sent.headers.authorization).toBe('Bearer ' + key);
    expect(sent.body.reasoning_effort).toBe('none');
    expect(sent.body.messages).toHaveLength(1);
    expect(sent.body.messages[0]!.content.map((part) => part.type)).toEqual(['text', 'image_url']);
    expect(sent.body.messages[0]!.content[0]!.text).toContain('untrusted');
    expect(sent.body.messages[0]!.content[1]!.image_url!.url).toBe(photo);
  });

  it('mengosongkan total yang tidak cocok dengan tunai dan kembalian, atau yang tidak diyakini', async () => {
    const total = async (content: string) => (await reader(answer(content)).read(photo)).total;
    expect(await total('{"total":50000,"cash":50000,"change":2500}')).toBeNull();
    expect(await total('{"total":75000,"cash":50000,"change":null}')).toBeNull();
    expect(await total('{"total":null}')).toBeNull();
    expect(await total('{"total":"banyak"}')).toBeNull();
    expect(await total('{"total":3}')).toBeNull();
    expect(await total('{"total":32000,"cash":null,"change":null}')).toBe(32000);
  });

  it('menjumlahkan jumlah hanya bila rincian item pas, dan menolak harga satu item sebagai total', async () => {
    const ask = (content: object) => reader(answer(JSON.stringify(content))).read(photo);
    const items = [{ quantity: 2, amount: 30000 }, { quantity: 3, amount: 15000 }];
    expect(await ask({ total: 45000, items })).toEqual({ total: 45000, quantity: 5, items: 2 });
    expect(await ask({ total: 30000, items })).toEqual({ total: null, quantity: null, items: null });
    expect(await ask({ total: 60000, items })).toEqual({ total: 60000, quantity: null, items: null });
    expect(await ask({ total: 40500, subtotal: 45000, items })).toEqual({ total: 40500, quantity: 5, items: 2 });
    expect(await ask({ total: 45000, items: [items[0], { quantity: null, amount: 15000 }] })).toEqual({ total: 45000, quantity: null, items: 2 });
    expect(await ask({ total: 45000, items: [items[0], { quantity: 3, amount: 'x' }] })).toEqual({ total: 45000, quantity: null, items: null });
  });

  it('melempar kode galat bersama tanpa membocorkan kunci', async () => {
    const refused = await reader((async () => new Response('limit ' + key, { status: 429 })) as typeof fetch).read(photo).catch((caught: unknown) => caught);
    expect(refused).toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(String((refused as Error).message)).not.toContain(key);
    await expect(reader(answer('bukan json')).read(photo)).rejects.toMatchObject({ code: 'BAD_OUTPUT' });
    await expect(reader((async () => { throw new DOMException('lambat', 'TimeoutError'); }) as typeof fetch).read(photo)).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
});

describe('isian kolom dari nota', () => {
  it('tidak menimpa angka yang diketik driver', () => {
    expect(notaFill('', '', 45000)).toBe('FILL');
    expect(notaFill('0', '', 45000)).toBe('FILL');
    expect(notaFill('40000', '40000', 45000)).toBe('FILL');
    expect(notaFill('45000', '', 45000)).toBe('SAME');
    expect(notaFill('44000', '', 45000)).toBe('SUGGEST');
    expect(notaFill('44000', '40000', 45000)).toBe('SUGGEST');
  });
});

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('POST /driver/orders/:id/nota-read (Cak Ed, 28 Des 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-nota-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let driver: { userId: string; driverId: string; token: string };
  let other: { userId: string; driverId: string; token: string };
  const found: NotaResult = { total: 45000, quantity: 5, items: 2 };
  let next: () => Promise<NotaResult> = async () => found;
  const asked: string[] = [];
  const notaReader: NotaReader = { model: 'uji', read: (sent) => { asked.push(sent); return next(); } };

  const call = (url: string, token: string, payload: unknown) =>
    app.inject({ method: 'POST', url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), 'content-type': 'application/json' }, payload: JSON.stringify(payload) });
  const created = async (): Promise<string> => {
    const res = await call('/driver/orders', driver.token, withDriverParties({
      service_code: 'ED_FOOD', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Warung Uji, Jl. Lamongrejo 12' },
      destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', payment_method: 'CASH_COD',
    }));
    expect(res.statusCode).toBe(201);
    return res.json().data.id as string;
  };
  const step = (orderId: string, progress_type: string) => call('/driver/orders/' + orderId + '/progress', driver.token, { progress_type });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'NTA');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3047), { notaReader });
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    other = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('memberi hasil baca hanya kepada driver yang memegang order, sebelum pesanan diambil', async () => {
    const orderId = await created();
    await step(orderId, 'GOING_TO_PICKUP');
    const read = await call('/driver/orders/' + orderId + '/nota-read', driver.token, { photo });
    expect(read.statusCode).toBe(200);
    expect(read.json().data).toEqual(found);

    const before = asked.length;
    expect((await call('/driver/orders/' + orderId + '/nota-read', other.token, { photo })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/v1/driver/orders/' + orderId + '/nota-read', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ photo }) })).statusCode).toBe(401);
    expect((await call('/driver/orders/' + orderId + '/nota-read', driver.token, { photo: 'https://contoh.invalid/' + 'a'.repeat(80) })).statusCode).toBe(400);
    expect((await call('/driver/orders/' + orderId + '/nota-read', driver.token, { photo, customer_name: 'x' })).statusCode).toBe(400);

    await step(orderId, 'ARRIVED_PICKUP');
    await step(orderId, 'PICKED_UP');
    const late = await call('/driver/orders/' + orderId + '/nota-read', driver.token, { photo });
    expect(late.statusCode).toBe(422);
    expect(asked.length).toBe(before);
  });

  it('menjawab kosong bila AI gagal, supaya driver tetap bisa mengetik', async () => {
    const orderId = await created();
    await step(orderId, 'GOING_TO_PICKUP');
    next = async () => { throw new Error('lambat'); };
    const read = await call('/driver/orders/' + orderId + '/nota-read', driver.token, { photo });
    expect(read.statusCode).toBe(200);
    expect(read.json().data).toEqual(NOTA_UNREAD);
    next = async () => NOTA_UNREAD;
    expect((await call('/driver/orders/' + orderId + '/nota-read', driver.token, { photo })).json().data).toEqual(NOTA_UNREAD);
  });
});
