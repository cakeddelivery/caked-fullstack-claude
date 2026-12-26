import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { OrderParserError, type OrderParser, type ParserContext, type RawParse } from '../src/adapters/order-parser.js';
import { createDatabase } from '../src/db/client.js';
import { aiParserLogs, areas, orders, outlets, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();
/** Nama yang tidak dipakai tes lain di database yang sama. Huruf berselang dua deret: pembaca merapatkan huruf yang diulang tiga kali ("gigggb"). */
const mark = [...String(Date.now()).slice(-6)].map((digit, at) => (at % 2 ? 'klmnopqrst' : 'abcdefghij')[Number(digit)]!).join('');
const desa = 'Desauji' + mark; const other = 'Desalain' + mark;
const region = desa + ', Kecuji' + mark + ', Lamongan'; const otherRegion = other + ', Kecuji' + mark + ', Lamongan';

describe.skipIf(!databaseUrl)('Order Manual: isi form dari chat', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let ops: { userId: string; token: string };
  let local: Awaited<ReturnType<typeof buildApp>>; let assisted: Awaited<ReturnType<typeof buildApp>>;
  let seen: { text: string; context: ParserContext }[] = [];
  let answer: () => Promise<RawParse> = async () => ({});
  const assistant: OrderParser = { enabled: true, model: 'model-uji', parse: (text, context) => { seen.push({ text, context }); return answer(); } };
  const post = (target: typeof local, url: string, payload: unknown, headers: Record<string, string> = {}) => target.inject({ method: 'POST', url: '/api/v1' + url, headers: { ...authHeader(ops.token), ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(payload) });
  const parse = async (target: typeof local, text: string, over: Record<string, unknown> = {}) => { const response = await post(target, '/admin/orders/parse', { text, ...over }); expect(response.statusCode).toBe(200); return { data: response.json().data, requestId: response.json().meta.request_id as string }; };
  const log = async (requestId: string) => (await resources.db.select().from(aiParserLogs).where(eq(aiParserLogs.requestId, requestId)))[0]!;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const [area] = await resources.db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(asc(areas.code)).limit(1);
    await resources.db.insert(setupCharges).values([region, otherRegion].map((name) => ({ areaId: area!.id, regionName: name, regionKey: regionKey(name), tariffType: 'NO_LAMKOT', amount: 15000 })));
    await resources.db.insert(outlets).values({ areaId: area!.id, name: 'Depot Uji ' + mark, nameNormalized: 'depot uji ' + mark, address: 'Jl. Outlet Uji 7', regionName: otherRegion, serviceFamily: 'FOOD' });
    local = await buildApp(testConfig(databaseUrl!, storageDir, 3031));
    assisted = await buildApp(testConfig(databaseUrl!, storageDir, 3032), { orderAssistant: assistant });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Chat');
  });
  beforeEach(() => { seen = []; answer = async () => ({}); });
  afterAll(async () => { await local?.close(); await assisted?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('membaca chat tidak beraturan sampai ke region, tempat beli, pesanan, jadwal, dan catatan', async () => {
    const { data, requestId } = await parse(local, 'kak mau pesen nasi goreng 2 sama es teh 1 di warung sederhana ' + mark + ' ya, anter ke rumah pak rt ds ' + desa + ' rt 2, a.n Rina 0812-0000-0301, bayarnya tf. jangan pedes');
    expect(data).toMatchObject({
      service_code: 'ED_FOOD', customer_name: 'Rina', customer_whatsapp: '+6281200000301', payment_method: 'BANK_TRANSFER', read_by: 'LOCAL',
      pickup: { outlet_name: 'warung sederhana ' + mark, address: null }, destination: { region_name: region }, item_description: 'nasi goreng 2\nes teh 1', notes: 'jangan pedes',
    });
    expect(data.destination.address).toContain('ds ' + desa);
    expect((await log(requestId)).matches).toMatchObject({ read_by: 'LOCAL', evaluation: { execution: 'local', provider_called: false, status: 'success' } });
  });

  it('mengembalikan isian khusus Ed Car dan Ed Send', async () => {
    const car = (await parse(local, 'mau pesan mobil buat 4 orang jemput di stasiun lamongan antar ke bandara juanda, a.n Doni 081200000302')).data;
    expect(car).toMatchObject({ service_code: 'ED_CAR', passenger_count: 4, pickup: { address: 'stasiun lamongan' }, destination: { address: 'bandara juanda' } });
    const send = (await parse(local, 'Pengirim: Toko Sari 081200000303\nAmbil: Jl Uji 1\nPenerima: Bu Tin 081200000304\nAntar ke: Jl Uji 9 ' + desa + '\nBarang: kue 2 dus\nOngkir dibayar penerima')).data;
    expect(send).toMatchObject({ service_code: 'ED_SEND', recipient_name: 'Bu Tin', recipient_whatsapp: '+6281200000304', delivery_fee_payer: 'RECIPIENT', item_description: 'kue 2 dus', destination: { region_name: region } });
  });

  it('tempat yang sudah ada di Daftar Outlet melengkapi alamat dan jenis layanannya', async () => {
    const { data } = await parse(local, 'Nama: Tono\nWA: 081200000305\nTempat beli: depot uji ' + mark + '\nAlamat antar: Jl Uji 5 ' + desa);
    expect(data).toMatchObject({ service_code: 'ED_FOOD', pickup: { address: 'Jl. Outlet Uji 7', region_name: otherRegion } });
    expect(data.pickup.outlet_id).not.toBeNull();
  });

  it('admin bisa memilih layanan lalu membaca ulang chat yang sama', async () => {
    const text = 'Nama: Tono\nWA: 081200000306\nAmbil di Jl Uji 5\nantar ke Jl Uji 8 ' + desa;
    expect((await parse(local, text, { service_code: 'ED_SEND' })).data).toMatchObject({ service_code: 'ED_SEND', pickup: { address: 'Jl Uji 5' }, destination: { address: 'Jl Uji 8 ' + desa } });
    expect((await parse(local, text, { service_code: 'ED_BIKE' })).data.service_code).toBe('ED_BIKE');
    expect((await post(local, '/admin/orders/parse', { text, service_code: 'ED_ROKET' })).statusCode).toBe(400);
  });

  it('region diambil dari order sebelumnya dengan alamat yang sama, dan ditandai untuk dicek', async () => {
    const whatsapp = uniquePhone();
    const created = await post(local, '/admin/orders', { service_code: 'ED_FOOD', customer_name: 'Bu Lama', customer_whatsapp: whatsapp, pickup: { address: 'Warung Lama Uji' }, destination: { address: 'Perum Kenanga ' + mark + ' B7', region_name: region }, payment_method: 'CASH_COD' }, idem());
    expect(created.statusCode).toBe(201);
    const same = (await parse(local, 'pesen bakso 2 di warung lama uji antar ke perum kenanga ' + mark + ' b7, ' + whatsapp.replace('+62', '0'))).data;
    expect(same.destination).toMatchObject({ region_name: region });
    expect(same.checks).toContainEqual({ field: 'destination_region', label: 'Region Tujuan', reason: 'Diambil dari order sebelumnya dengan alamat yang sama.' });
    const neighbour = (await parse(local, 'pesen bakso 2 di warung lama uji antar ke perum kenanga ' + mark + ' c1, 081200000307')).data;
    expect(neighbour.destination).toMatchObject({ region_name: null, region_candidates: [{ name: region, source: 'ORDER_LAMA', orders: 1 }] });
  });

  it('AI tidak dipanggil bila pembaca lokal sudah lengkap', async () => {
    const { data } = await parse(assisted, 'pesen nasi goreng 2 di warung barokah, antar ke jl uji 12 ' + desa + ', a.n Rina 081200000308');
    expect(seen).toHaveLength(0);
    expect(data.read_by).toBe('LOCAL');
  });

  it('AI melengkapi yang kosong saja, tanpa menerima nomor pelanggan maupun seluruh daftar region', async () => {
    answer = async () => ({ destination_address: 'gapura biru pinggir kali', customer_name: 'Orang Karangan', destination_region: otherRegion, confidence: 0.9 });
    const { data, requestId } = await parse(assisted, 'pesen nasi goreng 2 di warung barokah\ngapura biru pinggir kali yaa\n0812 0000 0309');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.text).not.toMatch(/0309/);
    expect(seen[0]!.context.regions.length).toBeLessThanOrEqual(40);
    expect(data).toMatchObject({ read_by: 'LOCAL_AI', customer_name: null, customer_whatsapp: '+6281200000309', pickup: { outlet_name: 'warung barokah' }, destination: { address: 'gapura biru pinggir kali', region_name: null, region_candidates: [{ name: otherRegion, source: 'AI', orders: 0 }] } });
    expect(data.checks).toContainEqual({ field: 'destination', label: 'Alamat Tujuan', reason: 'Dibaca oleh AI. Cocokkan dengan chat.' });
    const row = await log(requestId);
    expect(row).toMatchObject({ model: 'model-uji', status: 'OK', errorCode: null });
    expect(row.matches).toMatchObject({ read_by: 'LOCAL_AI', evaluation: { execution: 'provider', provider_called: true, status: 'success' } });
    expect(JSON.stringify(row)).not.toMatch(/gapura|barokah|0309/);
  });

  it('kegagalan AI tidak menghalangi admin dan tercatat apa adanya', async () => {
    answer = async () => { throw new OrderParserError('TIMEOUT', 'RAHASIA penyedia'); };
    const { data, requestId } = await parse(assisted, 'pesen nasi goreng 2 di warung barokah');
    expect(data).toMatchObject({ read_by: 'LOCAL_AI_FAILED', service_code: 'ED_FOOD', pickup: { outlet_name: 'warung barokah' }, item_description: 'nasi goreng 2' });
    const row = await log(requestId);
    expect(row).toMatchObject({ model: 'model-uji', status: 'ERROR', errorCode: 'TIMEOUT' });
    expect(row.matches).toMatchObject({ evaluation: { provider_called: true, status: 'timeout' } });
    expect(JSON.stringify(row) + JSON.stringify(data)).not.toContain('RAHASIA');
  });

  it('Order Baru driver: AI melengkapi dengan layanan yang sudah dipilih driver', async () => {
    const [area] = await resources.db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(asc(areas.code)).limit(1);
    const driver = await createDriver(resources.db, area!.id);
    answer = async () => ({ destination_address: 'gapura biru pinggir kali' });
    const response = await assisted.inject({ method: 'POST', url: '/api/v1/driver/orders/parse', headers: { ...authHeader(driver.token), 'content-type': 'application/json' }, payload: JSON.stringify({ text: 'ambil di jl uji 5\ngapura biru pinggir kali yaa\n0812 0000 0310', service_code: 'ED_SEND' }) });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({ service_code: 'ED_SEND', read_by: 'LOCAL_AI', destination: { address: 'gapura biru pinggir kali' } });
    expect(seen[0]!.context).toMatchObject({ service: 'ED_SEND' });
  });

  it('tidak membuat order apa pun', async () => {
    const before = (await resources.db.select({ id: orders.id }).from(orders)).length;
    await parse(local, 'pesen nasi goreng 2 di warung barokah antar ke jl uji 12 ' + desa);
    expect((await resources.db.select({ id: orders.id }).from(orders)).length).toBe(before);
  });
});
