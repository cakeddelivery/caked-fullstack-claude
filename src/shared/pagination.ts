import { z } from 'zod';
import { AppError } from './errors.js';

export const pageQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.string().max(400).optional() });

export type Cursor = { t: string; id: string };

/** Opaque keyset cursor: (timestamp, id) gives a stable order even when rows arrive concurrently. */
export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

export function decodeCursor(value: string | undefined): Cursor | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<Cursor>;
    if (typeof parsed.t === 'string' && typeof parsed.id === 'string' && !Number.isNaN(new Date(parsed.t).getTime()) && /^[0-9a-f-]{36}$/.test(parsed.id)) return { t: parsed.t, id: parsed.id };
  } catch { /* falls through to the error below */ }
  throw new AppError(400, 'INVALID_CURSOR', 'Cursor halaman tidak valid.');
}

export function pageOf<T>(rows: T[], limit: number, cursorOf: (row: T) => Cursor) {
  const hasMore = rows.length > limit;
  const data = rows.slice(0, limit);
  const last = data.at(-1);
  return { data, page: { limit, has_more: hasMore, next_cursor: hasMore && last ? encodeCursor(cursorOf(last)) : null } };
}
