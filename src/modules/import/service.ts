import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { roles, userRoles, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import type { FileStorage } from '../../adapters/storage.js';
import type { Principal } from '../auth/service.js';
import { createCatalogService } from '../catalog/service.js';
import { createFinanceService } from '../finance/service.js';
import { createInsightService } from '../insights/service.js';
import { createMasterService } from '../master/service.js';
import { invalidatePricingCache } from '../pricing/context.js';
import { accessContext, authorize } from '../rbac/policy.js';
import { headerKey, parseCsv, parseStatus, type CsvTable } from './csv.js';
import { SHEETS, sheetByKey, RowError, type Batch, type Env, type Outcome, type Row, type RowStatus, type SheetDef } from './sheets.js';

export type RowReport = { line: number; status: RowStatus; label: string; message?: string; changes?: string[] };
export type ImportReport = {
  sheet: string; total_rows: number; summary: Record<'new' | 'change' | 'same' | 'error' | 'skip', number>; rows: RowReport[]; ignored_columns: string[]; applied: boolean;
};
type Planned = { report: RowReport; write?: () => Promise<unknown>; batch?: Batch };

/** Batas baris skrip server Order Historis (satu tahun order Cak Ed sekitar 110 ribu baris). */
const ARCHIVE_MAX_ROWS = 200_000;
const SCRIPT_SESSION = '00000000-0000-0000-0000-000000000000';

const emptySummary = () => ({ new: 0, change: 0, same: 0, error: 0, skip: 0 });

function definitionOf(key: string): SheetDef {
  const def = sheetByKey(key);
  if (!def) throw new AppError(404, 'NOT_FOUND', 'Jenis data impor tidak dikenal.');
  return def;
}

/** Turns the CSV into rows for the sheet, or fails the whole file when a required column is missing. */
function bind(def: SheetDef, table: CsvTable): { rows: Row[]; ignored: string[] } {
  const index = new Map<string, number>();
  table.headers.forEach((header, position) => { const key = headerKey(header); if (key && !index.has(key)) index.set(key, position); });
  const missing = def.columns.filter((column) => column.required && !index.has(headerKey(column.name))).map((column) => column.name);
  if (missing.length) throw new AppError(400, 'IMPORT_MISSING_COLUMNS', 'Kolom wajib tidak ditemukan: ' + missing.join(', ') + '. Unduh template terbaru dan samakan judul kolomnya.');
  const known = new Set([...def.columns.map((column) => headerKey(column.name)), ...def.ignored.map(headerKey)]);
  const ignored = table.headers.filter((header) => header && !known.has(headerKey(header)));
  const rows = table.rows.map((row): Row => ({ line: row.line, get: (column) => { const position = index.get(headerKey(column)); return position === undefined ? '' : (row.cells[position] ?? ''); } }));
  return { rows, ignored };
}

/** Single-configuration sheets keep one row: the last active one (legacy exports often carry old, inactive rows). */
function chosenRow(rows: Row[]): Row | undefined {
  const active = rows.filter((row) => parseStatus(row.get('Status')) === 'ACTIVE');
  return active.length ? active[active.length - 1] : rows[rows.length - 1];
}

async function planSheet(def: SheetDef, rows: Row[], env: Env): Promise<Planned[]> {
  const only = def.singleRow ? chosenRow(rows) : undefined;
  const seen = new Map<string, number>();
  const planned: Planned[] = [];
  for (const row of rows) {
    if (def.singleRow && row !== only) { planned.push({ report: { line: row.line, status: 'SKIP', label: 'Baris ' + row.line, message: 'Tidak dipakai — hanya satu baris (yang aktif terakhir) yang diterapkan.' } }); continue; }
    let outcome: Outcome;
    try { outcome = await def.plan(row, env); }
    catch (error) {
      if (!(error instanceof RowError)) throw error;
      planned.push({ report: { line: row.line, status: 'ERROR', label: def.columns.slice(0, 2).map((column) => row.get(column.name)).filter(Boolean).join(' · ') || 'Baris ' + row.line, message: error.message } });
      continue;
    }
    if (outcome.key) {
      const first = seen.get(outcome.key);
      if (first !== undefined) { planned.push({ report: { line: row.line, status: 'ERROR', label: outcome.label, message: 'Data ganda: sama dengan baris ' + first + '. Hapus salah satunya.' } }); continue; }
      seen.set(outcome.key, row.line);
    }
    planned.push({ report: { line: row.line, status: outcome.status, label: outcome.label, ...(outcome.message ? { message: outcome.message } : {}), ...(outcome.changes?.length ? { changes: outcome.changes } : {}) }, ...(outcome.write ? { write: outcome.write } : {}), ...(outcome.batch ? { batch: outcome.batch } : {}) });
  }
  return planned;
}

function reportOf(def: SheetDef, planned: Planned[], ignored: string[], applied: boolean): ImportReport {
  const summary = emptySummary();
  for (const item of planned) summary[item.report.status.toLowerCase() as keyof typeof summary] += 1;
  return { sheet: def.key, total_rows: planned.length, summary, rows: planned.map((item) => item.report), ignored_columns: ignored, applied };
}

// The existing services are built on the transaction itself, so a whole file is written atomically and reuses every rule, check and audit entry.
function buildEnv(store: Database, storage: FileStorage, principal: Principal, requestId: string, actorUserId?: string): Env {
  const cache = new Map<string, unknown>();
  return {
    store, principal, requestId, ...(actorUserId ? { actorUserId } : {}),
    master: createMasterService(store), catalog: createCatalogService(store), insights: createInsightService(store), finance: createFinanceService(store, storage),
    memo: async <T>(key: string, load: () => Promise<T>): Promise<T> => { if (!cache.has(key)) cache.set(key, await load()); return cache.get(key) as T; },
  };
}

export function createImportService(db: Database, storage: FileStorage) {
  const envFor = (store: Database, principal: Principal, requestId: string): Env => buildEnv(store, storage, principal, requestId);

  return {
    async sheets(principal: Principal) {
      const context = await accessContext(db, principal.userId!, principal.sessionId);
      if (!context.permissionKeys.includes('settings.system.read') || !SHEETS.some((def) => context.permissionKeys.includes(def.permission))) throw new AppError(403, 'FORBIDDEN', 'Permission yang sesuai diperlukan.');
      return SHEETS.map((def) => ({
        key: def.key, label: def.label, description: def.description, order: def.order, elevated: def.elevated, allowed: context.permissionKeys.includes(def.permission),
        supported: !def.unsupported, columns: def.columns, ignored_columns: def.ignored, example: def.example,
      }));
    },

    /** The current data for a sheet whose rows are matched by code/key, formatted as a downloadable, editable template — so an edit-and-reupload round trip works instead of always starting from the same blank example. */
    async currentData(principal: Principal, sheetKey: string, requestId: string): Promise<string[][]> {
      const def = definitionOf(sheetKey);
      const context = await accessContext(db, principal.userId!, principal.sessionId);
      if (!context.permissionKeys.includes('settings.system.read') || !context.permissionKeys.includes(def.permission)) throw new AppError(403, 'FORBIDDEN', 'Permission yang sesuai diperlukan.');
      if (!def.currentRows) return [];
      return def.currentRows(envFor(db, principal, requestId));
    },

    async preview(principal: Principal, sheetKey: string, csv: string, requestId: string): Promise<ImportReport> {
      const def = definitionOf(sheetKey);
      await authorize(db, principal.userId, principal.sessionId, 'settings.system.read');
      await authorize(db, principal.userId, principal.sessionId, def.permission);
      const { rows, ignored } = bind(def, parseCsv(csv));
      return reportOf(def, await planSheet(def, rows, envFor(db, principal, requestId)), ignored, false);
    },

    async apply(principal: Principal, sheetKey: string, csv: string, requestId: string): Promise<ImportReport> {
      const def = definitionOf(sheetKey);
      if (def.unsupported) throw new AppError(422, 'IMPORT_NOT_SUPPORTED', def.unsupported);
      const table = parseCsv(csv);
      const report = await db.transaction(async (tx) => {
        await authorize(tx, principal.userId, principal.sessionId, 'settings.system.read');
        const actor = await authorize(tx, principal.userId, principal.sessionId, def.permission, def.elevated);
        const { rows, ignored } = bind(def, table);
        const planned = await planSheet(def, rows, envFor(tx as unknown as Database, principal, requestId));
        const failed = planned.filter((item) => item.report.status === 'ERROR');
        if (failed.length) throw new AppError(422, 'IMPORT_HAS_ERRORS', failed.length + ' baris bermasalah. Perbaiki file lalu unggah lagi; tidak ada data yang disimpan.', failed.slice(0, 20).map((item) => ({ field: 'baris ' + item.report.line, code: item.report.message ?? 'error' })));
        for (const item of planned) {
          if (!item.write) continue;
          try { await item.write(); }
          catch (error) {
            if (error instanceof AppError) throw new AppError(error.statusCode, error.code, 'Baris ' + item.report.line + ' (' + item.report.label + '): ' + error.message + ' Tidak ada data yang disimpan.', error.details);
            throw error;
          }
        }
        // Rows that only create data go in together, one statement per chunk.
        const batches = new Map<string, { run: Batch['run']; items: unknown[] }>();
        for (const item of planned) {
          if (!item.batch) continue;
          const group = batches.get(item.batch.key) ?? { run: item.batch.run, items: [] };
          group.items.push(item.batch.item);
          batches.set(item.batch.key, group);
        }
        const batchEnv = envFor(tx as unknown as Database, principal, requestId);
        for (const group of batches.values()) {
          try { await group.run(group.items, batchEnv); }
          catch (error) {
            if (error instanceof AppError) throw error;
            const cause = (error as { cause?: { detail?: string; message?: string }; detail?: string; message?: string }).cause ?? (error as { detail?: string; message?: string });
            const detail = cause.detail ? ' Rincian: ' + cause.detail : cause.message ? ' Rincian: ' + cause.message.slice(0, 200) : '';
            throw new AppError(409, 'IMPORT_CONFLICT', 'Data berubah saat impor berjalan atau ada data ganda.' + detail + ' Tidak ada data yang disimpan; periksa file lalu unggah ulang.');
          }
        }
        const result = reportOf(def, planned, ignored, true);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'import.applied', entityType: 'bulk_import', entityId: null, after: { sheet: def.key, total_rows: result.total_rows, ...result.summary } });
        return result;
      });
      // The 'rates' batch writes setup_charges directly (raw insert/update, not via master.createSetupCharge /
      // updateSetupCharge) for bulk performance, so it is the one sheet whose writes aren't already covered by
      // those functions' own invalidatePricingCache() calls. Every other sheet here writes through env.master /
      // env.insights, which self-invalidate.
      if (def.key === 'rates') invalidatePricingCache();
      return report;
    },
  };
}

