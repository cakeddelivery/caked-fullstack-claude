import { describe, expect, it } from 'vitest';
import type { OrderParserError} from '../src/adapters/order-parser.js';
import { createGeminiParser, type ParserContext } from '../src/adapters/order-parser.js';
import { createGeminiItemAssessor } from '../src/adapters/item-photo-assessor.js';

const context: ParserContext = { services: [{ code: 'ED_SEND', name: 'Ed Send' }], regions: ['Lamongan Kota'], outlets: [], products: [] };
const reply = (text: string) => (async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 })) as typeof fetch;

describe('Gemini order parser', () => {
  it('sends the key in a header, forces JSON, and returns the validated fields', async () => {
    const seen: { url: string; headers: Record<string, string>; body: string }[] = [];
    const fetcher = (async (input: URL | RequestInfo, init?: RequestInit) => {
      seen.push({ url: String(input), headers: init?.headers as Record<string, string>, body: String(init?.body) });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ service_code: 'ED_SEND', customer_name: 'Bu Sari', destination_region: 'Lamongan Kota', confidence: 0.9 }) }] } }] }), { status: 200 });
    }) as typeof fetch;
    const parsed = await createGeminiParser({ apiKey: 'test-key-1234567890', model: 'gemini-1.5-flash', fetcher }).parse('kirim ke bu sari', context);
    expect(parsed).toMatchObject({ service_code: 'ED_SEND', customer_name: 'Bu Sari', destination_region: 'Lamongan Kota' });
    expect(seen[0]!.url).toContain('/models/gemini-1.5-flash:generateContent');
    expect(seen[0]!.headers['x-goog-api-key']).toBe('test-key-1234567890');
    expect(seen[0]!.url).not.toContain('key=');
    expect(JSON.parse(seen[0]!.body).generationConfig.responseMimeType).toBe('application/json');
  });

  it('refuses output that is not the expected JSON shape', async () => {
    await expect(createGeminiParser({ apiKey: 'test-key-1234567890', model: 'gemini-1.5-flash', fetcher: reply('bukan json') }).parse('x', context))
      .rejects.toMatchObject({ code: 'BAD_OUTPUT' } as Partial<OrderParserError>);
  });

  it('reports a provider refusal without exposing the key', async () => {
    const refused = (async () => new Response('denied', { status: 403 })) as typeof fetch;
    const error = await createGeminiParser({ apiKey: 'test-key-1234567890', model: 'gemini-1.5-flash', fetcher: refused }).parse('x', context).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(String((error as Error).message)).not.toContain('test-key');
  });
});

describe('Gemini item photo assessor', () => {
  const photo = 'data:image/jpeg;base64,' + Buffer.from('fake-jpeg-bytes-for-test-only-0123456789').toString('base64');
  it('returns a validated size suggestion and sends the photo inline, never as a URL', async () => {
    const seen: string[] = [];
    const fetcher = (async (_input: URL | RequestInfo, init?: RequestInit) => {
      seen.push(String(init?.body));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ size_class: 'SEDANG', confidence: 0.8, reason: 'Muat di jok belakang.' }) }] } }] }), { status: 200 });
    }) as typeof fetch;
    const result = await createGeminiItemAssessor({ apiKey: 'test-key-1234567890', model: 'gemini-1.5-flash', fetcher }).assess(photo);
    expect(result).toEqual({ size_class: 'SEDANG', confidence: 0.8, reason: 'Muat di jok belakang.' });
    expect(seen[0]).toContain('"inline_data"');
    expect(seen[0]).toContain('"mime_type":"image/jpeg"');
  });
  it('refuses a photo that is not a jpeg or png data URL', async () => {
    await expect(createGeminiItemAssessor({ apiKey: 'test-key-1234567890', model: 'gemini-1.5-flash', fetcher: (async () => new Response('{}')) as typeof fetch }).assess('https://example.test/x.jpg'))
      .rejects.toMatchObject({ code: 'BAD_OUTPUT' });
  });
});
