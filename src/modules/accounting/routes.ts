import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { COA, EXPENSE_CATEGORIES } from './coa.js';
import { generalLedger, isAccountCode, journalEntries, trialBalance } from './journal.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rangeQuery = z.object({ date_from: isoDate.optional(), date_to: isoDate.optional() }).strict();

/** Default period: the current calendar month up to today. */
function rangeOf(query: z.infer<typeof rangeQuery>) {
  const today = businessDate();
  const until = query.date_to ?? today;
  const since = query.date_from ?? until.slice(0, 7) + '-01';
  if (since > until) throw new AppError(400, 'VALIDATION_ERROR', 'Tanggal awal harus sebelum tanggal akhir.');
  return { since, until };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

/** Daftar Akun, Jurnal Umum, Neraca Saldo, Buku Besar (audit A3, PR 4). Read-only; the journal is generated from the app's records. */
export function registerAccountingRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const allowed = async (request: FastifyRequest) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
  };

  app.get('/api/v1/admin/accounting/accounts', async (request) => {
    await allowed(request);
    return envelope(request, { accounts: COA, expense_categories: EXPENSE_CATEGORIES });
  });
  app.get('/api/v1/admin/accounting/journal', async (request) => {
    await allowed(request);
    const { since, until } = rangeOf(rangeQuery.parse(request.query));
    const entries = await journalEntries(db, since, until);
    const debit = entries.reduce((sum, entry) => sum + entry.lines.reduce((acc, line) => acc + line.debit, 0), 0);
    const credit = entries.reduce((sum, entry) => sum + entry.lines.reduce((acc, line) => acc + line.credit, 0), 0);
    return envelope(request, { period: { from: since, to: until }, entries: entries.slice(-500).reverse(), total_entries: entries.length, totals: { debit, credit, balanced: debit === credit } });
  });
  app.get('/api/v1/admin/accounting/trial-balance', async (request) => {
    await allowed(request);
    const { since, until } = rangeOf(rangeQuery.parse(request.query));
    return envelope(request, await trialBalance(db, since, until));
  });
  app.get('/api/v1/admin/accounting/ledger/:code', async (request) => {
    await allowed(request);
    const { code } = z.object({ code: z.string() }).parse(request.params);
    if (!isAccountCode(code)) throw new AppError(404, 'NOT_FOUND', 'Akun tidak ditemukan.');
    const { since, until } = rangeOf(rangeQuery.parse(request.query));
    return envelope(request, await generalLedger(db, code, since, until));
  });
}
