/** The 14 legacy sheets: their template columns and how each row maps onto the current master data.
 *  A handler only PLANS a row (new / change / same / error) and returns a `write` closure; the closures run later, inside one transaction. */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Database } from '../../db/client.js';
import { additionalCharges, areas, commissionRules, customers, driverFeeRules, driverRewardLevels, drivers, geofenceConfigs, operatingHours, orderEvents, orders, outlets, products, ratingConfigs, rewardRules, serviceTypes, setupCharges, users } from '../../db/schema.js';
import { normalizeWhatsapp } from '../../shared/security.js';
import { writeAuditBatch } from '../../shared/audit.js';
import { authorize } from '../rbac/policy.js';
import { normalizeName, outletCreateSchema, productSchema, type createCatalogService } from '../catalog/service.js';
import type { createFinanceService } from '../finance/service.js';
import { feeRuleSchema, rewardLevelSchema } from '../finance/contracts.js';
import { loyaltySchema, ratingConfigSchema, type createInsightService } from '../insights/service.js';
import { geofenceSchema, serviceUpdateSchema, setupChargeCreateSchema } from '../master/contracts.js';
import { regionKey } from '../master/region.js';
import type { createMasterService } from '../master/service.js';
import type { PermissionKey } from '../rbac/registry.js';
import type { Principal } from '../auth/service.js';
import { headerKey, parseClock, parseNumber, parseStatus } from './csv.js';

export type RowStatus = 'NEW' | 'CHANGE' | 'SAME' | 'ERROR' | 'SKIP';
/** Rows that only create data can be written together: the framework collects the items of one `batch.key` and calls `run` once. */
export type Batch = { key: string; item: unknown; run: (items: unknown[], env: Env) => Promise<unknown> };
export type Outcome = { status: RowStatus; label: string; message?: string; changes?: string[]; key?: string; write?: () => Promise<unknown>; batch?: Batch };
export type Row = { line: number; get(column: string): string };
export type Column = { name: string; required?: boolean; note?: string };

export type Env = {
  store: Database; principal: Principal; requestId: string;
  /** Diisi hanya oleh skrip server Order Historis (scripts/import-order-archive.ts): Owner yang dicatat sebagai pelaku, sudah diperiksa perannya oleh skrip. */
  actorUserId?: string;
  master: ReturnType<typeof createMasterService>; catalog: ReturnType<typeof createCatalogService>; insights: ReturnType<typeof createInsightService>; finance: ReturnType<typeof createFinanceService>;
  memo<T>(key: string, load: () => Promise<T>): Promise<T>;
};

export type SheetDef = {
  key: string; label: string; description: string; order: number;
  columns: Column[]; ignored: string[]; example: string[][];
  permission: PermissionKey; elevated: boolean;
  /** Sheets that keep one configuration: only one row is used (the last active one). */
  singleRow?: boolean;
  unsupported?: string;
  plan(row: Row, env: Env): Promise<Outcome>;
  /** For sheets whose rows are matched and updated (not just created): the current data as a downloadable, editable template. Omitted sheets keep the static `example`. */
  currentRows?(env: Env): Promise<string[][]>;
};

/** A problem with one row; the framework turns it into an ERROR outcome. */
export class RowError extends Error {}

const CHUNK = 500;
/** Inserts new rows in chunks with one audit row each; permission is checked once for the whole batch. */
async function insertMany<V extends object>(env: Env, access: { permission: PermissionKey; elevated: boolean }, values: V[], insert: (chunk: V[]) => Promise<{ id: string }[]>, audit: { action: string; entityType: string; describe: (value: V) => unknown }): Promise<void> {
  const actor = await authorize(env.store, env.principal.userId, env.principal.sessionId, access.permission, access.elevated);
  for (let start = 0; start < values.length; start += CHUNK) {
    const chunk = values.slice(start, start + CHUNK);
    const rows = await insert(chunk);
    await writeAuditBatch(env.store, rows.map((row, index) => ({ correlationId: env.requestId, actorId: actor.user.id, action: audit.action, entityType: audit.entityType, entityId: row.id, after: audit.describe(chunk[index]!) })));
  }
}

/** Updates rows already matched to an existing record in chunks, one UPDATE statement per chunk instead of one round trip per row (the cause of slow re-imports of a large, mostly-unchanged sheet). */
async function updateMany<V extends { id: string }>(env: Env, access: { permission: PermissionKey; elevated: boolean }, values: V[], apply: (chunk: V[]) => Promise<void>, audit: { action: string; entityType: string; before: (value: V) => unknown; after: (value: V) => unknown }): Promise<void> {
  const actor = await authorize(env.store, env.principal.userId, env.principal.sessionId, access.permission, access.elevated);
  for (let start = 0; start < values.length; start += CHUNK) {
    const chunk = values.slice(start, start + CHUNK);
    await apply(chunk);
    await writeAuditBatch(env.store, chunk.map((value) => ({ correlationId: env.requestId, actorId: actor.user.id, action: audit.action, entityType: audit.entityType, entityId: value.id, before: audit.before(value), after: audit.after(value) })));
  }
}

// ---- helpers -----------------------------------------------------------------------------------

const idr = (value: number) => 'Rp ' + value.toLocaleString('id-ID');
const show = (value: unknown): string => (value === null || value === undefined || value === '' ? '(kosong)' : String(value));
type Change = readonly [string, unknown, unknown];
const diff = (pairs: readonly Change[]): string[] => pairs.filter(([, before, after]) => String(before ?? '') !== String(after ?? '')).map(([label, before, after]) => label + ': ' + show(before) + ' → ' + show(after));
const created = (pairs: readonly (readonly [string, unknown])[]): string[] => pairs.filter(([, value]) => value !== undefined && value !== null && value !== '').map(([label, value]) => label + ': ' + show(value));

function issueText(issue: z.ZodIssue, labels: Record<string, string>): string {
  const field = labels[String(issue.path[0] ?? '')] ?? String(issue.path[0] ?? 'Baris');
  switch (issue.code) {
    case 'too_small': return field + ' kosong atau terlalu kecil';
    case 'too_big': return field + ' terlalu besar';
    case 'invalid_type': return field + ' wajib diisi dengan format yang benar';
    case 'invalid_format': return field + ' formatnya tidak valid';
    case 'invalid_value': return field + ' berisi nilai yang tidak dikenal';
    default: return (issue.path.length ? field + ': ' : '') + issue.message;
  }
}
function parseWith<S extends z.ZodTypeAny>(schema: S, value: unknown, labels: Record<string, string>): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new RowError([...new Set(result.error.issues.map((issue) => issueText(issue, labels)))].join('; '));
  return result.data as z.output<S>;
}

const money = (row: Row, column: string, required = false): number | undefined => {
  const raw = row.get(column);
  if (!raw) { if (required) throw new RowError(column + ' wajib diisi'); return undefined; }
  const value = parseNumber(raw, 'money');
  if (value === null || !Number.isInteger(value)) throw new RowError(column + ' "' + raw + '" bukan angka bulat yang valid');
  return value;
};
const decimal = (row: Row, column: string, required = false): number | undefined => {
  const raw = row.get(column);
  if (!raw) { if (required) throw new RowError(column + ' wajib diisi'); return undefined; }
  const value = parseNumber(raw, 'decimal');
  if (value === null) throw new RowError(column + ' "' + raw + '" bukan angka yang valid');
  return value;
};
const status = (row: Row, column = 'Status'): 'ACTIVE' | 'INACTIVE' | undefined => {
  const value = parseStatus(row.get(column));
  if (value === null) throw new RowError(column + ' "' + row.get(column) + '" tidak dikenal (gunakan Aktif atau Nonaktif)');
  return value;
};
const clock = (row: Row, column: string): string | undefined => {
  const raw = row.get(column);
  if (!raw) return undefined;
  const value = parseClock(raw);
  if (!value) throw new RowError(column + ' "' + raw + '" bukan jam yang valid (contoh 07:00)');
  return value;
};
const blankToUndefined = (value: string): string | undefined => (value === '' ? undefined : value);
const sameNumber = (a: number, b: number) => Math.abs(a - b) < 1e-6;

type AreaRow = typeof areas.$inferSelect;
async function areaOf(row: Row, env: Env): Promise<AreaRow> {
  const list = await env.memo('areas', () => env.store.select().from(areas).where(and(isNull(areas.deletedAt), eq(areas.status, 'ACTIVE'))).orderBy(areas.code));
  const raw = row.get('Area');
  if (!raw) {
    if (list.length === 1) return list[0]!;
    throw new RowError('Kolom Area wajib diisi. Kode area yang tersedia: ' + (list.map((item) => item.code).join(', ') || '(belum ada area)'));
  }
  const found = list.find((item) => item.code.toLowerCase() === raw.toLowerCase() || normalizeName(item.name) === normalizeName(raw));
  if (!found) throw new RowError('Area "' + raw + '" tidak ditemukan. Kode area yang tersedia: ' + (list.map((item) => item.code).join(', ') || '(belum ada area)'));
  return found;
}

// ---- Rates -> setup_charges --------------------------------------------------------------------

function tariffOf(raw: string): 'LAMKOT' | 'NO_LAMKOT' {
  const value = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (value === 'LAMKOT' || value === 'NO_LAMKOT') return value;
  throw new RowError('Tipe "' + raw + '" tidak dikenal (gunakan LAMKOT atau NO LAMKOT)');
}