export type ArchiveImportResult = { report: ImportReport; written: number; chunks: number };

/**
 * Order Historis dari skrip server (Cak Ed, 20 Des 2026): puluhan ribu order lama terlalu besar untuk unggahan web (maks 5.000 baris).
 * Seluruh file dipratinjau dulu dengan aturan yang sama persis dengan sheet `order` di web; satu baris gagal = tidak ada yang ditulis.
 * Lalu ditulis per bagian (`chunkSize` baris per transaksi). Bila terhenti di tengah, jalankan ulang: order yang sudah masuk dilewati.
 * `actorUserId` harus akun Owner aktif (diperiksa di sini); tercatat sebagai pelaku di jejak audit dan event order.
 */
export async function importOrderArchive(db: Database, storage: FileStorage, options: {
  csv: string; actorUserId: string; execute: boolean; chunkSize?: number; requestId?: string; onChunk?: (done: number, total: number) => void;
}): Promise<ArchiveImportResult> {
  const def = definitionOf('order');
  const requestId = options.requestId ?? 'import-order-archive';
  const chunkSize = options.chunkSize ?? 1000;
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > 5000) throw new Error('chunkSize harus 1 sampai 5000.');
  const owner = await db.select({ id: userRoles.userId }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).innerJoin(users, eq(users.id, userRoles.userId))
    .where(and(eq(userRoles.userId, options.actorUserId), eq(roles.code, 'OWNER'), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.revokedAt), isNull(userRoles.deletedAt), isNull(users.deletedAt), eq(users.status, 'ACTIVE'))).limit(1);
  if (!owner.length) throw new AppError(403, 'FORBIDDEN', 'Pelaku impor harus akun Owner yang aktif.');
  const principal: Principal = { sessionId: SCRIPT_SESSION, deviceId: SCRIPT_SESSION, userId: options.actorUserId, customerId: null, guest: false };

  const { rows, ignored } = bind(def, parseCsv(options.csv, ARCHIVE_MAX_ROWS));
  const planned = await planSheet(def, rows, buildEnv(db, storage, principal, requestId, options.actorUserId));
  const report = reportOf(def, planned, ignored, false);
  if (!options.execute || report.summary.error > 0) return { report, written: 0, chunks: 0 };

  let written = 0; let chunks = 0;
  for (let start = 0; start < rows.length; start += chunkSize) {
    const part = rows.slice(start, start + chunkSize);
    written += await db.transaction(async (tx) => {
      const store = tx as unknown as Database;
      const items = await planSheet(def, part, buildEnv(store, storage, principal, requestId, options.actorUserId));
      const failed = items.filter((item) => item.report.status === 'ERROR');
      if (failed.length) throw new AppError(422, 'IMPORT_HAS_ERRORS', 'Baris ' + failed[0]!.report.line + ': ' + (failed[0]!.report.message ?? 'error') + ' (data berubah sejak pratinjau). Bagian ini dibatalkan; bagian sebelumnya sudah tersimpan, jalankan ulang setelah diperbaiki.');
      let count = 0;
      for (const item of items) { if (!item.write) continue; await item.write(); count += 1; }
      await writeAudit(tx, { correlationId: requestId, actorId: options.actorUserId, action: 'import.applied', entityType: 'bulk_import', entityId: null, after: { sheet: def.key, via: 'script', first_line: part[0]!.line, last_line: part[part.length - 1]!.line, written: count } });
      return count;
    });
    chunks += 1;
    options.onChunk?.(Math.min(start + chunkSize, rows.length), rows.length);
  }
  return { report: { ...report, applied: true }, written, chunks };
}
