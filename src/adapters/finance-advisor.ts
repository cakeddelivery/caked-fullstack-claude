export class FinanceAdvisorError extends Error {
  constructor(public code: 'TIMEOUT' | 'PROVIDER_ERROR' | 'BAD_OUTPUT', message: string) { super(message); }
}

export type FinanceAdvisor = { ask(question: string, snapshot: unknown): Promise<string> };

/**
 * Free-form Q&A over a financial snapshot, using the same Anthropic Messages API call as createClaudeParser
 * (src/adapters/order-parser.ts) — no forced tool-use here since the output is just an answer, not structured data.
 */
export function createFinanceAdvisor(options: { apiKey: string; model: string; fetcher?: typeof fetch }): FinanceAdvisor {
  const fetcher = options.fetcher ?? fetch;
  return {
    async ask(question, snapshot) {
      const system = [
        'Anda adalah penasihat keuangan internal untuk platform kurir Cak Ed. Jawab HANYA berdasarkan data JSON yang diberikan di bawah, jangan mengarang angka.',
        'Jawab singkat, jelas, dan dalam Bahasa Indonesia.',
        'Selalu akhiri jawaban dengan kalimat: "Ini bukan nasihat keuangan/pajak resmi, verifikasi angka penting sebelum dipakai untuk keputusan."',
        'Data laporan keuangan saat ini: ' + JSON.stringify(snapshot),
      ].join('\n');
      let response: Response;
      try {
        response = await fetcher('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': options.apiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model: options.model, max_tokens: 1024, system, messages: [{ role: 'user', content: question }] }),
          signal: AbortSignal.timeout(30_000),
        });
      } catch (error) {
        throw new FinanceAdvisorError(error instanceof DOMException && error.name === 'TimeoutError' ? 'TIMEOUT' : 'PROVIDER_ERROR', 'Advisor AI tidak dapat dihubungi.');
      }
      if (!response.ok) throw new FinanceAdvisorError('PROVIDER_ERROR', 'Advisor AI menolak permintaan (' + response.status + ').');
      const body = (await response.json().catch(() => null)) as { content?: { type: string; text?: string }[] } | null;
      const text = body?.content?.find((part) => part.type === 'text')?.text;
      if (!text) throw new FinanceAdvisorError('BAD_OUTPUT', 'Jawaban AI tidak dapat dibaca.');
      return text;
    },
  };
}
