import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { appSettings, roles, userRoles } from '../../db/schema.js';

/**
 * Mode Tutup Akses (Cak Ed, 15 Des 2026): dari reset data uji coba (29 Des) sampai rilis resmi (1 Jan 2027 00.00 WIB) seluruh
 * aplikasi ditutup bagi semua peran kecuali Owner. Terbuka sendiri pada `opens_at` tanpa penjadwal: yang dicek hanya jam sekarang.
 * Diatur dengan scripts/access-closure.ts. Kesehatan server (/health) dan berkas statis tidak ikut ditutup.
 */
export const ACCESS_CLOSURE_KEY = 'access_closure';
const stateSchema = z.object({ enabled: z.boolean(), opens_at: z.string().datetime({ offset: true }).nullable(), message: z.string().max(300) });
export type AccessClosure = z.infer<typeof stateSchema>;

export const DEFAULT_CLOSURE_MESSAGE = 'Aplikasi Cak Ed sedang disiapkan untuk rilis resmi. Sampai jumpa pada waktu pembukaan.';

export function parseClosure(value: unknown): AccessClosure | null {
  const parsed = stateSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** True while the closure is switched on and its opening time has not come. No opening time = closed until switched off. */
export function closureActive(state: AccessClosure | null, now: Date): boolean {
  if (!state?.enabled) return false;
  return state.opens_at === null || now.getTime() < Date.parse(state.opens_at);
}

const CACHE_MS = 5_000;

/** Reads the setting at most every few seconds; `active()` is synchronous so sign-in checks can use it. */
export function createAccessClosure(db: Database) {
  let state: AccessClosure | null = null;
  let loadedAt = 0;
  const refresh = async (now = Date.now()) => {
    if (now - loadedAt < CACHE_MS) return;
    loadedAt = now;
    const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, ACCESS_CLOSURE_KEY));
    state = parseClosure(row?.value);
  };
  return {
    refresh,
    active: (now = new Date()) => closureActive(state, now),
    current: () => state,
    /** Owner only may pass while closed. */
    async isOwner(userId: string | null): Promise<boolean> {
      if (!userId) return false;
      const rows = await db.select({ code: roles.code }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(and(eq(userRoles.userId, userId), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt)));
      return rows.some((row) => row.code === 'OWNER');
    },
  };
}
export type AccessClosureGate = ReturnType<typeof createAccessClosure>;

export function closedPage(state: AccessClosure | null): string {
  const message = (state?.message || DEFAULT_CLOSURE_MESSAGE).replace(/[<>&]/g, '');
  const opens = state?.opens_at ? new Date(state.opens_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'long', timeStyle: 'short' }) + ' WIB' : null;
  return '<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cak Ed Delivery</title>'
    + '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fafafa;color:#1f1f1f;font-family:system-ui,sans-serif;text-align:center;padding:24px}main{max-width:420px}h1{font-size:22px;margin:0 0 12px}p{margin:8px 0;line-height:1.5;color:#555}b{color:#51159b}</style></head><body><main>'
    + '<h1>Cak Ed Delivery</h1><p>' + message + '</p>' + (opens ? '<p>Dibuka <b>' + opens + '</b></p>' : '') + '</main></body></html>';
}
