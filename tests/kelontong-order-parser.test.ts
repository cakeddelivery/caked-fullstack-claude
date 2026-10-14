import { describe, expect, it, vi } from 'vitest';
import { createKelontongOrderParser } from '../src/adapters/kelontong-order-parser.js';
const context = { services: [], regions: [], outlets: [], products: [] };
describe('Kelontong owner transport', () => {
  it('calls only the pinned endpoint and exact combo, rejects redirects and validates JSON', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ model: 'combo:ai-parser-form', choices: [{ message: { content: '```json\n{"pickup_outlet_name":"TOKO UJI"}\n```' } }] })));
    const parser = createKelontongOrderParser('synthetic-test-key', fetcher);
    expect(await parser.parse('synthetic', context)).toMatchObject({ pickup_outlet_name: 'TOKO UJI' });
    const [url, options] = fetcher.mock.calls[0]!;
    expect(url).toBe('https://api.kelontongai.id/v1/chat/completions');
    expect(options.redirect).toBe('error');
    expect(JSON.parse(options.body).model).toBe('combo:ai-parser-form');
    expect(JSON.parse(options.body).response_format).toEqual({ type: 'json_object' });
    const instruction = JSON.parse(options.body).messages[0].content;
    expect(instruction).toContain('items must be [] for products without a supplied product_id');
    expect(instruction).toContain('confidence must be a number, never null');
    expect(instruction).toContain('physical destination landmarks in notes');
    expect(instruction).toContain('Missing catalogue matches are NOT a reason to refuse');
    expect(JSON.parse(options.body).messages[1].content).toContain('Ekstrak draft JSON saja');
    expect(JSON.parse(options.body).messages[1].content).toContain('Jangan menilai kelengkapan atau meminta konfirmasi');
  });
  it('never falls back on provider failure or leaks its response', async () => {
    const parser = createKelontongOrderParser('synthetic-test-key', vi.fn().mockResolvedValue(new Response('private-provider-detail', { status: 401 })));
    await expect(parser.parse('synthetic', context)).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: 'KelontongAI menolak permintaan (HTTP 401).' });
  });
  it('rejects invalid structured output', async () => {
    const parser = createKelontongOrderParser('synthetic-test-key', vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '{"customer_name":123}' } }] }))));
    await expect(parser.parse('synthetic', context)).rejects.toMatchObject({ code: 'BAD_OUTPUT' });
  });
});
