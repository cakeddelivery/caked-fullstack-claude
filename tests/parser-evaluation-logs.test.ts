import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { aiParserLogs } from '../src/db/schema.js';
import { createRuleParser } from '../src/adapters/rule-order-parser.js';
import { createKelontongOrderParser } from '../src/adapters/kelontong-order-parser.js';
import { OrderParserError, disabledParser, type OrderParser } from '../src/adapters/order-parser.js';
import { authHeader, createActor, prepareDatabase, testConfig, requireTestDatabase } from './helpers.js';

const url = requireTestDatabase();
describe.skipIf(!url)('Owner parser evaluation logs', () => {
  const { db, client } = createDatabase(url!, 1);
  let owner: Awaited<ReturnType<typeof createActor>>;
  let driver: Awaited<ReturnType<typeof createActor>>;
  let merchant: Awaited<ReturnType<typeof createActor>>;
  beforeAll(async () => { await prepareDatabase(db); owner = await createActor(db, 'OWNER', 'Evaluation owner'); driver = await createActor(db, 'DRIVER', 'Evaluation driver'); merchant = await createActor(db, 'MERCHANT', 'Evaluation merchant'); });
  afterAll(async () => { await client.end(); });
  async function call(parser: OrderParser) {
    const app = await buildApp(testConfig(url!, process.env.TMPDIR!), { orderParser: parser });
    const response = await app.inject({ method: 'POST', url: '/api/v1/admin/orders/parse', headers: authHeader(owner.token), payload: { text: 'Nama: PRIVATE NAME\nWA: 0800000000\nAlamat: PRIVATE ADDRESS' } });
    const requestId = response.json().meta?.request_id ?? response.json().error?.request_id;
    const [row] = await db.select().from(aiParserLogs).where(eq(aiParserLogs.requestId, requestId));
    await app.close(); return { row: row!, response };
  }
  it('stores exact combo, disclosed response model and real usage without inferring underlying model', async () => {
    const parser = createKelontongOrderParser('NEVER_SAVE_KEY', async () => new Response(JSON.stringify({ model: 'combo:ai-parser-form', usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 }, choices: [{ message: { content: '{"confidence":0.8}' } }] })));
    const { row, response } = await call(parser);
    expect(response.statusCode).toBe(200);
    expect(row.matches).toMatchObject({ evaluation: { feature: 'order_parser', requested_model: 'combo:ai-parser-form', response_model: 'combo:ai-parser-form', underlying_model: null, disclosure: 'not_disclosed', provider_called: true, status: 'success', usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 } } });
    expect(JSON.stringify(row)).not.toMatch(/PRIVATE|0800000000|NEVER_SAVE_KEY/);
  });
  it('logs failures and timeout without raw errors or pretending usage exists', async () => {
    for (const code of ['PROVIDER_ERROR', 'TIMEOUT'] as const) {
      const { row } = await call({ enabled: true, model: 'combo:ai-parser-form', async parse() { throw new OrderParserError(code, 'PRIVATE raw provider error'); } });
      expect(row.matches).toMatchObject({ evaluation: { status: code === 'TIMEOUT' ? 'timeout' : 'error', usage: null } });
      expect(JSON.stringify(row)).not.toContain('PRIVATE');
    }
  });
  it('logs local execution without calling a provider', async () => {
    const { row } = await call(createRuleParser());
    expect(row.matches).toMatchObject({ evaluation: { provider_called: false, execution: 'local', status: 'success', usage: null } });
  });
  it('stores only explicitly disclosed underlying model even on invalid output', async () => {
    const parser = createKelontongOrderParser('NEVER_SAVE_KEY', async () => new Response(JSON.stringify({ model: 'combo:ai-parser-form', underlying_model: 'explicit-provider-model', choices: [{ message: { content: 'invalid json PRIVATE' } }] })));
    const { row } = await call(parser);
    expect(row.matches).toMatchObject({ evaluation: { underlying_model: 'explicit-provider-model', disclosure: 'disclosed', status: 'error' } });
    expect(JSON.stringify(row)).not.toContain('PRIVATE');
  });
  it('logs disabled without a provider call', async () => {
    const { row } = await call(disabledParser);
    expect(row.matches).toMatchObject({ evaluation: { provider_called: false, execution: 'disabled', status: 'error' } });
  });
  it('Owner reads bounded filtered records; driver and merchant are denied', async () => {
    const app = await buildApp(testConfig(url!, process.env.TMPDIR!), {});
    for (const actor of [driver, merchant]) expect((await app.inject({ method: 'GET', url: '/api/v1/admin/settings/order-parser/logs', headers: authHeader(actor.token) })).statusCode).toBe(403);
    const response = await app.inject({ method: 'GET', url: '/api/v1/admin/settings/order-parser/logs?status=timeout&limit=2', headers: authHeader(owner.token) });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.length).toBeLessThanOrEqual(2);
    expect(response.json().data.every((row: { evaluation: { status: string } }) => row.evaluation.status === 'timeout')).toBe(true);
    await app.close();
  });
});
