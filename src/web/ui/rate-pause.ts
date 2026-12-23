/** Long runs that read many files wait when the server says "too many requests" (429) and go on, instead of counting the rest as failed. */
const DEFAULT_WAIT_MS = 20_000;
const MAX_WAITS = 5;

export async function retryWhenLimited<T>(task: () => Promise<T>, wait: (ms: number) => Promise<void>): Promise<T> {
  for (let waits = 0; ; waits += 1) {
    try { return await task(); }
    catch (error) {
      const refused = error as { status?: number; retryAfterSeconds?: number };
      if (refused.status !== 429 || waits >= MAX_WAITS) throw error;
      await wait(refused.retryAfterSeconds ? (refused.retryAfterSeconds + 1) * 1000 : DEFAULT_WAIT_MS);
    }
  }
}
