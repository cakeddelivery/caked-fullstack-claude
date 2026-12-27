// Laporan klaim ongkir ke Mitra RS (Cak Ed, 23 dan 27 Des 2026): drawn on a canvas as A4 landscape pages, saved as JPG (one per page) or PDF.
// It carries only what the mitra is billed: no driver pay and no setoran.
import qrcode from '../vendor/qrcode-generator.cjs';
import { A4, dataUrlToBytes, jpegPagesToPdf } from './pdf-image.js';

/** Mirrors the claim() answer of src/modules/partners/service.ts. */
export type ClaimDoc = {
  company: { name: string; address: string | null; phone: string | null; logo_url: string | null };
  partner: { code: string; name: string }; from: string; to: string;
  lines: { date: string; invoice_code: string; driver_name: string; tujuan: string; extra: boolean; fee: number; charge: number; waiting: number; parking: number; total: number }[];
  totals: { order_count: number; extra_count: number; fee: number; charge: number; waiting: number; parking: number; total: number };
  signatures?: ClaimSignature[];
  /** The address the QR codes open, followed by /verifikasi/klaim/<code>. */
  verify_origin?: string;
};
export type ClaimSignature = { role: 'FINANCE_ADMIN' | 'OWNER'; name: string; signed_at: string; code: string };
export const verifyUrl = (origin: string, code: string): string => origin.replace(/\/+$/, '') + '/verifikasi/klaim/' + code;

const BRAND = '#51159b';
const INK = '#1d1630';
const MUTED = '#6b6480';
const LINE = '#d9d5e3';
const FONT = '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif';

/** A4 landscape in drawing units (same ratio as the page). */
const WIDTH = 1123;
const PAGE_HEIGHT = 794;
const PAD = 36;
const ROW = 24;
const HEADER = 190;
const TABLE_HEAD = 28;
const SIGN_BOX = 150;
/** Total row, the Send note and the signature boxes. */
const CLOSING = 232;
export const ROWS_PER_PAGE = Math.floor((PAGE_HEIGHT - HEADER - TABLE_HEAD - PAD - 24) / ROW);

const COLUMNS: { label: string; width: number; right?: boolean }[] = [
  { label: 'No', width: 32 }, { label: 'Tanggal', width: 74 }, { label: 'Invoice', width: 255 }, { label: 'Tujuan', width: 242 }, { label: 'Driver', width: 80 },
  { label: 'Ongkir', width: 78, right: true }, { label: 'Charge', width: 66, right: true }, { label: 'Tunggu', width: 64, right: true }, { label: 'Parkir', width: 60, right: true }, { label: 'Total', width: 100, right: true },
];

const number = (value: number): string => (value ? value.toLocaleString('id-ID') : '-');
const idr = (value: number): string => 'Rp ' + value.toLocaleString('id-ID');
export const dayText = (day: string): string => day.split('-').reverse().join('/');

export type ClaimPage = { start: number; count: number; closing: boolean };
/** Which rows go on which page; the totals and the signature need their own room, on a new page when the last one is full. */
export function claimPages(rows: number): ClaimPage[] {
  const pages: ClaimPage[] = [];
  let start = 0;
  do {
    const count = Math.min(ROWS_PER_PAGE, rows - start);
    pages.push({ start, count, closing: false });
    start += count;
  } while (start < rows);
  const last = pages[pages.length - 1]!;
  if (HEADER + TABLE_HEAD + last.count * ROW + CLOSING <= PAGE_HEIGHT) last.closing = true;
  else pages.push({ start: rows, count: 0, closing: true });
  return pages;
}

const QR_SIZE = 90;
const signedText = (at: string): string => new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'short', timeStyle: 'short' }).format(new Date(at));

