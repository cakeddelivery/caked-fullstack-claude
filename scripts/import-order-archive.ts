/**
 * Impor Order Historis (arsip) dari file CSV besar, dijalankan Owner di server (Cak Ed, 20 Des 2026).
 * Kolom sama persis dengan template "Order Historis (arsip)" di Admin > Impor Data; aturannya juga sama (order tidak mengubah saldo driver,
 * buku kas, atau Klaim TF; order selesai ikut progres Gratis Ongkir lewat nomor WhatsApp; Kode_Order yang sudah ada dilewati).
 * Bedanya hanya ukuran: unggahan web maksimal 5.000 baris, skrip ini sampai 200.000 baris dan menulis per bagian.
 *
 * Bawaan = PRATINJAU (tidak menulis apa pun). Satu baris gagal = tidak ada yang ditulis; daftar baris gagal dicetak.
 *   node dist/scripts/import-order-archive.js --file order.csv --owner <email atau Nama Stay Owner>
 *   node dist/scripts/import-order-archive.js --file order.csv --owner <...> --execute
 * Di production (file dibaca dari input standar karena container tidak melihat folder rumah):
 *   cat order.csv | docker compose --env-file .env.production -f docker-compose.prod.yml exec -T app node dist/scripts/import-order-archive.js --file - --owner <...>
 * Pilihan: --chunk <baris per transaksi, bawaan 1000>, --show <jumlah baris gagal yang dicetak, bawaan 50>.
 */
import { readFileSync } from 'node:fs';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { FileStorage } from '../src/adapters/storage.js';
import { loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/client.js';
import { drivers, users } from '../src/db/schema.js';
import { importOrderArchive } from '../src/modules/import/service.js';

const argument = (name: string): string | undefined => {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && (value === '-' || !value.startsWith('--')) ? value : undefined;
};
const file = argument('file');
const ownerRef = argument('owner');
const execute = process.argv.includes('--execute');
const chunkSize = Number(argument('chunk') ?? 1000);
const show = Number(argument('show') ?? 50);
if (!file || !ownerRef) throw new Error('Wajib: --file <order.csv atau - untuk input standar> dan --owner <email atau Nama Stay Owner>.');

// Order arsip tidak punya foto/bukti; penyimpanan file tidak pernah dipakai di jalur ini.
const noFiles: FileStorage = { put: () => Promise.reject(new Error('Impor order arsip tidak menyimpan file.')), read: () => Promise.reject(new Error('Impor order arsip tidak membaca file.')) };
const config = loadConfig();
const { db, client } = createDatabase(config.databaseUrl);
try {
  const csv = readFileSync(file === '-' ? 0 : file, 'utf8');
  const ref = ownerRef.trim().toLowerCase();
  const [owner] = await db.select({ id: users.id, name: users.displayName }).from(users).leftJoin(drivers, eq(drivers.userId, users.id))
    .where(and(isNull(users.deletedAt), or(sql`lower(${users.email}) = ${ref}`, sql`lower(${drivers.username}) = ${ref}`))).limit(1);
  if (!owner) throw new Error('Akun "' + ownerRef + '" tidak ditemukan. Pakai email login Owner.');

  const started = Date.now();
  const result = await importOrderArchive(db, noFiles, {
    csv, actorUserId: owner.id, execute, chunkSize, requestId: 'import-order-archive',
    onChunk: (done, total) => console.info('  tersimpan sampai baris ke-' + done + ' dari ' + total),
  });
  const { summary, total_rows: total } = result.report;
  console.info('Pelaku: ' + owner.name);
  console.info('Baris dibaca: ' + total + ' | baru: ' + summary.new + ' | sudah ada (dilewati): ' + summary.skip + ' | gagal: ' + summary.error);
  if (result.report.ignored_columns.length) console.info('Kolom diabaikan: ' + result.report.ignored_columns.join(', '));
  if (summary.error > 0) {
    console.info('GAGAL: tidak ada data yang disimpan. Perbaiki baris berikut lalu jalankan ulang (nomor baris = baris di file CSV):');
    for (const row of result.report.rows.filter((item) => item.status === 'ERROR').slice(0, show)) console.info('  baris ' + row.line + ' (' + row.label + '): ' + row.message);
    if (summary.error > show) console.info('  ... dan ' + (summary.error - show) + ' baris lain.');
    process.exitCode = 1;
  } else if (!execute) {
    console.info('PRATINJAU LULUS: belum ada yang disimpan. Tambahkan --execute untuk menyimpan ' + summary.new + ' order.');
  } else {
    console.info('SELESAI: ' + result.written + ' order disimpan dalam ' + result.chunks + ' bagian (' + Math.round((Date.now() - started) / 1000) + ' detik).');
  }
} finally {
  await client.end();
}
