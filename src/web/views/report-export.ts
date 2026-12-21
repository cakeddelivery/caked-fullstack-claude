import { downloadFile, get } from '../ui/api.js';
import { button, withBusy, toast } from '../ui/components.js';
import { h } from '../ui/dom.js';

/** Mirrors ReportDocument in src/modules/reports/document.ts (the server composes it; this side only draws it). */
export type ReportDoc = {
  type: string; title: string; period: string; generated_at: string;
  company: { name: string; address: string | null; phone: string | null; logo_url: string | null };
  tables: { title: string; columns: { label: string; kind: 'text' | 'idr' | 'count' }[]; rows: { cells: (string | number)[]; strong?: boolean }[] }[];
};

const BRAND = '#6834a6';
const BRAND_SOFT = '#f1ebf9';
const INK = '#1d1630';
const MUTED = '#6b6480';
const LINE = '#e6e2ee';
const FONT = '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif';

const idr = (value: number): string => (value < 0 ? '-' : '') + 'Rp ' + Math.abs(value).toLocaleString('id-ID');
const cellText = (value: string | number, kind: 'text' | 'idr' | 'count'): string => (typeof value === 'number' ? (kind === 'idr' ? idr(value) : value.toLocaleString('id-ID')) : value);
const today = (): string => new Date().toISOString().slice(0, 10);

function loadLogo(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

/**
 * Draws the report as a JPG: kop surat (logo, company name, address, phone) at the top, then the title and period,
 * then each table. White background and dark text so it prints and shares cleanly.
 */
export async function reportJpg(doc: ReportDoc): Promise<Blob> {
  const width = 1000; const pad = 48; const scale = 2; const row = 32;
  const logo = doc.company.logo_url ? await loadLogo(doc.company.logo_url) : null;
  const headerHeight = 178;
  const tablesHeight = doc.tables.reduce((sum, table) => sum + 40 + 34 + table.rows.length * row + 28, 0);
  const height = pad + headerHeight + tablesHeight + 56;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Gambar Tidak Dapat Dibuat Di Perangkat Ini.');
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Kop surat, same content as the invoice letterhead.
  let x = pad;
  if (logo) { ctx.drawImage(logo, pad, pad, 72, 72); x = pad + 88; }
  ctx.fillStyle = BRAND;
  ctx.font = '700 22px ' + FONT;
  ctx.fillText(doc.company.name, x, pad + 26);
  ctx.fillStyle = MUTED;
  ctx.font = '400 13px ' + FONT;
  if (doc.company.address) ctx.fillText(doc.company.address, x, pad + 48);
  if (doc.company.phone) ctx.fillText('Telp/WA: ' + doc.company.phone, x, pad + 68);
  ctx.fillStyle = BRAND;
  ctx.fillRect(pad, pad + 96, width - pad * 2, 3);

  ctx.fillStyle = INK;
  ctx.font = '700 18px ' + FONT;
  ctx.fillText(doc.title, pad, pad + 130);
  ctx.fillStyle = MUTED;
  ctx.font = '400 12px ' + FONT;
  ctx.fillText(doc.period, pad, pad + 150);
  ctx.textAlign = 'right';
  ctx.fillText('Dibuat ' + doc.generated_at, width - pad, pad + 150);
  ctx.textAlign = 'left';

  let y = pad + headerHeight;
  const tableWidth = width - pad * 2;
  for (const table of doc.tables) {
    ctx.fillStyle = INK;
    ctx.font = '700 14px ' + FONT;
    ctx.fillText(table.title, pad, y + 14);
    y += 40;
    // Column widths: with up to three columns the first (label) column takes 60% and the rest share what is left. A two-column table whose
    // second column is text (e.g. instructions) gives the text most of the width; four or more columns (Rekap Pajak) share the width evenly after a narrow first column.
    const count = table.columns.length;
    const textSecond = count === 2 && table.columns[1]?.kind === 'text';
    const firstWidth = tableWidth * (textSecond ? 0.2 : count >= 4 ? (count >= 6 ? 0.14 : 0.2) : 0.6);
    const restWidth = (tableWidth - firstWidth) / Math.max(1, count - 1);
    const columnX = (index: number) => pad + (index === 0 ? 0 : firstWidth + (index - 1) * restWidth);
    const columnWidth = (index: number) => (index === 0 ? firstWidth : restWidth);
    const leftAligned = (index: number) => index === 0 || textSecond;
    ctx.fillStyle = BRAND_SOFT;
    ctx.fillRect(pad, y, tableWidth, 34);
    ctx.fillStyle = BRAND;
    ctx.font = '700 ' + (count >= 4 ? '10' : '11') + 'px ' + FONT;
    table.columns.forEach((column, index) => {
      ctx.textAlign = leftAligned(index) ? 'left' : 'right';
      ctx.fillText(column.label.toUpperCase(), leftAligned(index) ? columnX(index) + 12 : columnX(index) + columnWidth(index) - 12, y + 21);
    });
    y += 34;
    for (const item of table.rows) {
      ctx.strokeStyle = LINE;
      ctx.beginPath(); ctx.moveTo(pad, y + row); ctx.lineTo(pad + tableWidth, y + row); ctx.stroke();
      ctx.fillStyle = INK;
      ctx.font = (item.strong ? '700 ' : '400 ') + '13px ' + FONT;
      item.cells.forEach((value, index) => {
        const kind = table.columns[index]?.kind ?? 'text';
        ctx.textAlign = leftAligned(index) ? 'left' : 'right';
        ctx.fillText(cellText(value, kind), leftAligned(index) ? columnX(index) + 12 : columnX(index) + columnWidth(index) - 12, y + 20);
      });
      y += row;
    }
    ctx.textAlign = 'left';
    y += 28;
  }

  ctx.fillStyle = MUTED;
  ctx.font = '400 11px ' + FONT;
  ctx.fillText('Dibuat Otomatis Oleh Sistem ' + doc.company.name + '. Angka ini ringkasan dari data sistem, bukan laporan audit.', pad, height - 22);

  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('JPG Gagal Dibuat.'))), 'image/jpeg', 0.92));
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Excel and JPG buttons for one report; both use the same document, so the two files always agree. */
export function exportBar(type: string, days: number, range?: { from: string; to: string } | null, year?: number): HTMLElement {
  const query = 'type=' + type + '&days=' + days + (range ? '&date_from=' + range.from + '&date_to=' + range.to : '') + (year ? '&year=' + year : '');
  const excel = button('Unduh Excel', { icon: 'file', onClick: (_event, target) => {
    void withBusy(target, () => downloadFile('admin/reports/export.xlsx?' + query, type + (year ? '-' + year : '') + '-' + today() + '.xlsx'), (error) => toast(error.message, 'error'));
  } });
  const jpg = button('Unduh JPG', { icon: 'download', onClick: (_event, target) => {
    void withBusy(target, async () => {
      const { data } = await get<ReportDoc>('admin/reports/document?' + query);
      saveBlob(await reportJpg(data), type + (year ? '-' + year : '') + '-' + today() + '.jpg');
    }, (error) => toast(error.message, 'error'));
  } });
  return h('div', { class: 'ce-actions ce-export-bar' }, excel, jpg);
}
