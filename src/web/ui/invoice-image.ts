import { dateTime, rupiah } from './format.js';

export type InvoiceBranding = { business_name: string; tagline: string | null; company_address: string | null; company_phone: string | null; logo_url: string | null };
export type InvoiceLine = { kind: string; label: string; amount: number };
export type InvoiceImageData = {
  invoice_number: string; order_code: string; status_label: string; customer_name: string; issued_at: string;
  lines: InvoiceLine[]; total_amount: number; payment_label: string; payment_status_label: string; delivery_fee_payer?: 'SENDER' | 'RECIPIENT' | null;
};

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * Draws the invoice as a JPG the customer or driver can save or share (DATABASE.md §12.2). Hand-drawn on a <canvas>,
 * no library — shared by the customer portal and the driver's order detail screen so both produce the exact same design,
 * built from the real business branding (logo, name, address, phone) instead of a hardcoded "CAK ED" mark.
 */
export async function downloadInvoiceImage(data: InvoiceImageData, branding: InvoiceBranding | null): Promise<void> {
  const lines = data.lines;
  const canvas = document.createElement('canvas');
  const scale = 2;
  const width = 440;
  const height = 320 + lines.length * 28 + 90;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Peramban tidak mendukung pembuatan gambar.');
  ctx.scale(scale, scale);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#6834a6';
  ctx.fillRect(0, 0, width, 100);

  const logo = branding?.logo_url ? await loadImage(branding.logo_url) : null;
  let textX = 24;
  if (logo) { ctx.drawImage(logo, 24, 22, 56, 56); textX = 92; }
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 20px sans-serif';
  ctx.fillText(branding?.business_name ?? 'CAK ED INDONESIA', textX, 42);
  ctx.font = '11px sans-serif';
  let headY = 60;
  for (const detail of [branding?.tagline, branding?.company_address, branding?.company_phone]) {
    if (!detail) continue;
    ctx.fillText(detail, textX, headY);
    headY += 15;
  }

  ctx.fillStyle = '#262237';
  ctx.font = '700 17px sans-serif';
  ctx.fillText(data.invoice_number, 24, 136);
  ctx.font = '13px sans-serif';
  ctx.fillStyle = '#625c72';
  ctx.fillText('Order ' + data.order_code + ' · ' + data.status_label, 24, 158);
  ctx.fillText('Atas nama ' + data.customer_name, 24, 178);
  ctx.fillText(dateTime(data.issued_at), 24, 198);
  ctx.strokeStyle = '#e7e3ed';
  ctx.beginPath();
  ctx.moveTo(24, 214);
  ctx.lineTo(width - 24, 214);
  ctx.stroke();

  let y = 240;
  ctx.font = '14px sans-serif';
  for (const line of lines) {
    ctx.fillStyle = '#262237';
    ctx.textAlign = 'left';
    ctx.fillText(line.label, 24, y);
    ctx.textAlign = 'right';
    ctx.fillText((line.kind === 'DISCOUNT' ? '- ' : '') + rupiah(line.amount), width - 24, y);
    y += 28;
  }
  ctx.strokeStyle = '#e7e3ed';
  ctx.beginPath();
  ctx.moveTo(24, y - 12);
  ctx.lineTo(width - 24, y - 12);
  ctx.stroke();
  ctx.font = '700 17px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#262237';
  ctx.fillText('Total', 24, y + 14);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#6834a6';
  ctx.fillText(rupiah(data.total_amount), width - 24, y + 14);
  ctx.textAlign = 'left';
  ctx.font = '12px sans-serif';
  ctx.fillStyle = '#70697f';
  ctx.fillText(data.payment_label + ' · ' + data.payment_status_label, 24, y + 42);
  if (data.delivery_fee_payer) ctx.fillText('Pembayar Ongkir: ' + (data.delivery_fee_payer === 'SENDER' ? 'Pengirim' : 'Penerima'), 24, y + 62);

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