const rates: SheetDef = {
  key: 'rates', label: 'Rates (Ongkir per region)', order: 4, permission: 'masterdata.manage', elevated: true,
  description: 'Tarif dasar per region. Baris baru dibuat, nominal yang berbeda diubah.',
  columns: [{ name: 'Area', note: 'Kode area (mis. LMG). Boleh kosong bila hanya ada satu area.' }, { name: 'Region', required: true }, { name: 'Tipe', required: true, note: 'LAMKOT atau NO LAMKOT' }, { name: 'Ongkir', required: true, note: 'Rupiah, mis. 14000 atau 14.000' }],
  ignored: ['ID', 'Created_At', 'Updated_At'],
  example: [['LMG', 'Lamongan Kota', 'LAMKOT', '10000'], ['LMG', 'Lamongan Kota', 'NO LAMKOT', '14000']],
  async plan(row, env) {
    const area = await areaOf(row, env);
    const region = row.get('Region'); const tariff = tariffOf(row.get('Tipe')); const amount = money(row, 'Ongkir', true)!;
    const key = regionKey(region);
    parseWith(setupChargeCreateSchema, { area_id: area.id, region_name: region, tariff_type: tariff, amount }, { region_name: 'Region', tariff_type: 'Tipe', amount: 'Ongkir' });
    if (!key) throw new RowError('Region tidak valid');
    const label = area.code + ' · ' + region + ' · ' + (tariff === 'LAMKOT' ? 'Lamkot' : 'No Lamkot');
    const current = await env.memo('setup', async () => new Map((await env.store.select().from(setupCharges).where(and(eq(setupCharges.status, 'ACTIVE'), isNull(setupCharges.deletedAt)))).map((item) => [item.areaId + '|' + item.regionKey + '|' + item.tariffType, item])));
    const existing = current.get(area.id + '|' + key + '|' + tariff);
    const id = area.id + '|' + key + '|' + tariff;
    if (!existing) {
      return {
        status: 'NEW', label, key: id, changes: ['Ongkir: ' + idr(amount)],
        batch: {
          key: 'rates', item: { areaId: area.id, regionName: region, regionKey: key, tariffType: tariff, amount },
          run: (items, batchEnv) => insertMany(batchEnv, { permission: 'masterdata.manage', elevated: true }, items as { areaId: string; regionName: string; regionKey: string; tariffType: 'LAMKOT' | 'NO_LAMKOT'; amount: number }[],
            (chunk) => batchEnv.store.insert(setupCharges).values(chunk.map((item) => ({ ...item, createdBy: batchEnv.principal.userId }))).returning({ id: setupCharges.id }),
            { action: 'master.setup_charge.created', entityType: 'setup_charge', describe: (item) => ({ region: item.regionName, tariff_type: item.tariffType, amount: item.amount }) }),
        },
      };
    }
    if (existing.amount === amount) return { status: 'SAME', label, key: id };
    return {
      status: 'CHANGE', label, key: id, changes: diff([['Ongkir', idr(existing.amount), idr(amount)]]),
      // A CHANGE row only touches the amount — area/region/tariff (the unique key) stay put, so it can never collide
      // with another active row. Safe to skip the duplicate-key re-check that a manual single-row edit still needs,
      // and to batch every changed row into one UPDATE statement per chunk instead of ~4 sequential queries each.
      batch: {
        key: 'rates-update', item: { id: existing.id, amount, before: existing.amount },
        run: (items, batchEnv) => updateMany(batchEnv, { permission: 'masterdata.manage', elevated: true }, items as { id: string; amount: number; before: number }[],
          (chunk) => batchEnv.store.execute(sql`update ${setupCharges} as sc set amount = v.amount, updated_at = now() from (values ${sql.join(chunk.map((item) => sql`(${item.id}::uuid, ${item.amount}::integer)`), sql`, `)}) as v(id, amount) where sc.id = v.id`).then(() => undefined),
          { action: 'master.setup_charge.updated', entityType: 'setup_charge', before: (item) => ({ amount: item.before }), after: (item) => ({ amount: item.amount }) }),
      },
    };
  },
  async currentRows(env) {
    const areaList = await env.memo('areas', () => env.store.select().from(areas).where(and(isNull(areas.deletedAt), eq(areas.status, 'ACTIVE'))).orderBy(areas.code));
    const areaCode = new Map(areaList.map((item) => [item.id, item.code]));
    const rows = await env.store.select().from(setupCharges).where(and(eq(setupCharges.status, 'ACTIVE'), isNull(setupCharges.deletedAt))).orderBy(setupCharges.regionName, setupCharges.tariffType);
    return rows.map((row) => [areaCode.get(row.areaId) ?? '', row.regionName, row.tariffType === 'LAMKOT' ? 'LAMKOT' : 'NO LAMKOT', String(row.amount)]);
  },
};

// ---- Layanan -> service_types + commission_rules -----------------------------------------------