/** Dark modules as whole canvas pixels, so the printed code stays sharp. */
function drawQr(ctx: CanvasRenderingContext2D, value: string, x: number, y: number): void {
  const code = qrcode(0, 'M');
  code.addData(value);
  code.make();
  const count = code.getModuleCount();
  const cell = Math.floor((QR_SIZE * 2) / (count + 4)) / 2;
  const offset = (QR_SIZE - cell * count) / 2;
  ctx.fillStyle = '#000000';
  for (let row = 0; row < count; row += 1) for (let column = 0; column < count; column += 1) if (code.isDark(row, column)) ctx.fillRect(x + offset + column * cell, y + offset + row * cell, cell, cell);
}

function draw(doc: ClaimDoc, logo: HTMLImageElement | null, page: ClaimPage, invoiceNumber: string, pageLabel: string): HTMLCanvasElement {
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * scale;
  canvas.height = PAGE_HEIGHT * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Gambar Tidak Dapat Dibuat Di Perangkat Ini.');
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, PAGE_HEIGHT);
  const text = (value: string, x: number, y: number, font: string, color = INK, align: CanvasTextAlign = 'left', maxWidth?: number): void => {
    ctx.font = font + ' ' + FONT;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y, maxWidth);
  };

  let x = PAD;
  if (logo) { ctx.drawImage(logo, PAD, PAD, 64, 64); x = PAD + 78; }
  text(doc.company.name, x, PAD + 24, '700 20px', BRAND);
  if (doc.company.address) text(doc.company.address, x, PAD + 44, '400 12px', MUTED);
  if (doc.company.phone) text('Telp/WA: ' + doc.company.phone, x, PAD + 61, '400 12px', MUTED);
  ctx.fillStyle = BRAND;
  ctx.fillRect(PAD, PAD + 76, WIDTH - PAD * 2, 3);
  text('KLAIM BIAYA ONGKIR', PAD, PAD + 106, '700 17px');
  text(doc.partner.name, PAD, PAD + 128, '700 13px');
  text('Periode ' + dayText(doc.from) + ' - ' + dayText(doc.to), PAD, PAD + 146, '400 12px', MUTED);
  if (invoiceNumber) text('No. Invoice ' + invoiceNumber, WIDTH - PAD, PAD + 106, '700 12px', INK, 'right');
  text(doc.totals.order_count + ' Transaksi · Total ' + idr(doc.totals.total), WIDTH - PAD, PAD + 128, '700 13px', BRAND, 'right');
  if (pageLabel) text(pageLabel, WIDTH - PAD, PAD + 146, '400 11px', MUTED, 'right');

  const tableWidth = WIDTH - PAD * 2;
  let y = HEADER;
  const cells = (values: string[], baseline: number, font: string, color = INK): void => {
    let left = PAD;
    COLUMNS.forEach((column, index) => {
      // A long text is narrowed to its column rather than cut off.
      text(values[index] ?? '', column.right ? left + column.width - 5 : left + 5, baseline, font, color, column.right ? 'right' : 'left', column.width - 10);
      left += column.width;
    });
  };
  const ruled = (top: number): void => {
    ctx.strokeStyle = LINE;
    ctx.beginPath(); ctx.moveTo(PAD, top); ctx.lineTo(PAD + tableWidth, top); ctx.stroke();
  };
  const columnLines = (top: number, bottom: number): void => {
    ctx.strokeStyle = LINE;
    let left = PAD;
    for (const width of [...COLUMNS.map((column) => column.width), 0]) {
      ctx.beginPath(); ctx.moveTo(left, top); ctx.lineTo(left, bottom); ctx.stroke();
      left += width;
    }
  };
  if (page.count || !doc.lines.length) {
    ctx.fillStyle = BRAND;
    ctx.fillRect(PAD, y, tableWidth, TABLE_HEAD);
    cells(COLUMNS.map((column) => column.label), y + 18, '700 11px', '#ffffff');
    y += TABLE_HEAD;
    const first = y;
    for (let index = page.start; index < page.start + page.count; index += 1) {
      const line = doc.lines[index]!;
      cells([String(index + 1), dayText(line.date), line.invoice_code, line.tujuan, line.driver_name, number(line.fee), number(line.charge), number(line.waiting), number(line.parking), number(line.total)], y + 16, '400 11px');
      y += ROW;
      ruled(y);
    }
    columnLines(first, y);
  }
  if (page.closing) {
    ctx.fillStyle = '#f1ebf9';
    ctx.fillRect(PAD, y, tableWidth, ROW + 4);
    cells(['', '', 'TOTAL', '', '', number(doc.totals.fee), number(doc.totals.charge), number(doc.totals.waiting), number(doc.totals.parking), idr(doc.totals.total)], y + 18, '700 11px');
    y += ROW + 24;
    if (doc.totals.extra_count) text('Baris "Send" adalah order tambahan di luar perjanjian (' + doc.totals.extra_count + ' order), ditagih sebesar ongkirnya.', PAD, y, '400 11px', MUTED);
    // Kolom TTD at the foot of the page (Cak Ed, 27 Des 2026): Admin Keuangan and Owner sign with a QR from their own account;
    // the mitra signs by hand.
    const boxes = [['Dibuat Oleh', 'Admin Keuangan', 'FINANCE_ADMIN'], ['Menyetujui', 'Owner ' + doc.company.name, 'OWNER'], ['Diterima Oleh', doc.partner.name, null]] as const;
    const width = tableWidth / boxes.length;
    const top = PAGE_HEIGHT - PAD - SIGN_BOX;
    ctx.strokeStyle = LINE;
    boxes.forEach(([title, who, role], index) => {
      const left = PAD + index * width;
      const middle = left + width / 2;
      ctx.strokeRect(left, top, width, SIGN_BOX);
      text(title, middle, top + 18, '700 12px', INK, 'center');
      const signature = doc.signatures?.find((entry) => entry.role === role);
      if (signature) {
        drawQr(ctx, verifyUrl(doc.verify_origin ?? '', signature.code), middle - QR_SIZE / 2, top + 24);
        text(signature.name, middle, top + 126, '700 11px', INK, 'center', width - 16);
        text(who + ' · ' + signedText(signature.signed_at), middle, top + 142, '400 10px', MUTED, 'center', width - 16);
      } else {
        text('( ______________________ )', middle, top + 120, '400 12px', INK, 'center');
        text(who, middle, top + 140, '400 11px', MUTED, 'center', width - 16);
      }
    });
  }
  return canvas;
}

