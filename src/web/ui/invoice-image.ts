import type { InvoicePlace } from '../../shared/invoice-places.js';
import { dateTime, lineLabel, rupiah } from './format.js';

export type InvoiceBranding = { business_name: string; tagline: string | null; company_address: string | null; company_phone: string | null; logo_url: string | null };
export type InvoiceLine = { kind: string; label: string; amount: number };
export type InvoiceImageData = {
  invoice_number: string; order_code: string; status_label: string; customer_name: string; issued_at: string;
  lines: InvoiceLine[]; total_amount: number; payment_label: string; payment_status_label: string; delivery_fee_payer?: 'SENDER' | 'RECIPIENT' | null;
  /** Payment verified: the status pill turns green and reads "Lunas". */
  payment_verified?: boolean;
  service_name?: string | null;
  /** Every place of the order in visiting order, one row each with its name and full address (see shared/invoice-places.ts). */
  places?: InvoicePlace[];
  driver_name?: string | null;
  /** Boncengan: the second driver. The invoice stays one invoice, with one ongkir line. */
  boncengan_driver_name?: string | null;
  /** Transfer proof photo (same-origin URL); drawn at the bottom of the card when present. */
  payment_proof_url?: string | null;
};

type Ctx = CanvasRenderingContext2D;

const INK = '#262237';
const MUTED = '#625c72';
const LINE = '#e7e3ed';
const PRIMARY = '#6834a6';
const DEEP = '#4a1d8a';
const TINT = '#f5f1fb';
const SOFT = '#efe7fb';
const ORANGE = '#f59b46';
const ORANGE_INK = '#8a4a00';
const GREEN = '#1d5c42';
const MASCOT_URL = '/brand/driver-mascot.png';

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Cuts text with an ellipsis so one long line never runs into the amount beside it. */
function fit(ctx: Ctx, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(cut + '…').width > maxWidth) cut = cut.slice(0, -1);
  return cut + '…';
}

/** Word-wraps text into lines that fit `maxWidth` (the font must already be set). Extra lines past `maxLines` end in an ellipsis. */
function wrap(ctx: Ctx, text: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let rest = word;
    while (ctx.measureText(rest).width > maxWidth) {
      let cut = rest.length;
      while (cut > 1 && ctx.measureText(rest.slice(0, cut)).width > maxWidth) cut -= 1;
      if (current) { lines.push(current); current = ''; }
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    const test = current ? current + ' ' + rest : rest;
    if (ctx.measureText(test).width <= maxWidth) current = test;
    else { lines.push(current); current = rest; }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = fit(ctx, lines[maxLines - 1] + '…', maxWidth);
  }
  return lines.length ? lines : [''];
}

function dotted(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, color = LINE): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([2, 4]);
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.restore();
}

function pin(ctx: Ctx, cx: number, cy: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy + 11);
  ctx.bezierCurveTo(cx - 12, cy - 1, cx - 9, cy - 11, cx, cy - 11);
  ctx.bezierCurveTo(cx + 9, cy - 11, cx + 12, cy - 1, cx, cy + 11);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(cx, cy - 3, 3.6, 0, Math.PI * 2); ctx.fill();
}

function check(ctx: Ctx, cx: number, cy: number, r: number, bg: string): void {
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = r * 0.28;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(cx - r * 0.45, cy + r * 0.02); ctx.lineTo(cx - r * 0.1, cy + r * 0.36); ctx.lineTo(cx + r * 0.5, cy - r * 0.32); ctx.stroke();
}

function docIcon(ctx: Ctx, x: number, y: number): void {
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + 15, y + 11); ctx.lineTo(x + 28, y + 11); ctx.lineTo(x + 37, y + 20); ctx.lineTo(x + 37, y + 41); ctx.lineTo(x + 15, y + 41); ctx.closePath();
  ctx.moveTo(x + 28, y + 11); ctx.lineTo(x + 28, y + 20); ctx.lineTo(x + 37, y + 20);
  ctx.moveTo(x + 20, y + 28); ctx.lineTo(x + 32, y + 28);
  ctx.moveTo(x + 20, y + 34); ctx.lineTo(x + 30, y + 34);
  ctx.stroke();
}

/** Rubber-stamp style "LUNAS": green double border, tilted a little, centred on (cx, cy). */
function lunasStamp(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.17);
  ctx.scale(0.9, 0.9);
  ctx.globalAlpha = 0.92;
  ctx.strokeStyle = GREEN; ctx.fillStyle = GREEN;
  ctx.lineWidth = 2.5; roundRect(ctx, -44, -19, 88, 38, 7); ctx.stroke();
  ctx.lineWidth = 1; roundRect(ctx, -40, -15, 80, 30, 5); ctx.stroke();
  ctx.font = '800 19px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('LUNAS', 0, 1);
  ctx.restore();
}

