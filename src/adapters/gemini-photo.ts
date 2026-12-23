import type { z } from 'zod';

export class PhotoAssessorError extends Error {
  constructor(readonly code: 'DISABLED' | 'TIMEOUT' | 'PROVIDER_ERROR' | 'BAD_OUTPUT', message: string) { super(message); }
}

export type GeminiPhotoOptions = { apiKey: string; model: string; fetcher?: typeof fetch };

/** Shows Gemini one photo with an instruction and reads its JSON answer. The photo is sent for this one request and not kept. */
export async function askAboutPhoto<T>(options: GeminiPhotoOptions, photoDataUrl: string, instruction: string, question: string, answer: z.ZodType<T>): Promise<T> {
  const match = /^data:(image\/jpeg|image\/png);base64,([A-Za-z0-9+/=]+)$/.exec(photoDataUrl);
  if (!match) throw new PhotoAssessorError('BAD_OUTPUT', 'Format foto tidak dikenali.');
  let response: Response;
  try {
    response = await (options.fetcher ?? fetch)('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(options.model) + ':generateContent', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': options.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instruction }] },
        contents: [{ role: 'user', parts: [{ inline_data: { mime_type: match[1], data: match[2] } }, { text: question }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0 },
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new PhotoAssessorError(error instanceof DOMException && error.name === 'TimeoutError' ? 'TIMEOUT' : 'PROVIDER_ERROR', 'Layanan AI tidak dapat dihubungi.');
  }
  if (!response.ok) throw new PhotoAssessorError('PROVIDER_ERROR', 'Layanan AI menolak permintaan (' + response.status + ').');
  const body = (await response.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string }[] } }[] } | null;
  const raw = body?.candidates?.[0]?.content?.parts?.[0]?.text;
  let json: unknown = null;
  try { json = raw ? JSON.parse(raw) : null; } catch { json = null; }
  const parsed = answer.safeParse(json);
  if (!parsed.success) throw new PhotoAssessorError('BAD_OUTPUT', 'Hasil AI tidak dapat dibaca.');
  return parsed.data;
}