function loadLogo(src: string | null): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

/** Every A4 landscape page as a picture: what the preview shows, what is printed and what the PDF holds. */
export async function claimPageImages(doc: ClaimDoc, invoiceNumber = ''): Promise<{ url: string; width: number; height: number }[]> {
  const logo = await loadLogo(doc.company.logo_url);
  const pages = claimPages(doc.lines.length);
  return pages.map((page, index) => {
    const canvas = draw(doc, logo, page, invoiceNumber, 'Halaman ' + (index + 1) + ' / ' + pages.length);
    return { url: canvas.toDataURL('image/jpeg', 0.92), width: canvas.width, height: canvas.height };
  });
}

/** One A4 landscape JPG per page. */
export async function claimJpgs(doc: ClaimDoc, invoiceNumber = ''): Promise<Blob[]> {
  return (await claimPageImages(doc, invoiceNumber)).map((page) => new Blob([dataUrlToBytes(page.url).slice().buffer], { type: 'image/jpeg' }));
}

/** The claim as A4 landscape pages in one PDF. */
export async function claimPdf(doc: ClaimDoc, invoiceNumber = ''): Promise<Blob> {
  const images = (await claimPageImages(doc, invoiceNumber)).map((page) => ({ jpeg: dataUrlToBytes(page.url), width: page.width, height: page.height }));
  const bytes = jpegPagesToPdf(images, { width: A4.height, height: A4.width }, 'Klaim ' + doc.partner.code);
  return new Blob([bytes.slice().buffer], { type: 'application/pdf' });
}
