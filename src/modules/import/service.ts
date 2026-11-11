import type { Database } from '../../db/client.js';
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

export function createImportService(db: Database, storage: FileStorage) {
  // The existing services are built on the transaction itself, so a whole file is written atomically and reuses every rule, check and audit entry.
  const envFor = (store: Database, principal: Principal, requestId: string): Env => {
    const cache = new Map<string, unknown>();
    return {
      store, principal, requestId,
      master: createMasterService(store), catalog: createCatalogService(store), insights: createInsightService(store), finance: createFinanceService(store, storage),
      memo: async <T>(key: string, load: () => Promise<T>): Promise<T> => { if (!cache.has(key)) cache.set(key, await load()); return cache.get(key) as T; },
    };
  };

  return {
    async sheets(principal: Principal) {
      const context = await accessContext(db, principal.userId!, principal.sessionId);
      if (!SHEETS.some((def) => context.permissionKeys.includes(def.permission))) throw new AppError(403, 'FORBIDDEN', 'Permission yang sesuai diperlukan.');
      return SHEETS.map((def) => ({
        key: def.key, label: def.label, description: def.description, order: def.order, elevated: def.elevated, allowed: context.permissionKeys.includes(def.permission),
        supported: !def.unsupported, columns: def.columns, ignored_columns: def.ignored, example: def.example,
      }));
    },

    /** The current data for a sheet whose rows are matched by code/key, formatted as a downloadable, editable template — so an edit-and-reupload round trip works instead of always starting from the same blank example. */
    async currentData(principal: Principal, sheetKey: string, requestId: string): Promise<string[][]> {
      const def = definitionOf(sheetKey);
      const context = await accessContext(db, principal.userId!, principal.sessionId);
      if (!context.permissionKeys.includes(def.permission)) throw new AppError(403, 'FORBIDDEN', 'Permission yang sesuai diperlukan.');
      if (!def.currentRows) return [];
      return def.currentRows(envFor(db, principal, requestId));
    },

    async preview(principal: Principal, sheetKey: string, csv: string, requestId: string): Promise<ImportReport> {
      const def = definitionOf(sheetKey);
      await authorize(db, principal.userId, principal.sessionId, def.permission);
      const { rows, ignored } = bind(def, parseCsv(csv));
      return reportOf(def, await planSheet(def, rows, envFor(db, principal, requestId)), ignored, false);
    },

    async apply(principal: Principal, sheetKey: string, csv: string, requestId: string): Promise<ImportReport> {
      const def = definitionOf(sheetKey);
      if (def.unsupported) throw new AppError(422, 'IMPORT_NOT_SUPPORTED', def.unsupported);
      const table = parseCsv(csv);
      const report = await db.transaction(async (tx) => {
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