/**
 * Draws the invoice as a JPG the customer or driver can save or share (DATABASE.md §12.2). Hand-drawn on a <canvas>,
 * no library — shared by the customer portal and the driver's order detail screen so both produce the exact same design,
 * built from the real business branding (logo, name, phone) instead of a hardcoded "CAK ED" mark.
 * Layout (Owner, 21 Okt 2026): purple letterhead with the Cak Ed driver illustration, big INVOICE title, one card
 * holding the number and status, the customer and service, pickup and destination as two full-width address rows,
 * one row per fee, the total, the payment line and the transfer proof. Every block grows with its content, so any
 * number of active charges, long addresses or a proof photo still lay out cleanly; the image height follows.
 */
export async function downloadInvoiceImage(data: InvoiceImageData, branding: InvoiceBranding | null): Promise<void> {
  const scale = 2;
  const width = 440;
  const name = branding?.business_name ?? 'Cak Ed Indonesia';
  const [logo, mascot, proof] = await Promise.all([
    branding?.logo_url ? loadImage(branding.logo_url) : Promise.resolve(null),
    loadImage(MASCOT_URL),
    data.payment_proof_url ? loadImage(data.payment_proof_url) : Promise.resolve(null),
  ]);

  // Everything is drawn on a tall scratch canvas; the final image is cut to the height that was actually used.
  const maxHeight = 3600 + (data.places?.length ?? 0) * 140;
  const scratch = document.createElement('canvas');
  scratch.width = width * scale;
  scratch.height = maxHeight * scale;
  const ctx = scratch.getContext('2d');
  if (!ctx) throw new Error('Peramban Tidak Mendukung Pembuatan Gambar.');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, maxHeight);

  // ---- Letterhead -----------------------------------------------------------------------------------------------
  const headH = 196;
  const gradient = ctx.createLinearGradient(0, 0, width, headH);
  gradient.addColorStop(0, DEEP);
  gradient.addColorStop(1, PRIMARY);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, headH);
  if (mascot) {
    const mw = 222;
    const mh = mw * (mascot.naturalHeight / mascot.naturalWidth);
    ctx.drawImage(mascot, width - mw + 12, headH - mh + 22, mw, mh);
  }
  const brandX = 24;
  if (logo) ctx.drawImage(logo, brandX, 22, 48, 48);
  else {
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, brandX, 22, 48, 48, 13); ctx.fill();
    ctx.fillStyle = PRIMARY; ctx.font = '700 17px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('CE', brandX + 24, 52);
    ctx.textAlign = 'left';
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 21px sans-serif';
  let headY = 100;
  for (const line of wrap(ctx, name.toUpperCase(), 200, 2)) { ctx.fillText(line, brandX, headY); headY += 25; }
  ctx.font = '12px sans-serif';
  if (branding?.tagline) { ctx.fillText(fit(ctx, branding.tagline, 200), brandX, headY + 2); headY += 18; }
  if (branding?.company_phone) { ctx.font = '700 12px sans-serif'; ctx.fillText(branding.company_phone, brandX, headY + 2); }

  // White body with a rounded top edge over the letterhead.
  ctx.fillStyle = '#ffffff';
  roundRect(ctx, 0, headH - 22, width, 60, 26); ctx.fill();

  // ---- Title ----------------------------------------------------------------------------------------------------
  let y = headH + 8;
  ctx.fillStyle = INK;
  ctx.font = '800 42px sans-serif';
  ctx.fillText('INVOICE', 24, y + 34);
  ctx.fillStyle = ORANGE;
  roundRect(ctx, 24, y + 44, 56, 5, 2.5); ctx.fill();
  y += 66;

  // ---- Card -----------------------------------------------------------------------------------------------------
  const cardX = 18;
  const cardW = width - cardX * 2;
  const cardTop = y;
  const pad = 16;
  const x0 = cardX + pad;
  const innerW = cardW - pad * 2;
  y += pad;

  // Number, date and status pill.
  ctx.fillStyle = PRIMARY;
  roundRect(ctx, x0, y, 52, 52, 14); ctx.fill();
  docIcon(ctx, x0, y);
  // Paid invoices carry the Lunas stamp in the payment box; the pill only shows an open status.
  const pillText = data.payment_status_label;
  ctx.font = '700 13px sans-serif';
  const pillW = data.payment_verified ? 0 : Math.min(innerW - 150, ctx.measureText(pillText).width + 50);
  const pillX = x0 + innerW - pillW;
  if (!data.payment_verified) {
    ctx.fillStyle = '#fff1e3';
    roundRect(ctx, pillX, y + 8, pillW, 36, 18); ctx.fill();
    check(ctx, pillX + 19, y + 26, 9, ORANGE);
    ctx.fillStyle = ORANGE_INK;
    ctx.fillText(fit(ctx, pillText, pillW - 42), pillX + 34, y + 31);
  }
  ctx.fillStyle = MUTED; ctx.font = '12px sans-serif';
  ctx.fillText('Nomor Invoice', x0 + 64, y + 14);
  ctx.fillStyle = INK; ctx.font = '800 21px sans-serif';
  ctx.fillText(fit(ctx, data.invoice_number, pillX - x0 - (data.payment_verified ? 64 : 74)), x0 + 64, y + 37);
  ctx.fillStyle = MUTED; ctx.font = '12px sans-serif';
  ctx.fillText(dateTime(data.issued_at), x0 + 64, y + 53);
  y += 52 + 14;

  // Customer and service.
  const pairs: [string, string][] = [['Atas Nama', data.customer_name]];
  if (data.service_name) pairs.push(['Layanan', data.service_name]);
  ctx.fillStyle = TINT;
  roundRect(ctx, x0, y, innerW, 56, 14); ctx.fill();
  pairs.forEach(([label, value], index) => {
    const colW = innerW / pairs.length;
    const x = x0 + 16 + index * colW;
    ctx.fillStyle = MUTED; ctx.font = '12px sans-serif'; ctx.fillText(label, x, y + 22);
    ctx.fillStyle = INK; ctx.font = '700 15px sans-serif'; ctx.fillText(fit(ctx, value, colW - 24), x, y + 43);
  });
  y += 56 + 10;

  // Every place: full-width rows with the name in bold and the whole address under it.
  const places = data.places ?? [];
  if (places.length) {
    const textW = innerW - 32 - 40;
    const rows = places.map((place) => {
      ctx.font = '700 14px sans-serif';
      const names = place.name ? wrap(ctx, place.name, textW, 2) : [];
      ctx.font = (place.name ? '400' : '600') + ' 14px sans-serif';
      return { ...place, names, lines: wrap(ctx, place.address, textW, 6) };
    });
    const rowH = (row: (typeof rows)[number]) => 24 + (row.names.length + row.lines.length) * 19;
    const blockH = rows.reduce((sum, row) => sum + rowH(row), 0) + 16;
    ctx.fillStyle = TINT;
    roundRect(ctx, x0, y, innerW, blockH, 14); ctx.fill();
    let ry = y + 10;
    rows.forEach((row, index) => {
      const h = rowH(row);
      pin(ctx, x0 + 28, ry + 17, row.destination ? ORANGE : PRIMARY);
      if (index < rows.length - 1) dotted(ctx, x0 + 28, ry + 32, x0 + 28, ry + h + 4, '#cdbfe6');
      ctx.fillStyle = MUTED; ctx.font = '12px sans-serif'; ctx.fillText(row.label, x0 + 52, ry + 14);
      ctx.fillStyle = INK; ctx.font = '700 14px sans-serif';
      row.names.forEach((line, i) => ctx.fillText(line, x0 + 52, ry + 34 + i * 19));
      ctx.fillStyle = row.name ? MUTED : INK; ctx.font = (row.name ? '400' : '600') + ' 14px sans-serif';
      row.lines.forEach((line, i) => ctx.fillText(line, x0 + 52, ry + 34 + (row.names.length + i) * 19));
      ry += h;
    });
    y += blockH + 10;
  }

  // Boncengan: both drivers on the one invoice.
  if (data.boncengan_driver_name) {
    ctx.fillStyle = SOFT;
    roundRect(ctx, x0, y, innerW, 44, 14); ctx.fill();
    ctx.fillStyle = PRIMARY; ctx.font = '800 14px sans-serif';
    ctx.fillText('Boncengan', x0 + 16, y + 27);
    const labelW = ctx.measureText('Boncengan').width;
    ctx.fillStyle = MUTED; ctx.font = '14px sans-serif';
    const names = data.driver_name ? data.driver_name + ' dan ' + data.boncengan_driver_name : 'dengan ' + data.boncengan_driver_name;
    ctx.fillText(fit(ctx, '· ' + names, innerW - 32 - labelW - 8), x0 + 16 + labelW + 8, y + 27);
    y += 44 + 10;
  }

  // Fees: one row per fee, as many as the order has. Labels wrap to two lines; amounts stay on the right.
  const feeTop = y;
  const feeW = innerW;
  ctx.fillStyle = PRIMARY;
  roundRect(ctx, x0, feeTop, feeW, 40, 12); ctx.fill();
  ctx.fillRect(x0, feeTop + 20, feeW, 20);
  ctx.fillStyle = '#ffffff'; ctx.font = '800 15px sans-serif'; ctx.fillText('Rincian Biaya', x0 + 16, feeTop + 26);
  let fy = feeTop + 40;
  data.lines.forEach((line, index) => {
    const discount = line.kind === 'DISCOUNT';
    const amount = (discount ? '- ' : '') + rupiah(line.amount);
    ctx.font = '700 15px sans-serif';
    const amountW = ctx.measureText(amount).width;
    ctx.font = (discount ? '700' : '400') + ' 14px sans-serif';
    const labelLines = wrap(ctx, lineLabel(line), feeW - 32 - amountW - 14, 2);
    const rowH = Math.max(42, 22 + labelLines.length * 18);
    if (index > 0) dotted(ctx, x0 + 14, fy, x0 + feeW - 14, fy);
    ctx.fillStyle = discount ? ORANGE_INK : MUTED;
    ctx.font = (discount ? '700' : '400') + ' 14px sans-serif';
    labelLines.forEach((text, i) => ctx.fillText(text, x0 + 16, fy + 26 + i * 18));
    ctx.fillStyle = discount ? ORANGE_INK : INK;
    ctx.font = '700 15px sans-serif'; ctx.textAlign = 'right';
    ctx.fillText(amount, x0 + feeW - 16, fy + 26);
    ctx.textAlign = 'left';
    fy += rowH;
  });
  // Total, inside the same bordered box.
  fy += 6;
  ctx.fillStyle = SOFT;
  roundRect(ctx, x0 + 8, fy, feeW - 16, 58, 12); ctx.fill();
  ctx.fillStyle = INK; ctx.font = '700 15px sans-serif'; ctx.fillText('Total Tagihan', x0 + 22, fy + 35);
  ctx.fillStyle = PRIMARY; ctx.font = '800 26px sans-serif'; ctx.textAlign = 'right';
  ctx.fillText(rupiah(data.total_amount), x0 + feeW - 22, fy + 38);
  ctx.textAlign = 'left';
  fy += 58 + 8;
  ctx.strokeStyle = LINE; ctx.lineWidth = 1;
  roundRect(ctx, x0 + 0.5, feeTop + 0.5, feeW - 1, fy - feeTop - 1, 12); ctx.stroke();
  y = fy + 10;

  // Payment line, plus who pays the ongkir when the order says so.
  const payLines = [data.payment_label + ' · ' + data.payment_status_label + (data.driver_name ? ' · Driver ' + data.driver_name : '')];
  if (data.delivery_fee_payer) payLines.push('Pembayar Ongkir: ' + (data.delivery_fee_payer === 'SENDER' ? 'Pengirim' : 'Penerima'));
  ctx.font = '13px sans-serif';
  const stampW = data.payment_verified ? 104 : 0;
  const payRows = payLines.flatMap((text) => wrap(ctx, text, innerW - 32 - stampW, 3));
  const payH = Math.max(22 + payRows.length * 19, data.payment_verified ? 66 : 0);
  ctx.fillStyle = TINT;
  roundRect(ctx, x0, y, innerW, payH, 12); ctx.fill();
  ctx.fillStyle = MUTED;
  payRows.forEach((text, i) => ctx.fillText(text, x0 + 16, y + 26 + i * 19));
  if (data.payment_verified) lunasStamp(ctx, x0 + innerW - 16 - 40, y + payH / 2);
  y += payH + 10;

  // Transfer proof.
  if (proof) {
    ctx.fillStyle = INK; ctx.font = '800 14px sans-serif';
    ctx.fillText('Bukti Transfer', x0, y + 16);
    const maxW = innerW;
    const maxH = 300;
    const ratio = Math.min(maxW / proof.naturalWidth, maxH / proof.naturalHeight);
    const pw = Math.round(proof.naturalWidth * ratio);
    const ph = Math.round(proof.naturalHeight * ratio);
    const px = x0 + (innerW - pw) / 2;
    const py = y + 26;
    ctx.save();
    roundRect(ctx, px, py, pw, ph, 12); ctx.clip();
    ctx.drawImage(proof, px, py, pw, ph);
    ctx.restore();
    ctx.strokeStyle = LINE;
    roundRect(ctx, px + 0.5, py + 0.5, pw - 1, ph - 1, 12); ctx.stroke();
    y = py + ph + 10;
  }

  // Card outline, drawn last because its height follows the content.
  y += pad - 10;
  ctx.strokeStyle = LINE; ctx.lineWidth = 1;
  roundRect(ctx, cardX + 0.5, cardTop + 0.5, cardW - 1, y - cardTop - 1, 20); ctx.stroke();
  y += 16;

  // Thank-you pill.
  ctx.strokeStyle = '#d9cdf0';
  roundRect(ctx, cardX + 0.5, y + 0.5, cardW - 1, 50, 25); ctx.stroke();
  ctx.fillStyle = ORANGE;
  ctx.beginPath(); ctx.arc(cardX + 28, y + 25, 15, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(cardX + 28, y + 33);
  ctx.bezierCurveTo(cardX + 15, y + 24, cardX + 21, y + 14, cardX + 28, y + 21);
  ctx.bezierCurveTo(cardX + 35, y + 14, cardX + 41, y + 24, cardX + 28, y + 33);
  ctx.fill();
  ctx.fillStyle = MUTED; ctx.font = '13px sans-serif';
  const thanks = 'Terima Kasih Sudah Memakai ';
  const thanksW = ctx.measureText(thanks).width;
  const brandText = fit(ctx, name.toUpperCase(), cardW - 64 - thanksW);
  ctx.fillText(thanks, cardX + 54, y + 30);
  ctx.fillStyle = INK; ctx.font = '800 13px sans-serif';
  ctx.fillText(brandText, cardX + 54 + thanksW, y + 30);
  y += 50 + 22;

  // Footer bar.
  const footH = 56;
  ctx.fillStyle = PRIMARY;
  ctx.fillRect(0, y, width, footH);
  const notes = ['Cakap', 'Amanah', 'Kilat'];
  notes.forEach((text, index) => {
    const cx = (width / 3) * index + width / 6;
    ctx.fillStyle = '#ffffff'; ctx.font = '700 13px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(text, cx + 10, y + 33);
    ctx.textAlign = 'left';
    const iw = ctx.measureText(text).width;
    const ix = cx - iw / 2 - 8;
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.lineJoin = 'round';
    if (index === 0) { ctx.beginPath(); ctx.moveTo(ix + 5, y + 20); ctx.lineTo(ix - 3, y + 31); ctx.lineTo(ix + 3, y + 31); ctx.lineTo(ix + 1, y + 41); ctx.lineTo(ix + 9, y + 29); ctx.lineTo(ix + 3, y + 29); ctx.closePath(); ctx.fill(); }
    if (index === 1) { ctx.beginPath(); ctx.moveTo(ix + 3, y + 20); ctx.lineTo(ix + 11, y + 24); ctx.lineTo(ix + 11, y + 31); ctx.quadraticCurveTo(ix + 11, y + 38, ix + 3, y + 41); ctx.quadraticCurveTo(ix - 5, y + 38, ix - 5, y + 31); ctx.lineTo(ix - 5, y + 24); ctx.closePath(); ctx.fill(); ctx.strokeStyle = PRIMARY; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(ix - 1, y + 31); ctx.lineTo(ix + 2, y + 34); ctx.lineTo(ix + 7, y + 27); ctx.stroke(); }
    if (index === 2) { ctx.beginPath(); for (let k = 0; k < 10; k += 1) { const r = k % 2 === 0 ? 10 : 4.5; const a = -Math.PI / 2 + (k * Math.PI) / 5; const px = ix + 3 + Math.cos(a) * r; const py = y + 30 + Math.sin(a) * r; if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); } ctx.closePath(); ctx.fill(); }
  });
  const height = y + footH;

  const output = document.createElement('canvas');
  output.width = width * scale;
  output.height = Math.ceil(height * scale);
  const out = output.getContext('2d');
  if (!out) throw new Error('Peramban Tidak Mendukung Pembuatan Gambar.');
  out.drawImage(scratch, 0, 0, output.width, output.height, 0, 0, output.width, output.height);

  return new Promise((resolve, reject) => {
    output.toBlob((blob) => {
      if (!blob) { reject(new Error('Gambar Tidak Dapat Dibuat.')); return; }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = data.invoice_number + '.jpg';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      resolve();
    }, 'image/jpeg', 0.92);
  });
}
