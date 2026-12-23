import { describe, expect, it } from 'vitest';
import { createGeminiParser, createGroqParser, createOrderAssistant, type ParserContext, type ParserTelemetry } from '../src/adapters/order-parser.js';
import { DEFAULT_GROQ_MODEL, loadConfig } from '../src/config/env.js';

const context: ParserContext = { services: [{ code: 'ED_SEND', name: 'Ed Send' }], regions: ['Balun, Turi, Lamongan'], outlets: [], products: [] };
const key = 'gsk-uji-1234567890';
const answer = (content: string, extra: object = {}) => (async () => new Response(JSON.stringify({ choices: [{ message: { content } }], ...extra }), { status: 200 })) as typeof fetch;

describe('Groq order parser', () => {
  it('sends the key in a header, forces a JSON object, and returns the validated fields', async () => {
    const seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    const fetcher = (async (input: URL | RequestInfo, init?: RequestInit) => {
      seen.push({ url: String(input), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return answer('{"customer_name":"Bu Sari","service_code":"ED_SEND"}')(input);
    }) as typeof fetch;
    const parsed = await createGroqParser({ apiKey: key, model: DEFAULT_GROQ_MODEL, fetcher }).parse('kirim ke bu sari', { ...context, service: 'ED_SEND' });
    expect(parsed).toMatchObject({ customer_name: 'Bu Sari', service_code: 'ED_SEND' });
    expect(seen[0]!.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(seen[0]!.headers.authorization).toBe('Bearer ' + key);
    expect(seen[0]!.body).toMatchObject({ model: DEFAULT_GROQ_MODEL, temperature: 0, response_format: { type: 'json_object' }, reasoning_effort: 'low' });
    const [system, user] = seen[0]!.body.messages as { role: string; content: string }[];
    for (const part of ['untrusted', 'JSON', 'NOMOR_1', 'delivery_fee_payer', 'Balun, Turi, Lamongan', 'The service is already known: ED_SEND.']) expect(system!.content).toContain(part);
    expect(user).toEqual({ role: 'user', content: 'kirim ke bu sari' });
  });

  it('asks a model without a reasoning setting in the plain way', async () => {
    let body = '';
    const fetcher = (async (input: URL | RequestInfo, init?: RequestInit) => { body = String(init?.body); return answer('{}')(input); }) as typeof fetch;
    await createGroqParser({ apiKey: key, model: 'model-lain', fetcher }).parse('x', context);
    expect(body).not.toContain('reasoning_effort');
  });

  it('keeps the rest when the model writes null for a list or the confidence', async () => {
    const parsed = await createGroqParser({ apiKey: key, model: 'model-uji', fetcher: answer('{"items":null,"confidence":null,"destination_address":"Jl Uji 1"}') }).parse('x', context);
    expect(parsed).toMatchObject({ destination_address: 'Jl Uji 1' });
    expect(parsed.items).toBeUndefined();
  });

  it('reports the disclosed model and token use, never the key', async () => {
    const seen: ParserTelemetry[] = [];
    await createGroqParser({ apiKey: key, model: 'model-uji', fetcher: answer('{}', { model: 'model-uji-001', usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12, queue_time: 0.1 } }) }).parse('x', context, (value) => { seen.push(value); });
    expect(seen.at(-1)).toMatchObject({ provider: 'groq', requested_model: 'model-uji', response_model: 'model-uji-001', usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 } });
    expect(JSON.stringify(seen)).not.toContain(key);
  });

  it('turns a refusal, an unreadable answer and a timeout into the shared error codes', async () => {
    const parse = (fetcher: typeof fetch) => createGroqParser({ apiKey: key, model: 'model-uji', fetcher }).parse('x', context);
    const refused = await parse((async () => new Response('limit ' + key, { status: 429 })) as typeof fetch).catch((caught: unknown) => caught);
    expect(refused).toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(String((refused as Error).message)).not.toContain(key);
    await expect(parse(answer('bukan json'))).rejects.toMatchObject({ code: 'BAD_OUTPUT' });
    await expect(parse((async () => { throw new DOMException('lambat', 'TimeoutError'); }) as typeof fetch)).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
});

describe('the assistant built into the server', () => {
  it('prefers Groq, falls back to Gemini, and is off without any key', () => {
    const models = { geminiModel: 'gemini-uji', groqModel: 'groq-uji' };
    expect(createOrderAssistant({ ...models, geminiApiKey: 'g'.repeat(20), groqApiKey: key })?.model).toBe('groq-uji');
    expect(createOrderAssistant({ ...models, geminiApiKey: 'g'.repeat(20) })?.model).toBe(createGeminiParser({ apiKey: 'g'.repeat(20), model: 'gemini-uji' }).model);
    expect(createOrderAssistant(models)).toBeNull();
  });

  it('reads the Groq key and model from the environment', () => {
    const base = { NODE_ENV: 'test', DATABASE_URL: 'postgresql://user:pass@localhost:5432/db', ALLOWED_ORIGIN: 'https://app.caked.id', TOKEN_SECRET: 'x'.repeat(32) };
    const config = loadConfig({ ...base, GROQ_API_KEY: key } as unknown as NodeJS.ProcessEnv);
    expect([config.groqApiKey, config.groqModel]).toEqual([key, DEFAULT_GROQ_MODEL]);
  });
});
