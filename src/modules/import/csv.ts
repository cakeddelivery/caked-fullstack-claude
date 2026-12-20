/** Small CSV reader for the bulk-import feature. Handles quotes, CRLF, a UTF-8 BOM, and the semicolon separator Indonesian Excel writes. */
import { AppError } from '../../shared/errors.js';

export const MAX_IMPORT_ROWS = 5000;

export type CsvRow = { line: number; cells: string[] };
export type CsvTable = { headers: string[]; rows: CsvRow[] };

/** Lower-cases and strips everything but letters and digits so "Min Ongkir", "min_ongkir" and "MIN-ONGKIR" match. */
export const headerKey = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, '');

function detectDelimiter(firstLine: string): string {
  let commas = 0; let semicolons = 0; let tabs = 0; let quoted = false;
  for (const char of firstLine) {
    if (char === '"') quoted = !quoted;
    else if (!quoted) { if (char === ',') commas += 1; else if (char === ';') semicolons += 1; else if (char === '\t') tabs += 1; }
  }
  if (semicolons > commas && semicolons >= tabs) return ';';
  if (tabs > commas) return '\t';
  return ',';
}

/** `maxRows` hanya dinaikkan oleh skrip server (Order Historis besar); unggahan web tetap dibatasi MAX_IMPORT_ROWS. */
export function parseCsv(input: string, maxRows: number = MAX_IMPORT_ROWS): CsvTable {
  const text = input.replace(/^﻿/, '');
  if (!text.trim()) throw new AppError(400, 'IMPORT_EMPTY', 'File kosong. Unduh template dan isi barisnya.');
  const firstLine = text.split(/\r\n|\n|\r/, 1)[0] ?? '';
  const delimiter = detectDelimiter(firstLine);

  const records: CsvRow[] = [];
  let cells: string[] = []; let cell = ''; let quoted = false; let line = 1; let recordLine = 1;
  const endCell = () => { cells.push(cell); cell = ''; };
  const endRecord = () => {
    endCell();
    // Excel and Sheets often export thousands of empty rows made only of separators (",,,"): they carry no data and must not count.
    if (cells.some((value) => value.trim() !== '')) records.push({ line: recordLine, cells });
    cells = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { cell += '"'; index += 1; } else quoted = false;
      } else { if (char === '\n') line += 1; cell += char; }
      continue;
    }
    if (char === '"' && cell === '') { quoted = true; continue; }
    if (char === delimiter) { endCell(); continue; }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      endRecord(); line += 1; recordLine = line;
      continue;
    }
    cell += char;
  }
  if (quoted) throw new AppError(400, 'IMPORT_MALFORMED', 'Tanda kutip pada file tidak berpasangan. Periksa kembali file CSV.');
  if (cell !== '' || cells.length > 0) endRecord();

  const [headerRow, ...body] = records;
  if (!headerRow) throw new AppError(400, 'IMPORT_EMPTY', 'File kosong. Unduh template dan isi barisnya.');
  const headers = headerRow.cells.map((value) => value.trim());
  if (headers.every((value) => value === '')) throw new AppError(400, 'IMPORT_MALFORMED', 'Baris judul kolom tidak ditemukan.');
  if (body.length > maxRows) throw new AppError(413, 'IMPORT_TOO_LARGE', 'Maksimal ' + maxRows + ' baris per file. Pecah file menjadi beberapa bagian.');
  return { headers, rows: body.map((row) => ({ line: row.line, cells: row.cells.map((value) => value.trim()) })) };
}

/**
 * Reads numbers the way people type them in Indonesia.
 * "money": "Rp 14.000", "14,000" and "14000.00" are all 14000.
 * "decimal": "0,3", "0.3", "-7,3" and "112.7521" keep their fraction.
 */
export function parseNumber(raw: string, kind: 'money' | 'decimal'): number | null {
  let value = raw.trim().replace(/^rp\.?\s*/i, '').replace(/\s+/g, '');
  if (!value) return null;
  const negative = value.startsWith('-');
  if (negative || value.startsWith('+')) value = value.slice(1);
  if (!/^[0-9.,]+$/.test(value)) return null;
  const lastDot = value.lastIndexOf('.'); const lastComma = value.lastIndexOf(',');
  let normalized: string;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalAt = Math.max(lastDot, lastComma);
    normalized = value.slice(0, decimalAt).replace(/[.,]/g, '') + '.' + value.slice(decimalAt + 1);
  } else if (lastDot >= 0 || lastComma >= 0) {
    const separator = lastDot >= 0 ? '.' : ',';
    const parts = value.split(separator);
    const tail = parts[parts.length - 1]!;
    if (parts.length > 2) normalized = parts.join('');
    else if (kind === 'decimal') normalized = parts[0] + '.' + tail;
    else normalized = tail.length === 3 ? parts.join('') : parts[0] + '.' + tail;
  } else normalized = value;
  const number = Number(normalized);
  if (!Number.isFinite(number)) return null;
  return negative ? -number : number;
}

/** Legacy sheets write "Aktif" / "Nonaktif"; the new system stores ACTIVE / INACTIVE. Blank means "leave as is". */
export function parseStatus(raw: string): 'ACTIVE' | 'INACTIVE' | null | undefined {
  const value = raw.trim().toLowerCase();
  if (!value) return undefined;
  if (['aktif', 'active', 'ya', 'yes', 'true', '1', 'on'].includes(value)) return 'ACTIVE';
  if (['nonaktif', 'non-aktif', 'non aktif', 'tidak aktif', 'inactive', 'tidak', 'no', 'false', '0', 'off'].includes(value)) return 'INACTIVE';
  return null;
}

/** "7:05", "07.05" and "07:05:00" all become "07:05". */
export function parseClock(raw: string): string | null {
  const match = /^(\d{1,2})[:.](\d{2})(?::\d{2})?$/.exec(raw.trim());
  if (!match) return null;
  const hour = Number(match[1]); const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
}

/** Builds a CSV document (BOM included so Excel opens it as UTF-8). */
export function toCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const quote = (value: string) => (/[",;\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value);
  return '﻿' + [headers, ...rows].map((row) => row.map(quote).join(',')).join('\r\n') + '\r\n';
}