const layanan: SheetDef = {
  key: 'layanan', label: 'Layanan', order: 2, permission: 'masterdata.manage', elevated: true,
  description: 'Memperbarui layanan yang sudah ada (rasio, tarif minimum, komisi, status). Layanan baru tidak dibuat dari file.',
  columns: [{ name: 'ID_Layanan', required: true, note: 'Kode layanan di aplikasi (atau isi Nama_Layanan yang sama persis)' }, { name: 'Nama_Layanan' }, { name: 'Ratio', note: 'Pengali tarif, mis. 1 atau 1,5' }, { name: 'Minimal', note: 'Tarif minimum (Rupiah)' }, { name: 'Komisi', note: 'Persen komisi, mis. 10' }, { name: 'Status', note: 'Aktif / Nonaktif' }],
  ignored: ['Form_Order'],
  example: [['CAK_KILAT', 'Cak Kilat', '1', '10000', '10', 'Aktif']],
  async plan(row, env) {
    const services = await env.memo('services', async () => {
      const list = await env.store.select().from(serviceTypes).where(isNull(serviceTypes.deletedAt));
      const rules = await env.store.select().from(commissionRules).where(eq(commissionRules.status, 'ACTIVE'));
      const percent = new Map(rules.map((rule) => [rule.serviceTypeId, Number(rule.percent)]));
      return list.map((item) => ({ ...item, commission: percent.get(item.id) ?? null }));
    });
    const id = row.get('ID_Layanan'); const name = row.get('Nama_Layanan');
    const existing = services.find((item) => item.code.toLowerCase() === id.toLowerCase()) ?? (name ? services.find((item) => normalizeName(item.name) === normalizeName(name)) : undefined);
    if (!existing) throw new RowError('Layanan "' + (id || name) + '" tidak ada di aplikasi. Layanan yang tersedia: ' + services.map((item) => item.code + ' (' + item.name + ')').join(', '));
    const next = { name: name || existing.name, fare_ratio: decimal(row, 'Ratio'), minimum_fare: money(row, 'Minimal'), status: status(row), commission: decimal(row, 'Komisi') };
    const update: z.infer<typeof serviceUpdateSchema> = {};
    if (next.name !== existing.name) update.name = next.name;
    if (next.fare_ratio !== undefined && !sameNumber(next.fare_ratio, Number(existing.fareRatio))) update.fare_ratio = next.fare_ratio;
    if (next.minimum_fare !== undefined && next.minimum_fare !== existing.minimumFare) update.minimum_fare = next.minimum_fare;
    if (next.status !== undefined && next.status !== existing.status) update.status = next.status;
    parseWith(serviceUpdateSchema, Object.keys(update).length ? update : { name: existing.name }, { name: 'Nama_Layanan', fare_ratio: 'Ratio', minimum_fare: 'Minimal', status: 'Status' });
    if (next.commission !== undefined && (next.commission < 0 || next.commission > 100)) throw new RowError('Komisi harus antara 0 dan 100');
    const commissionChanged = next.commission !== undefined && (existing.commission === null || !sameNumber(next.commission, existing.commission));
    const changes = diff([['Nama', existing.name, update.name ?? existing.name], ['Ratio', Number(existing.fareRatio), update.fare_ratio ?? Number(existing.fareRatio)], ['Minimal', existing.minimumFare, update.minimum_fare ?? existing.minimumFare], ['Status', existing.status, update.status ?? existing.status], ['Komisi (%)', existing.commission, commissionChanged ? next.commission : existing.commission]]);
    const label = existing.code + ' · ' + existing.name;
    if (!changes.length) return { status: 'SAME', label, key: existing.id };
    return {
      status: 'CHANGE', label, key: existing.id, changes,
      write: async () => {
        if (Object.keys(update).length) await env.master.updateService(env.principal, existing.id, update, env.requestId);
        if (commissionChanged) await env.master.setCommission(env.principal, existing.id, next.commission!, env.requestId);
      },
    };
  },
  async currentRows(env) {
    const services = await env.memo('services', async () => {
      const list = await env.store.select().from(serviceTypes).where(isNull(serviceTypes.deletedAt));
      const rules = await env.store.select().from(commissionRules).where(eq(commissionRules.status, 'ACTIVE'));
      const percent = new Map(rules.map((rule) => [rule.serviceTypeId, Number(rule.percent)]));
      return list.map((item) => ({ ...item, commission: percent.get(item.id) ?? null }));
    });
    return services.map((item) => [item.code, item.name, String(item.fareRatio), String(item.minimumFare), item.commission === null ? '' : String(item.commission), item.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif']);
  },
};

// ---- Biaya_Tambahan -> additional_charges ------------------------------------------------------

const CHARGE_CODES = ['ORDER', 'EXTRA_STOP', 'WAITING', 'NIGHT', 'RAIN', 'OUT_OF_OPERATION', 'ROUND_TRIP'];
const biaya: SheetDef = {
  key: 'biaya', label: 'Biaya Tambahan', order: 3, permission: 'masterdata.manage', elevated: true,
  description: 'Memperbarui 7 biaya tambahan (order, titik tambahan, tunggu, malam, hujan, di luar operasional, pulang-pergi).',
  columns: [{ name: 'ID_Biaya', required: true, note: 'BYT-001…BYT-007 atau kode: ' + CHARGE_CODES.join(', ') }, { name: 'Nama_Biaya' }, { name: 'Jumlah_Minimal', note: 'Rupiah (minimum untuk biaya persen, nominal untuk biaya tetap)' }, { name: 'Rasio_Persen', note: 'Persen (30) atau pecahan (0,3)' }],
  ignored: ['Satuan', 'Keterangan'],
  example: [['BYT-001', 'Biaya Order', '3000', '30'], ['BYT-002', 'Titik Tambahan', '2000', '']],
  async plan(row, env) {
    const raw = row.get('ID_Biaya').toUpperCase();
    const legacy = /^BYT-?0*([1-7])$/.exec(raw);
    const code = legacy ? CHARGE_CODES[Number(legacy[1]) - 1]! : raw.replace(/[\s-]+/g, '_');
    const list = await env.memo('charges', () => env.store.select().from(additionalCharges));
    const existing = list.find((item) => item.code === code);
    if (!existing) throw new RowError('Biaya "' + row.get('ID_Biaya') + '" tidak dikenal. Gunakan BYT-001 sampai BYT-007 atau salah satu kode: ' + CHARGE_CODES.join(', '));
    const amount = money(row, 'Jumlah_Minimal');
    let percent = decimal(row, 'Rasio_Persen');
    if (percent !== undefined && percent > 0 && percent <= 1) percent = Math.round(percent * 10000) / 100;
    if (percent !== undefined && (percent < 0 || percent > 100)) throw new RowError('Rasio_Persen harus antara 0 dan 100');
    const name = row.get('Nama_Biaya');
    const input: { name?: string; ratio_percent?: number; minimum_amount?: number; fixed_amount?: number } = {};
    if (name && name !== existing.name) input.name = name;
    if (existing.calculation === 'RATIO') {
      if (percent !== undefined && !sameNumber(percent, Number(existing.ratioPercent ?? 0))) input.ratio_percent = percent;
      if (amount !== undefined && amount !== existing.minimumAmount) input.minimum_amount = amount;
    } else if (amount !== undefined && amount !== existing.fixedAmount) input.fixed_amount = amount;
    if (input.name !== undefined && (input.name.length < 2 || input.name.length > 80)) throw new RowError('Nama_Biaya harus 2–80 karakter');
    if (amount !== undefined && (amount < 0 || amount > 100_000_000)) throw new RowError('Jumlah_Minimal di luar batas');
    const changes = diff([['Nama', existing.name, input.name ?? existing.name], ['Persen', existing.ratioPercent, input.ratio_percent ?? existing.ratioPercent], ['Minimal', existing.minimumAmount, input.minimum_amount ?? existing.minimumAmount], ['Nominal tetap', existing.fixedAmount, input.fixed_amount ?? existing.fixedAmount]]);
    const label = code + ' · ' + existing.name;
    if (!changes.length) return { status: 'SAME', label, key: code };
    return { status: 'CHANGE', label, key: code, changes, write: () => env.master.updateCharge(env.principal, code, input, env.requestId) };
  },
};

// ---- Charge (no equivalent) --------------------------------------------------------------------

const charge: SheetDef = {
  key: 'charge', label: 'Charge', order: 99, permission: 'masterdata.manage', elevated: true,
  description: 'Tidak diimpor: aplikasi baru tidak punya tabel yang setara (fungsinya sudah ada di Biaya Tambahan dan aturan layanan). File tetap dibaca agar Anda bisa melihat isinya.',
  columns: [{ name: 'ID_Charge' }, { name: 'Layanan' }, { name: 'Satuan' }, { name: 'Qty' }, { name: 'Rasio' }, { name: 'Status' }],
  ignored: [], example: [['CHG-001', 'Cak Kilat', 'Order', '1', '0,3', 'Aktif']],
  unsupported: 'Tidak ada padanan di aplikasi baru; baris tidak diimpor.',
  async plan(row) {
    return { status: 'SKIP', label: [row.get('ID_Charge'), row.get('Layanan')].filter(Boolean).join(' · ') || 'Baris ' + row.line, message: 'Tidak diimpor — tidak ada padanan di aplikasi baru.' };
  },
};

// ---- Charge_Rules_Config -> operating_hours + NIGHT threshold ----------------------------------

const chargeRules: SheetDef = {
  key: 'charge-rules', label: 'Aturan Jam Operasional (Charge_Rules_Config)', order: 5, permission: 'masterdata.manage', elevated: true, singleRow: false,
  description: 'Jam buka/tutup, jam malam, dan ambang ongkir untuk biaya malam, per area.',
  columns: [{ name: 'Area', note: 'Kode area. Boleh kosong bila hanya ada satu area.' }, { name: 'Jam_Buka' }, { name: 'Jam_Tutup' }, { name: 'Jam_Malam_Mulai' }, { name: 'Jam_Malam_Selesai' }, { name: 'Min_Ongkir_Malam', note: 'Ambang ongkir (Rupiah) untuk biaya malam' }],
  ignored: ['ID_Config', 'Status'],
  example: [['LMG', '07:00', '22:00', '18:00', '22:00', '15000']],
  async plan(row, env) {
    const area = await areaOf(row, env);
    const [current] = await env.store.select().from(operatingHours).where(eq(operatingHours.areaId, area.id));
    const values = { opens_at: clock(row, 'Jam_Buka') ?? current?.opensAt, closes_at: clock(row, 'Jam_Tutup') ?? current?.closesAt, night_starts_at: clock(row, 'Jam_Malam_Mulai') ?? current?.nightStartsAt, night_ends_at: clock(row, 'Jam_Malam_Selesai') ?? current?.nightEndsAt };
    if (Object.values(values).some((value) => value === undefined)) throw new RowError('Isi Jam_Buka, Jam_Tutup, Jam_Malam_Mulai dan Jam_Malam_Selesai (area ini belum punya jam operasional)');
    const hours = { opens_at: values.opens_at!, closes_at: values.closes_at!, night_starts_at: values.night_starts_at!, night_ends_at: values.night_ends_at! };
    const threshold = money(row, 'Min_Ongkir_Malam');
    if (threshold !== undefined && threshold > 100_000_000) throw new RowError('Min_Ongkir_Malam di luar batas');
    const night = (await env.memo('charges', () => env.store.select().from(additionalCharges))).find((item) => item.code === 'NIGHT');
    const hoursChanged = !current || current.opensAt !== hours.opens_at || current.closesAt !== hours.closes_at || current.nightStartsAt !== hours.night_starts_at || current.nightEndsAt !== hours.night_ends_at;
    const thresholdChanged = threshold !== undefined && night !== undefined && night.thresholdAmount !== threshold;
    const changes = diff([['Jam buka', current?.opensAt, hours.opens_at], ['Jam tutup', current?.closesAt, hours.closes_at], ['Malam mulai', current?.nightStartsAt, hours.night_starts_at], ['Malam selesai', current?.nightEndsAt, hours.night_ends_at], ['Ambang ongkir malam', night?.thresholdAmount, thresholdChanged ? threshold : night?.thresholdAmount]]);
    const label = area.code + ' · ' + area.name;
    if (!changes.length) return { status: 'SAME', label, key: area.id };
    return {
      status: 'CHANGE', label, key: area.id, changes,
      write: async () => {
        if (hoursChanged) await env.master.setOperatingHours(env.principal, area.id, hours, env.requestId);
        if (thresholdChanged) await env.master.updateCharge(env.principal, 'NIGHT', { threshold_amount: threshold! }, env.requestId);
      },
    };
  },
};

// ---- System_Config -> geofence_configs ---------------------------------------------------------

const systemConfig: SheetDef = {
  key: 'system-config', label: 'Titik Pusat & Geofence (System_Config)', order: 6, permission: 'masterdata.manage', elevated: true,
  description: 'Titik pusat dan radius absensi per area. Geofence_Status "Aktif" diperlakukan sebagai geofence diwajibkan (asumsi).',
  columns: [{ name: 'Area', note: 'Kode area. Boleh kosong bila hanya ada satu area.' }, { name: 'Nama_Pusat', required: true }, { name: 'Latitude_Pusat', required: true }, { name: 'Longitude_Pusat', required: true }, { name: 'Radius_Maksimal_Meter', required: true, note: '50 – 100000' }, { name: 'Geofence_Status', note: 'Aktif = wajib berada dalam radius' }],
  ignored: ['ID_Config', 'Keterangan'],
  example: [['LMG', 'Pusat Lamongan', '-7,1187', '112,4170', '5000', 'Aktif']],
  async plan(row, env) {
    const area = await areaOf(row, env);
    const [current] = await env.store.select().from(geofenceConfigs).where(and(eq(geofenceConfigs.areaId, area.id), eq(geofenceConfigs.status, 'ACTIVE'), isNull(geofenceConfigs.deletedAt)));
    const enforced = status(row, 'Geofence_Status');
    const input = parseWith(geofenceSchema, { name: row.get('Nama_Pusat'), latitude: decimal(row, 'Latitude_Pusat', true), longitude: decimal(row, 'Longitude_Pusat', true), radius_m: money(row, 'Radius_Maksimal_Meter', true), enforced: enforced === undefined ? (current?.enforced ?? true) : enforced === 'ACTIVE' }, { name: 'Nama_Pusat', latitude: 'Latitude_Pusat', longitude: 'Longitude_Pusat', radius_m: 'Radius_Maksimal_Meter', enforced: 'Geofence_Status' });
    const label = area.code + ' · ' + input.name;
    const next = { name: input.name, lat: input.latitude.toFixed(6), lng: input.longitude.toFixed(6), radius: input.radius_m, enforced: input.enforced };
    if (!current) return { status: 'NEW', label, key: area.id, changes: created([['Pusat', next.name], ['Koordinat', next.lat + ', ' + next.lng], ['Radius', next.radius + ' m'], ['Diwajibkan', next.enforced ? 'ya' : 'tidak']]), write: () => env.master.setGeofence(env.principal, area.id, input, env.requestId) };
    const changes = diff([['Nama', current.name, next.name], ['Latitude', Number(current.latitude).toFixed(6), next.lat], ['Longitude', Number(current.longitude).toFixed(6), next.lng], ['Radius (m)', current.radiusM, next.radius], ['Diwajibkan', current.enforced ? 'ya' : 'tidak', next.enforced ? 'ya' : 'tidak']]);
    if (!changes.length) return { status: 'SAME', label, key: area.id };
    return { status: 'CHANGE', label, key: area.id, changes, write: () => env.master.setGeofence(env.principal, area.id, input, env.requestId) };
  },
};

// ---- Produk -> products ------------------------------------------------------------------------

function productTypeOf(raw: string): 'FOOD' | 'DRINK' | 'GOODS' | 'SERVICE' {
  const value = raw.trim().toLowerCase();
  if (!value) return 'GOODS';
  if (['food', 'makanan', 'makan'].includes(value)) return 'FOOD';
  if (['drink', 'minuman', 'minum'].includes(value)) return 'DRINK';
  if (['goods', 'shop', 'toko', 'barang'].includes(value)) return 'GOODS';
  if (['service', 'jasa', 'layanan'].includes(value)) return 'SERVICE';
  throw new RowError('Tipe "' + raw + '" tidak dikenal (gunakan FOOD, DRINK, GOODS/SHOP atau SERVICE)');
}

const produk: SheetDef = {
  key: 'produk', label: 'Produk', order: 8, permission: 'catalog.manage', elevated: false,
  description: 'Katalog produk untuk form order driver. Dicocokkan lewat nama produk.',
  columns: [{ name: 'Nama_Produk', required: true }, { name: 'Tipe', note: 'FOOD / DRINK / GOODS (SHOP) / SERVICE' }, { name: 'Kategori' }, { name: 'SKU' }, { name: 'Satuan', note: 'Default Pcs' }, { name: 'Harga', required: true }, { name: 'Deskripsi' }, { name: 'Status', note: 'Aktif / Nonaktif' }, { name: 'Urutan' }],
  ignored: ['ID_Produk', 'Created_At', 'Updated_At'],
  example: [['Nasi Goreng Spesial', 'FOOD', 'Makanan', 'NG-01', 'Porsi', '18000', '', 'Aktif', '1']],
  async plan(row, env) {
    const wanted = productSchema.safeParse({
      name: row.get('Nama_Produk'), product_type: productTypeOf(row.get('Tipe')), category: blankToUndefined(row.get('Kategori')), sku: blankToUndefined(row.get('SKU')), unit: blankToUndefined(row.get('Satuan')) ?? 'Pcs',
      price: money(row, 'Harga', true), description: blankToUndefined(row.get('Deskripsi')), sort_order: money(row, 'Urutan') ?? 0, status: status(row) ?? 'ACTIVE',
    });
    if (!wanted.success) throw new RowError([...new Set(wanted.error.issues.map((issue) => issueText(issue, { name: 'Nama_Produk', product_type: 'Tipe', category: 'Kategori', sku: 'SKU', unit: 'Satuan', price: 'Harga', description: 'Deskripsi', sort_order: 'Urutan', status: 'Status' })))].join('; '));
    const input = wanted.data;
    const key = normalizeName(input.name);
    const map = await env.memo('products', async () => new Map((await env.store.select().from(products).where(isNull(products.deletedAt))).map((item) => [item.nameNormalized, item])));
    const existing = map.get(key);
    if (!existing) {
      return {
        status: 'NEW', label: input.name, key, changes: created([['Harga', idr(input.price)], ['Tipe', input.product_type], ['Kategori', input.category], ['Status', input.status]]),
        batch: {
          key: 'products', item: { name: input.name, nameNormalized: key, productType: input.product_type, category: input.category ?? null, sku: input.sku ?? null, unit: input.unit, price: input.price, description: input.description ?? null, sortOrder: input.sort_order, status: input.status },
          run: (items, batchEnv) => insertMany(batchEnv, { permission: 'catalog.manage', elevated: false }, items as (typeof products.$inferInsert)[],
            (chunk) => batchEnv.store.insert(products).values(chunk).returning({ id: products.id }), { action: 'catalog.product.created', entityType: 'product', describe: (item) => ({ name: item.name, price: item.price }) }),
        },
      };
    }
    // A blank cell keeps the stored value, except Status and Urutan which have their own defaults above.
    const update: Partial<z.infer<typeof productSchema>> = {};
    if (input.name !== existing.name) update.name = input.name;
    if (input.product_type !== existing.productType) update.product_type = input.product_type;
    if (row.get('Kategori') && input.category !== (existing.category ?? undefined)) update.category = input.category;
    if (row.get('SKU') && input.sku !== (existing.sku ?? undefined)) update.sku = input.sku;
    if (row.get('Satuan') && input.unit !== existing.unit) update.unit = input.unit;
    if (input.price !== existing.price) update.price = input.price;
    if (row.get('Deskripsi') && input.description !== (existing.description ?? undefined)) update.description = input.description;
    if (input.sort_order !== existing.sortOrder && row.get('Urutan')) update.sort_order = input.sort_order;
    if (row.get('Status') && input.status !== existing.status) update.status = input.status;
    const changes = diff([['Nama', existing.name, update.name ?? existing.name], ['Tipe', existing.productType, update.product_type ?? existing.productType], ['Kategori', existing.category, update.category ?? existing.category], ['SKU', existing.sku, update.sku ?? existing.sku], ['Satuan', existing.unit, update.unit ?? existing.unit], ['Harga', idr(existing.price), idr(update.price ?? existing.price)], ['Deskripsi', existing.description, update.description ?? existing.description], ['Urutan', existing.sortOrder, update.sort_order ?? existing.sortOrder], ['Status', existing.status, update.status ?? existing.status]]);
    if (!changes.length) return { status: 'SAME', label: existing.name, key };
    return { status: 'CHANGE', label: existing.name, key, changes, write: () => env.catalog.updateProduct(env.principal, existing.id, update, env.requestId) };
  },
};

// ---- Outlet_Toko -> outlets --------------------------------------------------------------------

const outlet: SheetDef = {
  key: 'outlet', label: 'Outlet / Toko', order: 7, permission: 'catalog.manage', elevated: false,
  description: 'Daftar outlet/toko untuk lokasi jemput. Dicocokkan lewat area + nama.',
  columns: [{ name: 'Area', note: 'Kode area. Boleh kosong bila hanya ada satu area.' }, { name: 'Nama', required: true }, { name: 'Jenis_Layanan', note: 'mis. FOOD atau SHOP' }, { name: 'Alamat', required: true }, { name: 'Latitude' }, { name: 'Longitude' }, { name: 'Maps_URL' }, { name: 'Region_Ongkir' }, { name: 'Status', note: 'Aktif / Nonaktif' }],
  ignored: ['ID_Outlet_Toko', 'Nama_Normalized', 'Created_At', 'Updated_At'],
  example: [['LMG', 'Warung Bu Tini', 'FOOD', 'Jl. Veteran No. 12, Lamongan', '-7,1180', '112,4170', 'https://maps.google.com/?q=-7.118,112.417', 'Lamongan Kota', 'Aktif']],
  async plan(row, env) {
    const area = await areaOf(row, env);
    const lat = decimal(row, 'Latitude'); const lng = decimal(row, 'Longitude');
    const input = parseWith(outletCreateSchema, {
      area_id: area.id, name: row.get('Nama'), service_family: blankToUndefined(row.get('Jenis_Layanan')), address: row.get('Alamat'), region_name: blankToUndefined(row.get('Region_Ongkir')),
      ...(lat === undefined ? {} : { latitude: lat }), ...(lng === undefined ? {} : { longitude: lng }), ...(row.get('Maps_URL') ? { maps_url: row.get('Maps_URL') } : {}),
    }, { name: 'Nama', service_family: 'Jenis_Layanan', address: 'Alamat', region_name: 'Region_Ongkir', latitude: 'Latitude', longitude: 'Longitude', maps_url: 'Maps_URL' });
    const wantedStatus = status(row);
    const key = area.id + '|' + normalizeName(input.name);
    const label = area.code + ' · ' + input.name;
    const map = await env.memo('outlets', async () => new Map((await env.store.select().from(outlets).where(isNull(outlets.deletedAt))).map((item) => [item.areaId + '|' + item.nameNormalized, item])));
    const existing = map.get(key);
    if (!existing) {
      return {
        status: 'NEW', label, key, changes: created([['Alamat', input.address], ['Region ongkir', input.region_name], ['Status', wantedStatus ?? 'ACTIVE']]),
        batch: {
          key: 'outlets', item: {
            areaId: area.id, name: input.name, nameNormalized: normalizeName(input.name), serviceFamily: input.service_family ?? null, address: input.address, regionName: input.region_name ?? null,
            latitude: input.latitude === undefined ? null : input.latitude.toFixed(6), longitude: input.longitude === undefined ? null : input.longitude.toFixed(6), mapsUrl: input.maps_url ?? null, status: wantedStatus ?? 'ACTIVE',
          },
          run: (items, batchEnv) => insertMany(batchEnv, { permission: 'catalog.manage', elevated: false }, items as (typeof outlets.$inferInsert)[],
            (chunk) => batchEnv.store.insert(outlets).values(chunk).returning({ id: outlets.id }), { action: 'catalog.outlet.created', entityType: 'outlet', describe: (item) => ({ name: item.name }) }),
        },
      };
    }
    const update: Record<string, unknown> = {};
    if (input.name !== existing.name) update.name = input.name;
    if (input.address !== existing.address) update.address = input.address;
    if (row.get('Jenis_Layanan') && input.service_family !== (existing.serviceFamily ?? undefined)) update.service_family = input.service_family;
    if (row.get('Region_Ongkir') && input.region_name !== (existing.regionName ?? undefined)) update.region_name = input.region_name;
    if (lat !== undefined && lng !== undefined && (existing.latitude === null || !sameNumber(lat, Number(existing.latitude)) || !sameNumber(lng, Number(existing.longitude)))) { update.latitude = lat; update.longitude = lng; }
    if (row.get('Maps_URL') && input.maps_url !== (existing.mapsUrl ?? undefined)) update.maps_url = input.maps_url;
    if (wantedStatus !== undefined && wantedStatus !== existing.status) update.status = wantedStatus;
    const changes = diff([['Nama', existing.name, update.name ?? existing.name], ['Alamat', existing.address, update.address ?? existing.address], ['Jenis', existing.serviceFamily, update.service_family ?? existing.serviceFamily], ['Region ongkir', existing.regionName, update.region_name ?? existing.regionName], ['Koordinat', existing.latitude === null ? null : Number(existing.latitude).toFixed(6) + ', ' + Number(existing.longitude).toFixed(6), update.latitude === undefined ? (existing.latitude === null ? null : Number(existing.latitude).toFixed(6) + ', ' + Number(existing.longitude).toFixed(6)) : (update.latitude as number).toFixed(6) + ', ' + (update.longitude as number).toFixed(6)], ['Maps', existing.mapsUrl, update.maps_url ?? existing.mapsUrl], ['Status', existing.status, update.status ?? existing.status]]);
    if (!changes.length) return { status: 'SAME', label, key };
    return { status: 'CHANGE', label, key, changes, write: () => env.catalog.updateOutlet(env.principal, existing.id, update, env.requestId) };
  },
};

// ---- Loyalty_Config -> reward_rules (FREE_SHIPPING_LOYALTY) ------------------------------------

const loyalty: SheetDef = {
  key: 'loyalty', label: 'Loyalty Pelanggan (Loyalty_Config)', order: 9, permission: 'masterdata.manage', elevated: true, singleRow: true,
  description: 'Program gratis ongkir untuk pelanggan setia. Hanya satu program; bila ada beberapa baris, baris aktif terakhir yang dipakai.',
  columns: [{ name: 'Nama_Program' }, { name: 'Min_Transaksi', required: true }, { name: 'Rentang_Hari', required: true }, { name: 'Persen_Reward', required: true, note: 'Persen, 0–100' }, { name: 'Minimal_Kelipatan', note: 'Pembulatan reward (Rupiah)' }, { name: 'Status', note: 'Aktif / Nonaktif' }],
  ignored: ['ID_Config', 'No_WA_Admin', 'Template_Pesan_Klaim'],
  example: [['Gratis Ongkir Pelanggan Setia', '10', '90', '10', '1000', 'Aktif']],
  async plan(row, env) {
    const [rule] = await env.store.select().from(rewardRules).where(eq(rewardRules.code, 'FREE_SHIPPING_LOYALTY'));
    if (!rule) throw new RowError('Program loyalty belum tersedia di aplikasi');
    const input = parseWith(loyaltySchema, {
      name: row.get('Nama_Program') || rule.name, min_orders: money(row, 'Min_Transaksi', true), window_days: money(row, 'Rentang_Hari', true), reward_percent: decimal(row, 'Persen_Reward', true),
      round_to: money(row, 'Minimal_Kelipatan') ?? rule.roundTo, validity_days: rule.validityDays, status: status(row) ?? (rule.status as 'ACTIVE' | 'INACTIVE'),
    }, { name: 'Nama_Program', min_orders: 'Min_Transaksi', window_days: 'Rentang_Hari', reward_percent: 'Persen_Reward', round_to: 'Minimal_Kelipatan', status: 'Status' });
    const changes = diff([['Nama', rule.name, input.name], ['Min transaksi', rule.minOrders, input.min_orders], ['Rentang hari', rule.windowDays, input.window_days], ['Persen reward', Number(rule.rewardPercent), input.reward_percent], ['Kelipatan', rule.roundTo, input.round_to], ['Status', rule.status, input.status]]);
    if (!changes.length) return { status: 'SAME', label: input.name };
    return { status: 'CHANGE', label: input.name, changes, write: () => env.insights.setLoyalty(env.principal, input, env.requestId) };
  },
};

// ---- Driver_Rewards -> driver_reward_levels ----------------------------------------------------

const driverRewards: SheetDef = {
  key: 'driver-rewards', label: 'Reward Driver (Driver_Rewards)', order: 10, permission: 'finance.rules.manage', elevated: true,
  description: 'Level reward driver. Dicocokkan lewat nama level.',
  columns: [{ name: 'Nama_Level', required: true }, { name: 'Min_Transaksi', note: 'Jumlah order minimum' }, { name: 'Min_Total_Ongkir', note: 'Total ongkir minimum (Rupiah)' }, { name: 'Persen_Reward', required: true, note: 'Persen, 0–100' }, { name: 'Status', note: 'Aktif / Nonaktif' }],
  ignored: ['ID_Reward'],
  example: [['Level 2', '6', '0', '5', 'Aktif'], ['Level 3', '0', '150000', '8', 'Aktif']],
  async plan(row, env) {
    const levels = await env.memo('levels', () => env.store.select().from(driverRewardLevels).where(isNull(driverRewardLevels.deletedAt)));
    const name = row.get('Nama_Level');
    const existing = levels.find((item) => normalizeName(item.name) === normalizeName(name));
    const input = parseWith(rewardLevelSchema, { name, min_orders: money(row, 'Min_Transaksi') ?? 0, min_delivery_total: money(row, 'Min_Total_Ongkir') ?? 0, reward_percent: decimal(row, 'Persen_Reward', true), status: status(row) ?? (existing?.status as 'ACTIVE' | 'INACTIVE' | undefined) ?? 'ACTIVE' },
      { name: 'Nama_Level', min_orders: 'Min_Transaksi', min_delivery_total: 'Min_Total_Ongkir', reward_percent: 'Persen_Reward', status: 'Status' });
    const key = normalizeName(name);
    if (!existing) return { status: 'NEW', label: name, key, changes: created([['Min transaksi', input.min_orders], ['Min total ongkir', idr(input.min_delivery_total)], ['Persen', input.reward_percent], ['Status', input.status]]), write: () => env.finance.saveRewardLevel(env.principal, null, input, env.requestId) };
    const changes = diff([['Nama', existing.name, input.name], ['Min transaksi', existing.minOrders, input.min_orders], ['Min total ongkir', idr(existing.minDeliveryTotal), idr(input.min_delivery_total)], ['Persen', Number(existing.rewardPercent), input.reward_percent], ['Status', existing.status, input.status]]);
    if (!changes.length) return { status: 'SAME', label: name, key };
    return { status: 'CHANGE', label: name, key, changes, write: () => env.finance.saveRewardLevel(env.principal, existing.id, input, env.requestId) };
  },
};

// ---- Fin_*_Config -> driver_fee_rules ----------------------------------------------------------

type FeeInput = z.infer<typeof feeRuleSchema>;
function feeSheet(config: {
  key: string; label: string; order: number; description: string; code: 'DAILY_DUES' | 'DAILY_PENALTY' | 'BPJSTK_DAILY' | 'WEEKLY_ABSENCE_PENALTY'; columns: Column[]; example: string[][];
  read(row: Row): { amount: number; min_orders?: number; min_delivery_total?: number };
}): SheetDef {
  return {
    key: config.key, label: config.label, order: config.order, description: config.description, permission: 'finance.rules.manage', elevated: true, singleRow: true,
    columns: [...config.columns, { name: 'Status', note: 'Aktif / Nonaktif' }], ignored: ['ID_Config', 'Keterangan'], example: config.example,
    async plan(row, env) {
      const rules = await env.store.select().from(driverFeeRules);
      const current = rules.find((item) => item.code === config.code);
      if (!current) throw new RowError('Aturan ' + config.code + ' belum tersedia di aplikasi');
      const values = config.read(row);
      const wanted = status(row) ?? (current.status as 'ACTIVE' | 'INACTIVE');
      if (values.amount < 0 || values.amount > 10_000_000) throw new RowError('Nominal di luar batas (0 – 10.000.000)');
      const pairs: Change[] = [['Nominal', idr(current.amount), idr(values.amount)], ['Status', current.status, wanted]];
      if (config.code === 'DAILY_PENALTY') { pairs.push(['Min order', current.minOrders, values.min_orders], ['Min ongkir', idr(current.minDeliveryTotal ?? 0), idr(values.min_delivery_total ?? 0)]); }
      const changes = diff(pairs);
      const label = config.label;
      if (!changes.length) return { status: 'SAME', label };
      return {
        status: 'CHANGE', label, changes,
        write: async () => {
          // updateFees takes all three rules at once, so start from what is stored now.
          const stored = new Map((await env.store.select().from(driverFeeRules)).map((item) => [item.code, item]));
          const pick = (code: 'DAILY_DUES' | 'DAILY_PENALTY' | 'BPJSTK_DAILY' | 'WEEKLY_ABSENCE_PENALTY') => stored.get(code)!;
          const input: FeeInput = {
            DAILY_DUES: { amount: pick('DAILY_DUES').amount, status: pick('DAILY_DUES').status as 'ACTIVE' | 'INACTIVE' },
            DAILY_PENALTY: { amount: pick('DAILY_PENALTY').amount, status: pick('DAILY_PENALTY').status as 'ACTIVE' | 'INACTIVE', min_orders: pick('DAILY_PENALTY').minOrders ?? 0, min_delivery_total: pick('DAILY_PENALTY').minDeliveryTotal ?? 0 },
            BPJSTK_DAILY: { amount: pick('BPJSTK_DAILY').amount, status: pick('BPJSTK_DAILY').status as 'ACTIVE' | 'INACTIVE', monthly_cap: pick('BPJSTK_DAILY').monthlyCap ?? 0 },
            WEEKLY_ABSENCE_PENALTY: { amount: pick('WEEKLY_ABSENCE_PENALTY').amount, status: pick('WEEKLY_ABSENCE_PENALTY').status as 'ACTIVE' | 'INACTIVE' },
          };
          if (config.code === 'DAILY_PENALTY') input.DAILY_PENALTY = { amount: values.amount, status: wanted, min_orders: values.min_orders ?? input.DAILY_PENALTY.min_orders, min_delivery_total: values.min_delivery_total ?? input.DAILY_PENALTY.min_delivery_total };
          else if (config.code === 'BPJSTK_DAILY') input.BPJSTK_DAILY = { amount: values.amount, status: wanted, monthly_cap: input.BPJSTK_DAILY.monthly_cap };
          else input[config.code] = { amount: values.amount, status: wanted };
          feeRuleSchema.parse(input);
          await env.finance.updateFees(env.principal, input, env.requestId);
        },
      };
    },
  };
}

const finIuran = feeSheet({
  key: 'fin-iuran', label: 'Iuran Harian Driver (Fin_Iuran_Config)', order: 11, code: 'DAILY_DUES', description: 'Nominal iuran harian driver.',
  columns: [{ name: 'Nominal_Iuran', required: true, note: 'Rupiah per hari' }], example: [['5000', 'Aktif']],
  read: (row) => ({ amount: money(row, 'Nominal_Iuran', true)! }),
});
const finDenda = feeSheet({
  key: 'fin-denda', label: 'Denda Harian Driver (Fin_Denda_Config)', order: 12, code: 'DAILY_PENALTY', description: 'Denda dikenakan bila order dan omset harian di bawah target.',
  columns: [{ name: 'Min_Order', required: true, note: 'Target jumlah order' }, { name: 'Min_Ongkir', required: true, note: 'Target omset ongkir (Rupiah)' }, { name: 'Nominal_Denda', required: true }], example: [['6', '60000', '10000', 'Aktif']],
  read: (row) => ({ amount: money(row, 'Nominal_Denda', true)!, min_orders: money(row, 'Min_Order', true)!, min_delivery_total: money(row, 'Min_Ongkir', true)! }),
});
const finBpjs = feeSheet({
  key: 'fin-bpjstk', label: 'BPJS Ketenagakerjaan (Fin_BPJSTK_Config)', order: 13, code: 'BPJSTK_DAILY', description: 'Potongan BPJSTK harian untuk driver yang mengaktifkannya.',
  columns: [{ name: 'Nominal_Harian', required: true, note: 'Rupiah per hari' }], example: [['1000', 'Aktif']],
  read: (row) => ({ amount: money(row, 'Nominal_Harian', true)! }),
});
const finAbsence = feeSheet({
  key: 'fin-denda-bolos', label: 'Denda Bolos Mingguan (Fin_DendaBolos_Config)', order: 14, code: 'WEEKLY_ABSENCE_PENALTY', description: 'Denda flat per minggu untuk driver yang OFF BID lebih dari 1x dalam seminggu (Senin-Minggu).',
  columns: [{ name: 'Nominal_Denda', required: true, note: 'Rupiah per hari' }], example: [['6000', 'Aktif']],
  read: (row) => ({ amount: money(row, 'Nominal_Denda', true)! }),
});

// ---- Rating_Config -> rating_configs -----------------------------------------------------------

const rating: SheetDef = {
  key: 'rating', label: 'Rating Driver (Rating_Config)', order: 15, permission: 'masterdata.manage', elevated: true, singleRow: true,
  description: 'Periode dan bobot Rating 3 Poin. Total bobot harus 100.',
  columns: [{ name: 'Periode_Hari', required: true, note: '7 – 365' }, { name: 'Bobot_Pelanggan', required: true }, { name: 'Bobot_Performa', required: true }, { name: 'Bobot_Profesionalitas', required: true }, { name: 'Target_Hari_ON_BID', required: true }, { name: 'Target_Order', required: true }, { name: 'Status', note: 'Aktif / Nonaktif' }],
  ignored: ['ID_Config'],
  example: [['30', '40', '35', '25', '20', '150', 'Aktif']],
  async plan(row, env) {
    const [current] = await env.store.select().from(ratingConfigs).limit(1);
    const input = parseWith(ratingConfigSchema, {
      period_days: money(row, 'Periode_Hari', true), weight_customer: money(row, 'Bobot_Pelanggan', true), weight_performance: money(row, 'Bobot_Performa', true), weight_professional: money(row, 'Bobot_Profesionalitas', true),
      target_on_bid_days: money(row, 'Target_Hari_ON_BID', true), target_orders: money(row, 'Target_Order', true), status: status(row) ?? (current?.status as 'ACTIVE' | 'INACTIVE' | undefined) ?? 'ACTIVE',
    }, { period_days: 'Periode_Hari', weight_customer: 'Bobot_Pelanggan', weight_performance: 'Bobot_Performa', weight_professional: 'Bobot_Profesionalitas', target_on_bid_days: 'Target_Hari_ON_BID', target_orders: 'Target_Order', status: 'Status' });
    const total = input.weight_customer + input.weight_performance + input.weight_professional;
    if (Math.abs(total - 100) > 1) throw new RowError('Total bobot harus 100 (sekarang ' + total + ')');
    const label = 'Rating ' + input.period_days + ' hari';
    if (!current) return { status: 'NEW', label, changes: created([['Bobot', input.weight_customer + '/' + input.weight_performance + '/' + input.weight_professional]]), write: () => env.insights.setConfig(env.principal, input, env.requestId) };
    const changes = diff([['Periode (hari)', current.periodDays, input.period_days], ['Bobot pelanggan', current.weightCustomer, input.weight_customer], ['Bobot performa', current.weightPerformance, input.weight_performance], ['Bobot profesional', current.weightProfessional, input.weight_professional], ['Target hari ON BID', current.targetOnBidDays, input.target_on_bid_days], ['Target order', current.targetOrders, input.target_orders], ['Status', current.status, input.status]]);
    if (!changes.length) return { status: 'SAME', label };
    return { status: 'CHANGE', label, changes, write: () => env.insights.setConfig(env.principal, input, env.requestId) };
  },
};


// ---- Driver (ID Driver & tanggal bergabung) -> drivers ------------------------------------------

/** "2026-10-05", "05/10/2026" and "5-10-2026 14:30" (day first, the way Indonesian Excel shows it) are read as Asia/Jakarta time. */
export function parseDateTimeWib(raw: string): Date | null {
  const text = raw.trim();
  let year: number; let month: number; let day: number; let rest: string;
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T]+(.*))?$/.exec(text);
  if (match) { year = Number(match[1]); month = Number(match[2]); day = Number(match[3]); rest = match[4] ?? ''; }
  else {
    match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T]+(.*))?$/.exec(text);
    if (!match) return null;
    day = Number(match[1]); month = Number(match[2]); year = Number(match[3]); rest = match[4] ?? '';
  }
  let hour = 0; let minute = 0; let second = 0;
  if (rest) {
    const time = /^(\d{1,2})[:.](\d{2})(?::(\d{2}))?$/.exec(rest.trim());
    if (!time) return null;
    hour = Number(time[1]); minute = Number(time[2]); second = Number(time[3] ?? 0);
  }
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const date = new Date(Date.UTC(year, month - 1, day, hour - 7, minute, second));
  const check = new Date(date.getTime() + 7 * 3_600_000);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return date;
}
const dateText = (value: Date | null): string => {
  if (!value) return '';
  const wib = new Date(value.getTime() + 7 * 3_600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return wib.getUTCFullYear() + '-' + pad(wib.getUTCMonth() + 1) + '-' + pad(wib.getUTCDate()) + ' ' + pad(wib.getUTCHours()) + ':' + pad(wib.getUTCMinutes());
};
const dateColumn = (row: Row, column: string, required = false): Date | undefined => {
  const raw = row.get(column);
  if (!raw) { if (required) throw new RowError(column + ' wajib diisi'); return undefined; }
  const value = parseDateTimeWib(raw);
  if (!value) throw new RowError(column + ' "' + raw + '" bukan tanggal yang valid (contoh 2026-10-05 atau 05/10/2026 14:30)');
  return value;
};

const STATUS_TEXT: Record<string, string> = { ACTIVE: 'Aktif', TRAINING: 'Pelatihan', INACTIVE: 'Resign', SUSPENDED: 'Ditangguhkan', BLACKLISTED: 'Blacklist' };

/** Values (ID Driver, Nama Stay, WhatsApp) that rows of one file ask for: two rows may not want the same one, whether they rename a driver or add a resigned one. */
async function claimValue(env: Env, kind: 'code' | 'stay' | 'whatsapp', value: string, line: number, label: string): Promise<void> {
  const claims = await env.memo('driver-claims', async () => ({ code: new Map<string, number>(), stay: new Map<string, number>(), whatsapp: new Map<string, number>() }));
  const first = claims[kind].get(value.toLowerCase());
  if (first !== undefined) throw new RowError(label + ' "' + value + '" sama dengan baris ' + first + '. Satu nilai hanya boleh dipakai satu driver.');
  claims[kind].set(value.toLowerCase(), line);
}

/** A driver that is not in the app yet: only accepted as a resigned driver, so old orders keep a real owner without giving anyone a login. */
async function planResigned(row: Row, env: Env, map: Map<string, typeof drivers.$inferSelect>, code: string): Promise<Outcome> {
  const status = row.get('Status').trim().toLowerCase();
  if (!['resign', 'nonaktif', 'inactive'].includes(status)) throw new RowError('ID Driver "' + code + '" tidak ditemukan di aplikasi. Untuk menambahkan driver yang sudah resign, isi Status dengan Resign.');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,31}$/.test(code)) throw new RowError('ID_Driver "' + code + '" tidak valid (2-32 karakter huruf, angka, titik, minus atau garis bawah, tanpa spasi)');
  if (row.get('ID_Driver_Baru')) throw new RowError('ID_Driver_Baru dikosongkan untuk driver baru; tulis ID yang diinginkan langsung di ID_Driver.');
  const name = row.get('Nama_Driver'); if (!name) throw new RowError('Nama_Driver wajib diisi untuk driver baru');
  const rawWa = row.get('WhatsApp'); if (!rawWa) throw new RowError('WhatsApp wajib diisi untuk driver baru');
  const whatsapp = normalizeWhatsapp(rawWa);
  if (!/^\+[1-9]\d{7,14}$/.test(whatsapp)) throw new RowError('WhatsApp "' + rawWa + '" bukan nomor yang valid (contoh 081234567890)');
  const stay = row.get('Nama_Stay');
  if (stay && !/^[A-Za-z0-9_.]{3,30}$/.test(stay)) throw new RowError('Nama_Stay "' + stay + '" tidak valid (3-30 karakter: huruf, angka, titik, atau garis bawah, tanpa spasi)');
  const joined = dateColumn(row, 'Tanggal_Bergabung');
  const area = await areaOf(row, env);
  const used = await env.memo('new-driver-whatsapp', async () => ({
    existingWhatsapp: new Set((await env.store.select({ whatsapp: users.whatsappNumber }).from(users).where(isNull(users.deletedAt))).map((item) => item.whatsapp)) }));
  if (used.existingWhatsapp.has(whatsapp)) throw new RowError('WhatsApp ' + whatsapp + ' sudah terdaftar di aplikasi sebagai pengguna lain.');
  if (stay && [...map.values()].some((item) => (item.username ?? '').toLowerCase() === stay.toLowerCase())) throw new RowError('Nama_Stay "' + stay + '" sudah dipakai driver lain.');
  await claimValue(env, 'whatsapp', whatsapp, row.line, 'WhatsApp');
  await claimValue(env, 'code', code, row.line, 'ID_Driver');
  if (stay) await claimValue(env, 'stay', stay, row.line, 'Nama_Stay');
  return {
    status: 'NEW', label: code + ' · ' + name, key: 'new:' + code.toLowerCase(),
    changes: created([['Driver baru (Resign, tanpa login)', name], ['WhatsApp', whatsapp], ['Area', area.code], ['Nama Stay', stay], ['Bergabung', joined ? dateText(joined).slice(0, 10) : undefined]]),
    write: async () => {
      await authorize(env.store, env.principal.userId, env.principal.sessionId, 'owner.users.manage', true);
      const [user] = await env.store.insert(users).values({ userType: 'DRIVER', displayName: name, whatsappNumber: whatsapp, status: 'INACTIVE' }).returning({ id: users.id });
      const [made] = await env.store.insert(drivers).values({ userId: user!.id, driverCode: code, username: stay || null, areaId: area.id, status: 'INACTIVE', verificationStatus: 'VERIFIED', bidStatus: 'OFF_BID', balanceAmount: 0, ...(joined ? { joinedAt: joined } : {}) }).returning({ id: drivers.id });
      await writeAuditBatch(env.store, [{ correlationId: env.requestId, actorId: env.principal.userId ?? null, action: 'driver.import.created_resigned', entityType: 'driver', entityId: made!.id, after: { driver_code: code, name, status: 'INACTIVE' } }]);
    },
  };
}

