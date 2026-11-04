import { sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { Database } from '../db/client.js';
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

/** Counts shown next to tabs and list titles (Cak Ed, 4 Nov 2026): `total` for one list, `counts` per tab value. Both ignore the cursor. */
export type PageStats = { total?: number; counts?: Record<string, number> };

export function withStats<R extends { page: object }>(result: R, stats: PageStats): R & { page: R['page'] & PageStats } {
  return { ...result, page: { ...result.page, ...stats } };
}

export async function countRows(db: Database, from: PgTable, where?: SQL): Promise<number> {
  const [row] = await db.select({ total: sql<number>`count(*)::int` }).from(from).where(where);
  return row?.total ?? 0;
}

/** One count per distinct value of `column` (every other filter stays applied, only the tab filter is left out). */
export async function countByColumn(db: Database, from: PgTable, column: PgColumn, where?: SQL): Promise<Record<string, number>> {
  const rows = await db.select({ key: sql<string>`${column}::text`, total: sql<number>`count(*)::int` }).from(from).where(where).groupBy(column);
  return Object.fromEntries(rows.map((row) => [row.key, row.total]));
}
