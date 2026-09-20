// Local backup: PostgreSQL dump from the Docker dev container plus a copy of the media folder.
// Usage: npm run backup:local            (keeps the 14 newest backups)
//        BACKUP_DIR=E:\cak-ed-backups npm run backup:local   (write to another drive)
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const container = process.env.DB_CONTAINER ?? 'cak-ed-auth-local';
const dbUser = process.env.DB_USER ?? 'cak_ed';
const dbName = process.env.DB_NAME ?? 'cak_ed_auth';
const keep = Number(process.env.BACKUP_KEEP ?? 14);
const root = resolve(process.env.BACKUP_DIR ?? 'backups');
const storageDir = resolve(process.env.STORAGE_DIR ?? 'storage');

const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' }).replace(/[: ]/g, (c) => (c === ' ' ? '_' : '-')).slice(0, 16);
const target = join(root, stamp);
await mkdir(target, { recursive: true });

// 1. Database (custom format: compressed, restorable with pg_restore, selective if needed).
const dumpPath = join(target, 'db.dump');
await new Promise((done, fail) => {
  const child = spawn('docker', ['exec', container, 'pg_dump', '-U', dbUser, '-Fc', dbName], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.stdout.pipe(createWriteStream(dumpPath));
  child.on('error', fail);
  child.on('close', (code) => (code === 0 ? done() : fail(new Error('pg_dump failed: ' + stderr.trim()))));
});
const dumpSize = (await stat(dumpPath)).size;
if (dumpSize < 1024) throw new Error('Dump looks empty (' + dumpSize + ' bytes). Backup aborted.');
const hash = createHash('sha256');
await new Promise((done, fail) => createReadStream(dumpPath).on('data', (chunk) => hash.update(chunk)).on('end', done).on('error', fail));

// 2. Media (private uploads: attendance, proofs, documents).
let mediaFiles = 0;
if (existsSync(storageDir)) {
  await cp(storageDir, join(target, 'storage'), { recursive: true });
  const count = async (dir) => { let total = 0; for (const entry of await readdir(dir, { withFileTypes: true })) total += entry.isDirectory() ? await count(join(dir, entry.name)) : 1; return total; };
  mediaFiles = await count(join(target, 'storage'));
}

// 3. Row counts prove the dump has the data, and give the restore drill something to compare.
const counts = {};
for (const table of ['users', 'drivers', 'customers', 'orders', 'invoices', 'driver_balance_entries', 'file_assets', 'audit_logs']) {
  try {
    const out = execFileSync('docker', ['exec', container, 'psql', '-U', dbUser, '-d', dbName, '-tAc', 'select count(*) from ' + table], { encoding: 'utf8' });
    counts[table] = Number(out.trim());
  } catch { counts[table] = null; }
}
await writeFile(join(target, 'manifest.json'), JSON.stringify({ created_at: new Date().toISOString(), database: dbName, dump_bytes: dumpSize, dump_sha256: hash.digest('hex'), media_files: mediaFiles, row_counts: counts }, null, 2));

// 4. Retention.
const all = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
for (const old of all.slice(0, Math.max(0, all.length - keep))) await rm(join(root, old), { recursive: true, force: true });

console.info('Backup complete: ' + target);
console.info('  database: ' + (dumpSize / 1024).toFixed(0) + ' KB · media files: ' + mediaFiles + ' · orders: ' + counts.orders + ' · drivers: ' + counts.drivers);
