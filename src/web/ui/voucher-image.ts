import { qrMatrix } from './store-catalog.js';

// The voucher card as an image (Cak Ed, 20 Des 2026, design "Ungu Lembut"): 1595x708 px JPG, drawn at 1.5x of a 1063x472 layout, so the admin can send
// it to the recipient on WhatsApp. The QR carries the link app.caked.id/v/<kode>.
export type VoucherImageData = { amount: number; code: string; kicker: string; line1: string; line2: string; footer: string; origin?: string };

const W = 1063; const H = 472; const SCALE = 1.5; const MAIN_W = 763;
const FONT = '"Plus Jakarta Sans", system-ui, sans-serif';
const DEEP = '#51159b'; const INK = '#2a1450';

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = url; });
}
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
/** Text with letter spacing, centred or left aligned (drawn letter by letter so it also works where ctx.letterSpacing is missing). */
function spaced(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number, align: 'left' | 'center'): void {
  const widths = [...text].map((char) => ctx.measureText(char).width);
  const total = widths.reduce((sum, width) => sum + width, 0) + spacing * (text.length - 1);
  let cursor = align === 'center' ? x - total / 2 : x;
  ctx.textAlign = 'left';
  [...text].forEach((char, index) => { ctx.fillText(char, cursor, y); cursor += widths[index]! + spacing; });
}
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(cut + '…').width > maxWidth) cut = cut.slice(0, -1);
  return cut + '…';
}

export async function renderVoucherImage(data: VoucherImageData): Promise<Blob> {
  if (document.fonts) await Promise.all(['800 40px "Plus Jakarta Sans"', '700 20px "Plus Jakarta Sans"', '500 16px "Plus Jakarta Sans"'].map((font) => document.fonts.load(font).catch(() => [])));
  const logo = await loadImage('/brand/logo-cak-ed-ungu.png');
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * SCALE); canvas.height = Math.round(H * SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Kanvas tidak tersedia di perangkat ini.');
  ctx.scale(SCALE, SCALE);
  // Background: light purple to a slightly deeper purple, with two soft circles.
  const gradient = ctx.createLinearGradient(0, 0, W * 0.55, H * 1.4);
  gradient.addColorStop(0, '#f6effd'); gradient.addColorStop(0.46, '#d8c5f6'); gradient.addColorStop(1, '#b995ea');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.75; ctx.fillStyle = '#e4d6f8'; ctx.beginPath(); ctx.arc(853 + 0, 70, 200, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 0.45; ctx.fillStyle = '#b793ea'; ctx.beginPath(); ctx.arc(55, H - 25, 125, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  // Main side.
  let y = 34;
  if (logo) { const width = 224; const height = (logo.height / logo.width) * width; ctx.drawImage(logo, 44, y, width, height); y += height; }
  y += 26;
  ctx.font = '800 15px ' + FONT; ctx.textBaseline = 'middle';
  const kicker = data.kicker.toUpperCase();
  const kickerWidth = [...kicker].reduce((sum, char) => sum + ctx.measureText(char).width, 0) + 1.2 * (kicker.length - 1) + 32;
  ctx.fillStyle = DEEP; roundRect(ctx, 44, y, kickerWidth, 32, 16); ctx.fill();
  ctx.fillStyle = '#ffe53b'; spaced(ctx, kicker, 60, y + 17, 1.2, 'left');
  y += 32 + 12;
  const amount = data.amount.toLocaleString('id-ID');
  ctx.textBaseline = 'alphabetic';
  ctx.font = '800 62px ' + FONT; ctx.fillStyle = '#f97316'; ctx.textAlign = 'left'; ctx.fillText('Rp', 44, y + 70);
  const rpWidth = ctx.measureText('Rp').width + 8;
  ctx.font = '800 150px ' + FONT; ctx.fillStyle = '#3f0f7a'; ctx.fillText(amount, 44 + rpWidth, y + 128);
  y += 150 + 14;
  ctx.textBaseline = 'top';
  ctx.font = '700 22px ' + FONT; ctx.fillStyle = INK; ctx.fillText(fitText(ctx, data.line1, MAIN_W - 88), 44, y);
  ctx.font = '500 17px ' + FONT; ctx.fillStyle = '#4a3d63'; ctx.fillText(fitText(ctx, data.line2, MAIN_W - 88), 44, y + 30);
  // Strip.
  ctx.fillStyle = DEEP; ctx.fillRect(0, H - 52, MAIN_W, 52);
  ctx.fillStyle = '#ffffff'; ctx.font = '700 15px ' + FONT; ctx.textBaseline = 'middle'; ctx.fillText('Pesan Food · Shop · Send · Bike · Car di app.caked.id', 44, H - 26);
  // Stub.
  ctx.fillStyle = '#fbf8ff'; ctx.fillRect(MAIN_W, 0, W - MAIN_W, H);
  ctx.strokeStyle = '#b99be8'; ctx.lineWidth = 3; ctx.setLineDash([9, 7]); ctx.beginPath(); ctx.moveTo(MAIN_W + 1.5, 0); ctx.lineTo(MAIN_W + 1.5, H); ctx.stroke(); ctx.setLineDash([]);
  const cx = MAIN_W + (W - MAIN_W) / 2;
  const link = (data.origin ?? 'https://app.caked.id') + '/v/' + data.code;
  const matrix = qrMatrix(link);
  const box = 178; const boxY = 96;
  ctx.fillStyle = '#ffffff'; roundRect(ctx, cx - box / 2, boxY, box, box, 16); ctx.fill();
  ctx.strokeStyle = '#e2d3f8'; ctx.lineWidth = 2; roundRect(ctx, cx - box / 2, boxY, box, box, 16); ctx.stroke();
  const cell = (box - 20) / matrix.length;
  ctx.fillStyle = INK;
  matrix.forEach((row, rowIndex) => row.forEach((dark, colIndex) => { if (dark) ctx.fillRect(cx - box / 2 + 10 + colIndex * cell, boxY + 10 + rowIndex * cell, Math.ceil(cell * 100) / 100 + 0.4, Math.ceil(cell * 100) / 100 + 0.4); }));
  ctx.textBaseline = 'alphabetic';
  ctx.font = '800 30px ' + FONT; ctx.fillStyle = INK; spaced(ctx, data.code, cx, boxY + box + 46, 6, 'center');
  ctx.font = '600 12.5px ' + FONT; ctx.fillStyle = '#7a6a8e'; ctx.textAlign = 'center'; ctx.fillText(link.replace('https://', ''), cx, boxY + box + 68);
  ctx.font = '700 12.5px ' + FONT; ctx.fillStyle = DEEP; ctx.fillText(data.footer, cx, boxY + box + 92);
  // Ticket notches.
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(MAIN_W, 0, 22, 0, Math.PI * 2); ctx.fill(); ctx.beginPath(); ctx.arc(MAIN_W, H, 22, 0, Math.PI * 2); ctx.fill();
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Gambar voucher gagal dibuat.'))), 'image/jpeg', 0.92));
}