const driverSheet: SheetDef = {
  key: 'driver', label: 'Driver (ID Driver & Tanggal Bergabung)', order: 16, permission: 'owner.users.manage', elevated: true,
  description: 'Hanya Owner. Mengganti ID Driver, Nama Stay, dan tanggal bergabung driver yang sudah ada, serta menambahkan driver yang sudah resign (baris dengan ID_Driver baru dan Status Resign) supaya order lamanya bisa diimpor. Driver resign dibuat Nonaktif tanpa akses login dan saldo 0. Baris dicocokkan lewat ID_Driver saat ini; unduh data saat ini lalu isi kolom ID_Driver_Baru dan/atau Tanggal_Bergabung. Saldo tidak berubah.',
  columns: [{ name: 'ID_Driver', required: true, note: 'ID Driver yang berlaku sekarang (jangan diubah di kolom ini)' }, { name: 'Nama_Driver', note: 'Hanya pengingat, tidak diimpor' }, { name: 'Status', note: 'Pengingat untuk driver yang sudah ada (tidak diubah lewat impor). Untuk driver BARU isi Resign.' }, { name: 'WhatsApp', note: 'Wajib hanya untuk driver baru (resign)' }, { name: 'Area', note: 'Kode area; hanya untuk driver baru. Kosong bila hanya ada satu area.' }, { name: 'Nama_Stay', note: 'Nama panggilan di peta sekaligus username login (3-30: huruf, angka, titik, garis bawah). Diisi nama saat ini; ubah bila perlu.' }, { name: 'ID_Driver_Baru', note: 'Kosongkan bila ID tidak diganti' }, { name: 'Tanggal_Bergabung', note: 'Contoh 2026-03-15 atau 15/03/2026. Kosongkan bila tidak diubah.' }],
  ignored: [],
  example: [['DRV-001', 'Budi Santoso', 'Aktif', '', '', 'Budi', 'DRV-0123', '2025-08-20'], ['LAMA-DRV-09', 'Andi Resign', 'Resign', '081298765432', 'LMG', 'Andi', '', '2025-01-10']],
  async currentRows(env) {
    const rows = await env.store.select({ code: drivers.driverCode, name: users.displayName, stay: drivers.username, status: drivers.status, whatsapp: users.whatsappNumber, joinedAt: drivers.joinedAt }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(isNull(drivers.deletedAt)).orderBy(drivers.driverCode);
    return rows.map((row) => [row.code, row.name, STATUS_TEXT[row.status] ?? row.status, row.whatsapp, '', row.stay ?? '', '', dateText(row.joinedAt).slice(0, 10)]);
  },
  async plan(row, env) {
    const current = row.get('ID_Driver');
    if (!current) throw new RowError('ID_Driver wajib diisi');
    const map = await env.memo('drivers-by-code', async () => new Map((await env.store.select().from(drivers).where(isNull(drivers.deletedAt))).map((item) => [item.driverCode.toLowerCase(), item])));
    const existing = map.get(current.toLowerCase());
    if (!existing) return planResigned(row, env, map, current);
    const statusRaw = row.get('Status');
    if (statusRaw && statusRaw.trim().toLowerCase() !== (STATUS_TEXT[existing.status] ?? existing.status).toLowerCase() && statusRaw.trim().toLowerCase() !== existing.status.toLowerCase()) throw new RowError('Status driver yang sudah ada (' + (STATUS_TEXT[existing.status] ?? existing.status) + ') tidak diubah lewat impor. Kembalikan nilai Status seperti di template.');
    const newCode = row.get('ID_Driver_Baru');
    const joined = dateColumn(row, 'Tanggal_Bergabung');
    if (newCode && !/^[A-Za-z0-9][A-Za-z0-9._-]{1,31}$/.test(newCode)) throw new RowError('ID_Driver_Baru "' + newCode + '" tidak valid (2-32 karakter huruf, angka, titik, minus atau garis bawah, tanpa spasi)');
    const codeChanges = !!newCode && newCode !== existing.driverCode;
    if (codeChanges) {
      const clash = map.get(newCode.toLowerCase());
      if (clash && clash.id !== existing.id) throw new RowError('ID_Driver_Baru "' + newCode + '" sudah dipakai driver ' + clash.driverCode + ' yang ada di aplikasi. Untuk menukar dua ID, ubah salah satunya ke ID sementara dulu.');
      await claimValue(env, 'code', newCode, row.line, 'ID_Driver_Baru');
    }
    const joinedChanges = joined !== undefined && joined.getTime() !== existing.joinedAt.getTime();
    const stay = row.get('Nama_Stay');
    if (stay && !/^[A-Za-z0-9_.]{3,30}$/.test(stay)) throw new RowError('Nama_Stay "' + stay + '" tidak valid (3-30 karakter: huruf, angka, titik, atau garis bawah, tanpa spasi)');
    const stayChanges = !!stay && stay !== (existing.username ?? '');
    if (stayChanges) {
      const holder = [...map.values()].find((item) => item.id !== existing.id && (item.username ?? '').toLowerCase() === stay.toLowerCase());
      if (holder) throw new RowError('Nama_Stay "' + stay + '" sudah dipakai driver ' + holder.driverCode + '.');
      await claimValue(env, 'stay', stay, row.line, 'Nama_Stay');
    }
    const label = existing.driverCode + (codeChanges ? ' → ' + newCode : '');
    const key = existing.id;
    if (!codeChanges && !joinedChanges && !stayChanges) return { status: 'SAME', label, key };
    const changes = diff([['ID Driver', existing.driverCode, codeChanges ? newCode : existing.driverCode], ['Nama Stay', existing.username, stayChanges ? stay : existing.username], ['Tanggal bergabung', dateText(existing.joinedAt), joinedChanges ? dateText(joined!) : dateText(existing.joinedAt)]]);
    return {
      status: 'CHANGE', label, key, changes,
      batch: {
        key: 'drivers-update', item: { id: existing.id, before: { code: existing.driverCode, joined: existing.joinedAt }, code: codeChanges ? newCode : undefined, joined: joinedChanges ? joined : undefined, stay: stayChanges ? stay : undefined, beforeStay: existing.username },
        run: (items, batchEnv) => updateMany(batchEnv, { permission: 'owner.users.manage', elevated: true }, items as { id: string; before: { code: string; joined: Date }; code?: string; joined?: Date; stay?: string; beforeStay: string | null }[], async (chunk) => {
          for (const item of chunk) {
            const set: Partial<typeof drivers.$inferInsert> = { updatedAt: new Date() };
            if (item.code) set.driverCode = item.code;
            if (item.joined) set.joinedAt = item.joined;
            if (item.stay) set.username = item.stay;
            await batchEnv.store.update(drivers).set(set).where(eq(drivers.id, item.id));
          }
        }, { action: 'driver.import.updated', entityType: 'driver', before: (item) => ({ driver_code: item.before.code, joined_at: item.before.joined, username: item.beforeStay }), after: (item) => ({ driver_code: item.code ?? item.before.code, joined_at: item.joined ?? item.before.joined, username: item.stay ?? item.beforeStay }) }),
      },
    };
  },
};

// ---- Order (arsip historis) -> orders ----------------------------------------------------------

const orderSheet: SheetDef = {
  key: 'order', label: 'Order Historis (arsip)', order: 17, permission: 'owner.users.manage', elevated: true,
  description: 'Hanya Owner. Memasukkan order lama sebagai arsip: tampil di daftar order dan laporan (jumlah order, omset, komisi), tetapi TIDAK mengubah saldo driver, buku kas, atau Klaim TF. Order selesai dihitung ke progres Gratis Ongkir pelanggan lewat nomor WhatsApp. Order yang Kode_Order-nya sudah ada dilewati.',
  columns: [
    { name: 'Kode_Order', required: true, note: 'Harus unik, mis. kode dari data lama' }, { name: 'Tanggal_Order', required: true, note: 'Contoh 2026-10-05 14:30 atau 05/10/2026 14:30 (WIB)' }, { name: 'Tanggal_Selesai', note: 'Waktu selesai/batal. Kosong = sama dengan Tanggal_Order' },
    { name: 'Status', required: true, note: 'Selesai / Batal' }, { name: 'ID_Driver', required: true, note: 'ID Driver di aplikasi ini (kosongkan hanya untuk order batal tanpa driver)' }, { name: 'ID_Driver_Boncengan', note: 'Opsional, driver kedua' }, { name: 'Persen_Driver_Utama', note: 'Wajib bila ada boncengan, 1-99 (mis. 60)' },
    { name: 'Nama_Pelanggan', required: true }, { name: 'WhatsApp', required: true, note: 'Pemilik order pelanggan ditentukan dari nomor ini' }, { name: 'Layanan', required: true, note: 'Kode atau nama layanan yang ada di Master Data' }, { name: 'Area', note: 'Kode area. Boleh kosong bila hanya ada satu area.' },
    { name: 'Metode_Bayar', note: 'Tunai / Transfer / QRIS. Kosong = Tunai' }, { name: 'Lokasi_Jemput' }, { name: 'Lokasi_Tujuan' }, { name: 'Keterangan', note: 'Barang/pesanan/catatan' },
    { name: 'Subtotal', note: 'Harga barang. Kosong = 0' }, { name: 'Ongkir', required: true }, { name: 'Biaya_Tambahan', note: 'Kosong = 0' }, { name: 'Diskon', note: 'Kosong = 0' }, { name: 'Total', note: 'Opsional; bila diisi harus = Subtotal + Ongkir + Biaya_Tambahan - Diskon' },
    { name: 'Persen_Komisi', note: 'Kosong = 0' }, { name: 'Komisi', note: 'Kosong = Ongkir x Persen_Komisi, dibulatkan' },
  ],
  ignored: [],
  example: [['LAMA-0001', '2026-10-05 14:30', '2026-10-05 15:10', 'Selesai', 'DRV-001', '', '', 'Budi Santoso', '081234567890', 'Ed Food', 'LMG', 'Tunai', 'Warung Bu Tini, Jl. Veteran 12', 'Jl. Sunan Giri No. 3', 'Nasi goreng 2', '36000', '8000', '0', '0', '44000', '20', '1600']],
  async plan(row, env) {
    const code = row.get('Kode_Order');
    if (!code) throw new RowError('Kode_Order wajib diisi');
    if (code.length > 40) throw new RowError('Kode_Order terlalu panjang (maks 40 karakter)');
    const wanted = row.get('Status').trim().toLowerCase();
    const orderStatus = ['selesai', 'completed', 'complete'].includes(wanted) ? 'COMPLETED' : ['batal', 'dibatalkan', 'cancelled', 'canceled'].includes(wanted) ? 'CANCELLED' : null;
    if (!orderStatus) throw new RowError('Status "' + row.get('Status') + '" tidak dikenal (gunakan Selesai atau Batal)');
    const createdAt = dateColumn(row, 'Tanggal_Order', true)!;
    const endedAt = dateColumn(row, 'Tanggal_Selesai') ?? createdAt;
    if (endedAt.getTime() < createdAt.getTime()) throw new RowError('Tanggal_Selesai tidak boleh lebih awal dari Tanggal_Order');
    if (createdAt.getTime() > Date.now() || endedAt.getTime() > Date.now()) throw new RowError('Tanggal order tidak boleh di masa depan');
    const name = row.get('Nama_Pelanggan'); if (!name) throw new RowError('Nama_Pelanggan wajib diisi');
    const rawWa = row.get('WhatsApp'); if (!rawWa) throw new RowError('WhatsApp wajib diisi');
    const whatsapp = normalizeWhatsapp(rawWa);
    if (!/^\+[1-9]\d{7,14}$/.test(whatsapp)) throw new RowError('WhatsApp "' + rawWa + '" bukan nomor yang valid (contoh 081234567890)');

    const driverMap = await env.memo('drivers-by-code', async () => new Map((await env.store.select().from(drivers).where(isNull(drivers.deletedAt))).map((item) => [item.driverCode.toLowerCase(), item])));
    const findDriver = (column: string, raw: string) => { const found = driverMap.get(raw.toLowerCase()); if (!found) throw new RowError(column + ' "' + raw + '" tidak ditemukan. Cocokkan dengan ID Driver di aplikasi (unduh template Driver).'); return found; };
    const driverRaw = row.get('ID_Driver');
    if (!driverRaw && orderStatus === 'COMPLETED') throw new RowError('ID_Driver wajib diisi untuk order selesai');
    const driver = driverRaw ? findDriver('ID_Driver', driverRaw) : undefined;
    const partnerRaw = row.get('ID_Driver_Boncengan');
    const partner = partnerRaw ? findDriver('ID_Driver_Boncengan', partnerRaw) : undefined;
    let mainPercent: number | undefined;
    if (partner) {
      if (!driver || partner.id === driver.id) throw new RowError('ID_Driver_Boncengan harus driver lain dari ID_Driver');
      mainPercent = money(row, 'Persen_Driver_Utama', true)!;
      if (mainPercent < 1 || mainPercent > 99) throw new RowError('Persen_Driver_Utama harus antara 1 dan 99');
    }

    const services = await env.memo('services', () => env.store.select().from(serviceTypes));
    const serviceRaw = row.get('Layanan'); if (!serviceRaw) throw new RowError('Layanan wajib diisi');
    const service = services.find((item) => item.code.toLowerCase() === serviceRaw.toLowerCase() || normalizeName(item.name) === normalizeName(serviceRaw));
    if (!service) throw new RowError('Layanan "' + serviceRaw + '" tidak ditemukan. Tersedia: ' + services.map((item) => item.code).join(', '));
    const area = await areaOf(row, env);

    const methodRaw = row.get('Metode_Bayar').trim().toLowerCase();
    const paymentMethod = !methodRaw || ['tunai', 'cash', 'cod', 'cash_cod'].includes(methodRaw) ? 'CASH_COD' : ['transfer', 'tf', 'bank_transfer', 'bank transfer'].includes(methodRaw) ? 'BANK_TRANSFER' : methodRaw === 'qris' ? 'QRIS' : null;
    if (!paymentMethod) throw new RowError('Metode_Bayar "' + row.get('Metode_Bayar') + '" tidak dikenal (Tunai / Transfer / QRIS)');

    const subtotal = money(row, 'Subtotal') ?? 0; const delivery = money(row, 'Ongkir', true)!; const extra = money(row, 'Biaya_Tambahan') ?? 0; const discount = money(row, 'Diskon') ?? 0;
    if ([subtotal, delivery, extra, discount].some((value) => value < 0)) throw new RowError('Nominal tidak boleh negatif');
    const total = subtotal + delivery + extra - discount;
    const givenTotal = money(row, 'Total');
    if (givenTotal !== undefined && givenTotal !== total) throw new RowError('Total ' + idr(givenTotal) + ' tidak sama dengan Subtotal + Ongkir + Biaya_Tambahan - Diskon = ' + idr(total));
    if (total < 0) throw new RowError('Diskon lebih besar dari tagihan');
    const percent = decimal(row, 'Persen_Komisi') ?? 0;
    if (percent < 0 || percent > 100) throw new RowError('Persen_Komisi harus antara 0 dan 100');
    const commission = money(row, 'Komisi') ?? Math.round((delivery * percent) / 100);
    if (commission < 0) throw new RowError('Komisi tidak boleh negatif');

    const existingCodes = await env.memo('order-codes', async () => new Set((await env.store.select({ code: orders.orderCode }).from(orders)).map((item) => item.code.toLowerCase())));
    const label = code + ' · ' + name;
    if (existingCodes.has(code.toLowerCase())) return { status: 'SKIP', label, key: code.toLowerCase(), message: 'Kode_Order sudah ada di aplikasi, dilewati.' };

    const customerMap = await env.memo('customers-by-wa', async () => new Map((await env.store.select({ id: customers.id, whatsapp: customers.whatsappNumber }).from(customers).where(isNull(customers.deletedAt))).map((item) => [item.whatsapp, item.id])));
    const newCustomer = !customerMap.has(whatsapp);
    const changes = created([['Status', orderStatus === 'COMPLETED' ? 'Selesai' : 'Batal'], ['Driver', driver?.driverCode], ['Boncengan', partner?.driverCode], ['Pelanggan', name + ' (' + whatsapp + ')' + (newCustomer ? ' — pelanggan baru' : '')], ['Layanan', service.code], ['Total', idr(total)], ['Komisi', idr(commission)], ['Tanggal', dateText(createdAt)]]);
    return {
      status: 'NEW', label, key: code.toLowerCase(), changes,
      write: async () => {
        let customerId = customerMap.get(whatsapp);
        if (!customerId) {
          const [made] = await env.store.insert(customers).values({ whatsappNumber: whatsapp, name, guestSince: createdAt }).returning({ id: customers.id });
          customerId = made!.id; customerMap.set(whatsapp, customerId);
        }
        const actorId = env.actorUserId ?? (await authorize(env.store, env.principal.userId, env.principal.sessionId, 'owner.users.manage', true)).user.id;
        const text = (column: string) => blankToUndefined(row.get(column));
        const [order] = await env.store.insert(orders).values({
          orderCode: code, serviceTypeId: service.id, customerId, areaId: area.id, source: 'ADMIN_INPUT', status: orderStatus, paymentMethod, paymentStatus: orderStatus === 'COMPLETED' ? 'VERIFIED' : 'PENDING',
          assignedDriverId: driver?.id ?? null, boncenganDriverId: partner?.id ?? null, boncenganMainPercent: mainPercent ?? null,
          customerNameSnapshot: name, customerWhatsappSnapshot: whatsapp,
          pickupSnapshot: { service_code: service.code, address: text('Lokasi_Jemput') ?? '' }, destinationSnapshot: { address: text('Lokasi_Tujuan') ?? '' },
          itemDescription: text('Keterangan') ?? null, notes: 'Diimpor sebagai arsip order historis.',
          subtotalAmount: subtotal, deliveryFeeAmount: delivery, additionalChargeAmount: extra, promoDiscountAmount: discount, rewardDiscountAmount: 0, totalAmount: total,
          commissionPercent: String(percent), commissionAmount: commission,
          pricingSnapshot: { imported: true, service: { code: service.code, name: service.name } },
          completedAt: orderStatus === 'COMPLETED' ? endedAt : null, cancelledAt: orderStatus === 'CANCELLED' ? endedAt : null, createdAt, updatedAt: endedAt,
        }).returning({ id: orders.id });
        await env.store.insert(orderEvents).values({ orderId: order!.id, eventType: 'order.imported', fromStatus: null, toStatus: orderStatus, actorType: 'ADMIN', actorId, source: 'IMPORT', occurredAt: endedAt, metadata: { order_code: code, archive: true, no_ledger: true } });
        existingCodes.add(code.toLowerCase());
      },
    };
  },
};

export const SHEETS: SheetDef[] = [layanan, biaya, rates, chargeRules, systemConfig, outlet, produk, loyalty, driverRewards, finIuran, finDenda, finBpjs, finAbsence, rating, charge, driverSheet, orderSheet].sort((a, b) => a.order - b.order);
export const sheetByKey = (key: string): SheetDef | undefined => SHEETS.find((item) => item.key === key);
export { headerKey };
