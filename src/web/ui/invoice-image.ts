import { dateTime, rupiah } from './format.js';

export type InvoiceBranding = { business_name: string; tagline: string | null; company_address: string | null; company_phone: string | null; logo_url: string | null };
export type InvoiceLine = { kind: string; label: string; amount: number };
export type InvoiceImageData = {
  invoice_number: string; order_code: string; status_label: string; customer_name: string; issued_at: string;
  lines: InvoiceLine[]; total_amount: number; payment_label: string; payment_status_label: string; delivery_fee_payer?: 'SENDER' | 'RECIPIENT' | null;
  /** Payment verified: the status pill turns green and reads "Lunas". */
  payment_verified?: boolean;
  service_name?: string | null; pickup_region?: string | null; destination_region?: string | null;
  driver_name?: string | null;
  /** Boncengan: the second driver. The invoice stays one invoice, with one ongkir line. */
  boncengan_driver_name?: string | null;
};

const INK = '#262237';
const MUTED = '#625c72';
const LINE = '#f0edf4';
const PRIMARY = '#6834a6';
const SOFT = '#f4effb';
const ORANGE_INK = '#8a4a00';

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Cuts text with an ellipsis so a long label never runs into the amount beside it. */
function fit(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(cut + '…').width > maxWidth) cut = cut.slice(0, -1);
  return cut + '…';
}

/**
 * Draws the invoice as a JPG the customer or driver can save or share (DATABASE.md §12.2). Hand-drawn on a <canvas>,
 * no library — shared by the customer portal and the driver's order detail screen so both produce the exact same design,
 * built from the real business branding (logo, name, address, phone) instead of a hardcoded "CAK ED" mark.
 * Layout (Owner, 21 Okt 2026): purple header, invoice number with a status pill, a 2x2 summary, one row per fee,
 * the total in a soft purple box, and a single quiet payment line.
 */
