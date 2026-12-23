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
  it('requests service-first suggestions and corrects a provider Food default from explicit transport intent', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ service_code: 'ED_FOOD', pickup_outlet_name: 'Wrong outlet', item_description: 'Wrong food', confidence: 0.8 }) } }] })));
    const services = ['ED_FOOD', 'ED_SEND', 'ED_BIKE', 'ED_SHOP', 'ED_CAR'].map(code => ({ code, name: code.replace('ED_', 'Ed ') }));
    const result = await createKelontongOrderParser('synthetic-test-key', fetcher).parse('ED BIKE jemput di Jalan Uji 1 antar ke Jalan Uji 2', { ...context, services });
    expect(result.service_code).toBe('ED_BIKE');
    expect(result.pickup_outlet_name).toBeUndefined();
    expect(result.item_description).toBeUndefined();
    const instruction = JSON.parse(fetcher.mock.calls[0]![1].body).messages[0].content;
    expect(instruction).toContain('service_code');
    expect(instruction).toContain('ED_SEND');
    expect(instruction).toContain('never default to ED_FOOD');
  });
  it('rejects unavailable service choices instead of selecting the first allowed service', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '{"service_code":"UNAVAILABLE","confidence":0.5}' } }] })));
    const result = await createKelontongOrderParser('synthetic-test-key', fetcher).parse('Pesanan belum jelas', { ...context, services: [{ code: 'ED_SEND', name: 'Ed Send' }] });
    expect(result.service_code).toBeNull();
  });
  it('does not resolve conflicting explicit service declarations with a provider guess', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '{"service_code":"ED_FOOD","confidence":0.9}' } }] })));
    const result = await createKelontongOrderParser('synthetic-test-key', fetcher).parse('ED FOOD atau ED SEND', { ...context, services: [{ code: 'ED_FOOD', name: 'Ed Food' }, { code: 'ED_SEND', name: 'Ed Send' }] });
    expect(result.service_code).toBeNull();
  });
  it('keeps the service that is already certain and its fields, and knows the masked phone rule', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '{"service_code":"ED_FOOD","recipient_name":"Bu Tin","pickup_address":"Jl Uji 1"}' } }] })));
    const result = await createKelontongOrderParser('synthetic-test-key', fetcher).parse('titip ke bu tin', { ...context, services: [{ code: 'ED_FOOD', name: 'Ed Food' }, { code: 'ED_SEND', name: 'Ed Send' }], service: 'ED_SEND' });
    expect(result).toMatchObject({ service_code: 'ED_SEND', recipient_name: 'Bu Tin', pickup_address: 'Jl Uji 1' });
    const instruction = JSON.parse(fetcher.mock.calls[0]![1].body).messages[0].content;
    for (const field of ['recipient_name', 'recipient_whatsapp', 'delivery_fee_payer', 'passenger_count', 'NOMOR_1']) expect(instruction).toContain(field);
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
