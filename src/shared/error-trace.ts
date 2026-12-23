export type ErrorTrace = { error_name: string; error_code?: string; error_at?: string };

const CODE = /^[A-Z0-9_]{2,40}$/;
/** A place in this app: folder, file and line, never a library. */
const PLACE = /((?:src|dist|tests)\/[\w./-]+:\d+)/;

/**
 * What the server log may say about an unexpected error: its class, its code (SQLSTATE or Node's own) and where in this app it was
 * raised. Never the message or the query: both can carry a customer's data. The database layer wraps the real error in `cause`.
 */
export function errorTrace(error: unknown): ErrorTrace {
  let deepest = error;
  for (let step = 0; step < 5 && deepest instanceof Error && deepest.cause instanceof Error; step++) deepest = deepest.cause;
  if (!(deepest instanceof Error)) return { error_name: typeof deepest };
  const code = (deepest as { code?: unknown }).code;
  const place = [error, deepest].map((item) => placeOf(item as Error)).find(Boolean);
  return { error_name: deepest.constructor.name, ...(typeof code === 'string' && CODE.test(code) ? { error_code: code } : {}), ...(place ? { error_at: place } : {}) };
}

function placeOf(error: Error): string | undefined {
  // The first lines of a stack repeat the message; only the "at ..." lines are places.
  const lines = (error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line) && !line.includes('node_modules'));
  return lines.map((line) => PLACE.exec(line)?.[1]).find(Boolean);
}