export async function downloadInvoiceImage(data: InvoiceImageData, branding: InvoiceBranding | null): Promise<void> {
  const lines = data.lines;
  const scale = 2;
  const width = 440;
  const pad = 28;
  const rowHeight = 40;
  const summary = [
    ['Atas nama', data.customer_name], ['Layanan', data.service_name ?? null],
    ['Ambil di', data.pickup_region ?? null], ['Antar ke', data.destination_region ?? null],
  ].filter((pair): pair is [string, string] => Boolean(pair[1]));
  const summaryRows = Math.ceil(summary.length / 2);
  const hasBoncengan = Boolean(data.boncengan_driver_name);
  const footNotes = 1 + (data.delivery_fee_payer ? 1 : 0);

  const headerH = 96;
  const topH = 96;
  const summaryH = 32 + summaryRows * 52;
  const boncenganH = hasBoncengan ? 64 : 0;
  const feesH = 36 + lines.length * rowHeight;
  const totalH = 84;
  const noteH = 16 + footNotes * 22;
  const footerH = 64;
  const height = headerH + topH + summaryH + boncenganH + feesH + totalH + noteH + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Peramban tidak mendukung pembuatan gambar.');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Header: logo (or initials tile), business name, one line of contact.
  ctx.fillStyle = PRIMARY;
  ctx.fillRect(0, 0, width, headerH);
  const logo = branding?.logo_url ? await loadImage(branding.logo_url) : null;
  let textX = pad;
  if (logo) { ctx.drawImage(logo, pad, 24, 48, 48); textX = pad + 62; }
  else {
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, pad, 24, 48, 48, 13);
    ctx.fill();
    ctx.fillStyle = PRIMARY;
    ctx.font = '700 17px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CE', pad + 24, 54);
    textX = pad + 62;
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 18px sans-serif';
  ctx.fillText(fit(ctx, branding?.business_name ?? 'Cak Ed Delivery', width - textX - pad), textX, 46);
  ctx.font = '12px sans-serif';
  const contact = [branding?.tagline, branding?.company_phone].filter(Boolean).join(' · ') || branding?.company_address || '';
  if (contact) ctx.fillText(fit(ctx, contact, width - textX - pad), textX, 66);

  // Invoice number, date and the status pill.
  let y = headerH;
  ctx.fillStyle = MUTED;
  ctx.font = '700 12px sans-serif';
  ctx.fillText('INVOICE', pad, y + 36);
  ctx.fillStyle = INK;
  ctx.font = '700 26px sans-serif';
  ctx.fillText(data.invoice_number, pad, y + 66);
  ctx.fillStyle = MUTED;
  ctx.font = '13px sans-serif';
  ctx.fillText(dateTime(data.issued_at), pad, y + 86);
  const pill = data.payment_verified ? 'Lunas' : data.payment_status_label;
  ctx.font = '700 13px sans-serif';
  const pillW = ctx.measureText(pill).width + 28;
  ctx.fillStyle = data.payment_verified ? '#e4f4ec' : '#fff1e3';
  roundRect(ctx, width - pad - pillW, y + 22, pillW, 30, 15);
  ctx.fill();
  ctx.fillStyle = data.payment_verified ? '#1d5c42' : ORANGE_INK;
  ctx.textAlign = 'center';
  ctx.fillText(pill, width - pad - pillW / 2, y + 42);
  ctx.textAlign = 'left';

  // 2x2 summary between two hairlines.
  y += topH;
  ctx.strokeStyle = '#e7e3ed';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(pad, y + 0.5); ctx.lineTo(width - pad, y + 0.5); ctx.stroke();
  const colW = (width - pad * 2) / 2;
  summary.forEach(([label, value], index) => {
    const x = pad + (index % 2) * colW;
    const top = y + 18 + Math.floor(index / 2) * 52;
    ctx.fillStyle = MUTED;
    ctx.font = '12px sans-serif';
    ctx.fillText(label, x, top + 12);
    ctx.fillStyle = INK;
    ctx.font = '600 15px sans-serif';
    ctx.fillText(fit(ctx, value, colW - 12), x, top + 32);
  });
  y += summaryH;
  ctx.beginPath(); ctx.moveTo(pad, y - 0.5); ctx.lineTo(width - pad, y - 0.5); ctx.stroke();

  // Boncengan: both drivers on the one invoice.
  if (hasBoncengan) {
    ctx.fillStyle = '#f7f8fb';
    roundRect(ctx, pad, y + 14, width - pad * 2, 44, 14);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.font = '700 14px sans-serif';
    ctx.fillText('Boncengan', pad + 16, y + 41);
    const label = 'Boncengan';
    const labelW = ctx.measureText(label).width;
    ctx.fillStyle = MUTED;
    ctx.font = '14px sans-serif';
    const names = data.driver_name ? data.driver_name + ' dan ' + data.boncengan_driver_name : 'dengan ' + data.boncengan_driver_name;
    ctx.fillText(fit(ctx, '· ' + names, width - pad * 2 - 32 - labelW - 8), pad + 16 + labelW + 8, y + 41);
    y += boncenganH;
  }

  // One row per fee, as the backend computed it.
  ctx.fillStyle = INK;
  ctx.font = '700 13px sans-serif';
  ctx.fillText('Rincian biaya', pad, y + 28);
  y += 36;
  lines.forEach((line, index) => {
    const discount = line.kind === 'DISCOUNT';
    if (index > 0) { ctx.strokeStyle = LINE; ctx.beginPath(); ctx.moveTo(pad, y + index * rowHeight + 0.5); ctx.lineTo(width - pad, y + index * rowHeight + 0.5); ctx.stroke(); }
    const base = y + index * rowHeight + 26;
    const amount = (discount ? '- ' : '') + rupiah(line.amount);
    ctx.font = (discount ? '700' : '600') + ' 15px sans-serif';
    const amountW = ctx.measureText(amount).width;
    ctx.fillStyle = discount ? ORANGE_INK : INK;
    ctx.textAlign = 'right';
    ctx.fillText(amount, width - pad, base);
    ctx.textAlign = 'left';
    ctx.font = (discount ? '600' : '400') + ' 15px sans-serif';
    ctx.fillStyle = discount ? ORANGE_INK : MUTED;
    ctx.fillText(fit(ctx, line.label, width - pad * 2 - amountW - 16), pad, base);
  });
  y += lines.length * rowHeight;

  // Total in its own soft box.
  ctx.fillStyle = SOFT;
  roundRect(ctx, pad, y + 14, width - pad * 2, 60, 16);
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.font = '600 15px sans-serif';
  ctx.fillText('Total tagihan', pad + 20, y + 50);
  ctx.fillStyle = PRIMARY;
  ctx.font = '700 28px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(rupiah(data.total_amount), width - pad - 20, y + 53);
  ctx.textAlign = 'left';
  y += totalH;

  // Quiet payment line, plus who pays the ongkir when the order says so.
  ctx.fillStyle = MUTED;
  ctx.font = '13px sans-serif';
  ctx.fillText(fit(ctx, data.payment_label + ' · ' + data.payment_status_label + (data.driver_name ? ' · Driver ' + data.driver_name : ''), width - pad * 2), pad, y + 16);
  if (data.delivery_fee_payer) ctx.fillText('Pembayar ongkir: ' + (data.delivery_fee_payer === 'SENDER' ? 'Pengirim' : 'Penerima'), pad, y + 38);
  y += noteH;

  ctx.textAlign = 'center';
  ctx.fillText('Terima kasih sudah memakai ' + (branding?.business_name ?? 'Cak Ed'), width / 2, y + 36);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) { reject(new Error('Gambar tidak dapat dibuat.')); return; }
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
