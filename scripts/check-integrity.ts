/**
 * Pemeriksa integritas data (persiapan rilis 1 Jan 2027): hanya membaca, tidak mengubah apa pun.
 * Memeriksa jurnal seimbang, Neraca Saldo dan Neraca seimbang, serta saldo driver dan merchant sama dengan mutasinya sendiri.
 * Keluar dengan kode 1 bila ada temuan, supaya bisa dipakai di gladi resik dan pada hari rilis.
 *
 * Di server (pakai exec, bukan run):
 *   docker compose --env-file .env.production -f docker-compose.prod.yml exec app node dist/scripts/check-integrity.js
 */
import { loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/client.js';
import { findIntegrityIssues } from '../src/modules/maintenance/integrity.js';

const config = loadConfig();
const { db, client } = createDatabase(config.databaseUrl);
try {
  const issues = await findIntegrityIssues(db);
  if (!issues.length) console.log('OK: jurnal seimbang, Neraca seimbang, semua saldo cocok dengan mutasinya.');
  else {
    console.log('TEMUAN: ' + issues.length);
    for (const issue of issues) console.log('- [' + issue.kind + '] ' + issue.label + ': ' + issue.detail);
    process.exitCode = 1;
  }
} finally { await client.end(); }
