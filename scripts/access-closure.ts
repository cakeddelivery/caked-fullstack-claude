/**
 * Mode Tutup Akses: menutup seluruh aplikasi untuk semua peran kecuali Owner sampai waktu pembukaan (Cak Ed, 15 Des 2026).
 * Terbuka sendiri pada waktu pembukaan; perubahan terbaca aplikasi dalam beberapa detik, tanpa restart.
 *
 * Di server (pakai exec, bukan run):
 *   docker compose --env-file .env.production -f docker-compose.prod.yml exec app node dist/scripts/access-closure.js --status
 *   docker compose --env-file .env.production -f docker-compose.prod.yml exec app node dist/scripts/access-closure.js --close --opens-at 2027-01-01T00:00:00+07:00
 *   docker compose --env-file .env.production -f docker-compose.prod.yml exec app node dist/scripts/access-closure.js --open
 * Pesan di halaman tertutup bisa diubah dengan --message "teks".
 */
import { eq } from 'drizzle-orm';
import { loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, auditLogs } from '../src/db/schema.js';
import { ACCESS_CLOSURE_KEY, DEFAULT_CLOSURE_MESSAGE, closureActive, parseClosure } from '../src/modules/settings/access-closure.js';

const argument = (name: string): string | undefined => {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith('--') ? value : undefined;
};
const flag = (name: string) => process.argv.includes(`--${name}`);
if ([flag('status'), flag('close'), flag('open')].filter(Boolean).length !== 1) throw new Error('Pilih tepat satu: --status, --close --opens-at <waktu>, atau --open.');

const config = loadConfig();
const { db, client } = createDatabase(config.databaseUrl);
try {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, ACCESS_CLOSURE_KEY));
  const before = parseClosure(row?.value);
  if (flag('close')) {
    const opensAt = argument('opens-at');
    if (!opensAt || Number.isNaN(Date.parse(opensAt)) || !/[zZ]|[+-]\d{2}:\d{2}$/.test(opensAt)) throw new Error('--opens-at wajib dan memakai zona waktu, mis. 2027-01-01T00:00:00+07:00.');
    if (Date.parse(opensAt) <= Date.now()) throw new Error('--opens-at sudah lewat; aplikasi tidak akan tertutup.');
    const value = { enabled: true, opens_at: new Date(opensAt).toISOString(), message: argument('message') ?? DEFAULT_CLOSURE_MESSAGE };
    await db.insert(appSettings).values({ key: ACCESS_CLOSURE_KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
    await db.insert(auditLogs).values({ actorType: 'SYSTEM', source: 'system', action: 'access.closure.closed', entityType: 'app_setting', entityId: '00000000-0000-0000-0000-000000000000', correlationId: 'access-closure', beforeData: before, afterData: value });
    console.info('DITUTUP sampai ' + value.opens_at + ' (semua peran selain Owner).');
  } else if (flag('open')) {
    const value = { enabled: false, opens_at: before?.opens_at ?? null, message: before?.message ?? DEFAULT_CLOSURE_MESSAGE };
    await db.insert(appSettings).values({ key: ACCESS_CLOSURE_KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
    await db.insert(auditLogs).values({ actorType: 'SYSTEM', source: 'system', action: 'access.closure.opened', entityType: 'app_setting', entityId: '00000000-0000-0000-0000-000000000000', correlationId: 'access-closure', beforeData: before, afterData: value });
    console.info('DIBUKA. Semua peran dapat masuk.');
  } else {
    console.info(closureActive(before, new Date()) ? 'STATUS: TERTUTUP sampai ' + (before?.opens_at ?? 'dibuka manual') : 'STATUS: TERBUKA' + (before?.enabled ? ' (waktu pembukaan ' + before.opens_at + ' sudah lewat)' : ''));
  }
} finally {
  await client.end();
}
