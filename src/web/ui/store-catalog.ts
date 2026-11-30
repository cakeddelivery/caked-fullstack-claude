import qrcode from '../vendor/qrcode-generator.cjs';
import { get } from './api.js';
import { planCatalog, FOOTER_HEIGHT, GAP, HEADER_HEIGHT, SHEET, SIDE, BODY_TOP, CATEGORY_GAP, CATEGORY_HEIGHT, SECTION_GAP, itemWidth, nameFont, photoHeight, rowHeight, type CatalogItem } from './catalog-layout.js';
import { button, errorState, openDialog, skeleton, toast, withBusy } from './components.js';
import { h, mount } from './dom.js';
import { rupiah } from './format.js';
import { A4, A5, dataUrlToBytes, jpegToPdf } from './pdf-image.js';

// Catalog PDF and store QR (Owner, 30 Nov 2026): every Merchant can download a one-page A4 catalog of its store and a QR code
// that opens the store in the Marketplace. Both are drawn on a canvas from the same public data the Marketplace shows, so
// what a customer sees after scanning is what the catalog lists. No library: the QR encoder is vendored (MIT) and the PDF is
// a single JPEG page (see pdf-image.ts).

export type CatalogMerchant = { id: string; name: string; slug: string; merchant_type: 'FOOD' | 'SHOP'; logo_url?: string | null; rating_summary?: { average: number; count: number } | null };
export type CatalogBranch = { id: string; name: string; address: string; opens_at: string | null; closes_at: string | null };
type Branch = CatalogBranch;
type Product = { id: string; name: string; category: string | null; price: number; photo_urls: string[]; variants: { skus: { price: number; status: string }[] } | null; from_price: number | null };
type Item = CatalogItem & { id: string; priceLabel: string; soldOut: boolean; photoUrl: string | null };

const PURPLE = '#51159b';
const PURPLE_SOFT = '#efe6fb';
const ORANGE = '#f59b46';
const INK = '#3a3350';
const MUTED = '#7a7390';
const FONT = '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif';
const LOGO_URL = '/brand/logo-wide.png';
const TONES: [string, string, string][] = [['#efe6fb', '#e1d2f6', 'rgb(81 21 155 / 38%)'], ['#fff1e3', '#ffdcb8', 'rgb(168 100 26 / 50%)'], ['#e6f5ee', '#cfe9dc', 'rgb(31 107 70 / 45%)']];
/** Canvas pixels per sheet unit. The PDF uses 1.25 (about 150 dpi on A4: sharp text, small file for old phones); the on-screen preview uses 0.6. */
export const PDF_SCALE = 1.25;
export const PREVIEW_SCALE = 0.6;

const KIND_LABEL = { FOOD: 'Ed Food', SHOP: 'Ed Shop' } as const;

export const storeUrl = (origin: string, slug: string): string => origin.replace(/\/+$/, '') + '/toko/' + encodeURIComponent(slug);

/** The customer app's address (what the QR must open), whichever portal the Merchant is signed in on. */
export async function customerOrigin(): Promise<string> {
  try {
    const { data } = await get<{ portal?: { app_origin: string | null } }>('auth/capabilities', { anonymous: true });
    if (data.portal?.app_origin) return data.portal.app_origin;
  } catch { /* fall back to this address below */ }
  return window.location.origin;
}

export function qrMatrix(text: string): boolean[][] {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  return Array.from({ length: size }, (_row, y) => Array.from({ length: size }, (_cell, x) => code.isDark(y, x)));
}

// ---- Data --------------------------------------------------------------------------------------

async function loadBranches(merchantId: string): Promise<{ merchant: CatalogMerchant; branches: Branch[] }> {
  const { data } = await get<{ merchant: CatalogMerchant; branches: Branch[] }>('marketplace/merchants/' + merchantId + '/branches', { anonymous: true });
  return data;
}

/** Only products that are ready to order go into a catalog: a product whose every combination is sold out is left out (Owner, 30 Nov 2026). */
function toItems(products: Product[], fallbackCategory: string): Item[] {
  return products.map((product) => {
    const variants = Boolean(product.variants && product.variants.skus.length);
    const price = variants ? product.from_price : product.price;
    const soldOut = price === null;
    return {
      id: product.id, name: product.name, category: product.category?.trim() || fallbackCategory, soldOut, photoUrl: product.photo_urls[0] ?? null,
      priceLabel: soldOut ? 'Habis' : (variants ? 'Mulai ' : '') + rupiah(price).replace(/\s+/g, ''),
    };
  }).filter((item) => !item.soldOut);
}

async function loadItems(branchId: string, type: 'FOOD' | 'SHOP'): Promise<Item[]> {
  const { data } = await get<{ products: Product[] }>('marketplace/branches/' + branchId + '/products', { anonymous: true });
  return toItems(data.products, type === 'FOOD' ? 'Menu' : 'Produk');
}

// ---- Canvas drawing ----------------------------------------------------------------------------

type Ctx = CanvasRenderingContext2D;

function loadImage(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

function roundPath(ctx: Ctx, x: number, y: number, w: number, hgt: number, tl: number, tr = tl, br = tl, bl = tl): void {
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y); ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + hgt - br); ctx.arcTo(x + w, y + hgt, x + w - br, y + hgt, br);
  ctx.lineTo(x + bl, y + hgt); ctx.arcTo(x, y + hgt, x, y + hgt - bl, bl);
  ctx.lineTo(x, y + tl); ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

function cut(ctx: Ctx, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let value = text;
  while (value.length > 1 && ctx.measureText(value + '…').width > maxWidth) value = value.slice(0, -1);
  return value + '…';
}

function wrapLines(ctx: Ctx, text: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  const words = text.split(/\s+/).filter(Boolean);
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]!;
    const attempt = line ? line + ' ' + word : word;
    if (ctx.measureText(attempt).width <= maxWidth || !line) { line = attempt; continue; }
    lines.push(line);
    line = word;
    if (lines.length === maxLines - 1) { line = words.slice(index).join(' '); break; }
  }
  if (line) lines.push(line);
  return lines.slice(0, maxLines).map((value, index, all) => (index === all.length - 1 ? cut(ctx, value, maxWidth) : value));
}

function drawQr(ctx: Ctx, matrix: boolean[][], x: number, y: number, size: number, color: string): void {
  const cell = size / matrix.length;
  ctx.fillStyle = color;
  matrix.forEach((row, rowIndex) => row.forEach((dark, colIndex) => {
    // Slightly oversized cells so anti-aliasing never leaves hairline gaps between neighbours.
    if (dark) ctx.fillRect(x + colIndex * cell, y + rowIndex * cell, cell + 0.4, cell + 0.4);
  }));
}

function drawPackage(ctx: Ctx, cx: number, cy: number, size: number, color: string): void {
  const scale = size / 24;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(scale, scale);
  ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (const path of ['M16.5 9.4l-9-5.19', 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z', 'M3.27 6.96L12 12.01l8.73-5.05', 'M12 22.08V12']) ctx.stroke(new Path2D(path));
  ctx.restore();
}

function drawCover(ctx: Ctx, image: HTMLImageElement, x: number, y: number, w: number, hgt: number): void {
  const ratio = Math.max(w / image.naturalWidth, hgt / image.naturalHeight);
  const sw = w / ratio, sh = hgt / ratio;
  ctx.drawImage(image, (image.naturalWidth - sw) / 2, (image.naturalHeight - sh) / 2, sw, sh, x, y, w, hgt);
}

function drawChip(ctx: Ctx, text: string, x: number, y: number, fontSize: number, fill: string, ink: string, padX: number, height: number, align: 'left' | 'center' = 'left', fixedWidth?: number): number {
  ctx.font = '800 ' + fontSize + 'px ' + FONT;
  const width = fixedWidth ?? ctx.measureText(text).width + padX * 2;
  ctx.fillStyle = fill; roundPath(ctx, x, y, width, height, height / 2); ctx.fill();
  ctx.fillStyle = ink; ctx.textBaseline = 'middle'; ctx.textAlign = align === 'center' ? 'center' : 'left';
  ctx.fillText(text, align === 'center' ? x + width / 2 : x + padX, y + height / 2 + 1);
  return width;
}

function newSheet(width: number, height: number, scale: number): { canvas: HTMLCanvasElement; ctx: Ctx } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Peramban Tidak Mendukung Pembuatan Gambar.');
  ctx.scale(scale, scale);
  return { canvas, ctx };
}

async function ensureFonts(): Promise<void> {
  try { await Promise.all(['400', '700', '800'].map((weight) => document.fonts.load(weight + ' 20px "Plus Jakarta Sans"'))); } catch { /* the sans-serif fallback is fine */ }
}

function drawBand(ctx: Ctx, width: number, height: number, radius: number): void {
  ctx.save();
  roundPath(ctx, 0, 0, width, height, 0, 0, radius, radius);
  ctx.clip();
  ctx.fillStyle = PURPLE; ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = 'rgb(255 255 255 / 14%)'; ctx.beginPath(); ctx.arc(width * 0.96, -height * 0.1, height * 0.46, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgb(245 155 70 / 26%)'; ctx.beginPath(); ctx.arc(width * 0.55, height * 1.5, height * 0.34, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

export type CatalogOptions = {
  merchant: CatalogMerchant; branch: Branch; items: Item[]; showPrice: boolean; showQr: boolean; url: string; scale?: number;
};

/** The one-page A4 catalog. Returns the canvas and how many products did not fit (they are left out, never squeezed unreadably). */
export async function renderCatalog(options: CatalogOptions): Promise<{ canvas: HTMLCanvasElement; cut: number; shown: number }> {
  const { merchant, branch, showPrice, showQr } = options;
  await ensureFonts();
  const plan = planCatalog(options.items);
  const shownItems = plan.groups.flatMap((entry) => entry.items);
  const [logoWide, logoStore, ...photos] = await Promise.all([loadImage(LOGO_URL), loadImage(merchant.logo_url ?? null), ...shownItems.map((item) => loadImage(item.photoUrl))]);
  const photoOf = new Map(shownItems.map((item, index) => [item.id, photos[index] ?? null]));
  const { canvas, ctx } = newSheet(SHEET.width, SHEET.height, options.scale ?? PDF_SCALE);

  ctx.fillStyle = '#fbf9ff'; ctx.fillRect(0, 0, SHEET.width, SHEET.height);

  // ---- Header -------------------------------------------------------------------------------
  drawBand(ctx, SHEET.width, HEADER_HEIGHT, 45);
  const avatar = 125, avatarX = SIDE, avatarY = (HEADER_HEIGHT - avatar) / 2;
  ctx.fillStyle = '#fff3e6'; roundPath(ctx, avatarX, avatarY, avatar, avatar, 34); ctx.fill();
  if (logoStore) { ctx.save(); roundPath(ctx, avatarX, avatarY, avatar, avatar, 34); ctx.clip(); drawCover(ctx, logoStore, avatarX, avatarY, avatar, avatar); ctx.restore(); }
  else {
    ctx.fillStyle = '#a8641a'; ctx.font = '800 46px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(merchant.name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join(''), avatarX + avatar / 2, avatarY + avatar / 2 + 2);
  }
  ctx.strokeStyle = 'rgb(255 255 255 / 70%)'; ctx.lineWidth = 6; roundPath(ctx, avatarX, avatarY, avatar, avatar, 34); ctx.stroke();

  const qrCardW = 186, qrCardH = 220, qrCardX = SHEET.width - SIDE - qrCardW, qrCardY = (HEADER_HEIGHT - qrCardH) / 2 - 2;
  const textX = avatarX + avatar + 30;
  const textMax = (showQr ? qrCardX - 30 : SHEET.width - SIDE) - textX;
  drawChip(ctx, 'Katalog ' + KIND_LABEL[merchant.merchant_type], textX, 78, 16, ORANGE, '#4a2705', 18, 32);
  let nameSize = 52;
  ctx.font = '800 ' + nameSize + 'px ' + FONT;
  while (nameSize > 34 && ctx.measureText(merchant.name).width > textMax) { nameSize -= 2; ctx.font = '800 ' + nameSize + 'px ' + FONT; }
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(cut(ctx, merchant.name, textMax), textX, 170);
  ctx.font = '500 19px ' + FONT; ctx.fillStyle = '#e4d8f6';
  ctx.fillText(cut(ctx, branch.address, textMax), textX, 202);
  const hours = branch.opens_at && branch.closes_at ? 'Buka ' + branch.opens_at.slice(0, 5).replace(':', '.') + ' – ' + branch.closes_at.slice(0, 5).replace(':', '.') + ' WIB' : '';
  const rating = merchant.rating_summary && merchant.rating_summary.count > 0 ? '★ ' + merchant.rating_summary.average.toFixed(1).replace('.', ',') + ' (' + merchant.rating_summary.count + ' penilaian)' : '';
  const meta = [hours, rating].filter(Boolean).join(' · ');
  if (meta) ctx.fillText(cut(ctx, meta, textMax), textX, 228);

  if (showQr) {
    ctx.save();
    ctx.shadowColor = 'rgb(20 4 50 / 30%)'; ctx.shadowBlur = 26; ctx.shadowOffsetY = 10;
    ctx.fillStyle = '#ffffff'; roundPath(ctx, qrCardX, qrCardY, qrCardW, qrCardH, 30); ctx.fill();
    ctx.restore();
    drawQr(ctx, qrMatrix(options.url), qrCardX + 18, qrCardY + 18, 150, PURPLE);
    drawChip(ctx, 'SCAN & PESAN', qrCardX + 18, qrCardY + 18 + 150 + 10, 15, PURPLE, '#ffffff', 0, 30, 'center', 150);
  }

  // ---- Products -----------------------------------------------------------------------------
  const tier = plan.tier;
  const width = itemWidth(tier), photoH = photoHeight(tier), font = nameFont(tier);
  let y = HEADER_HEIGHT + BODY_TOP;
  plan.groups.forEach((entry, groupIndex) => {
    ctx.font = '800 ' + 20 * (tier.scale > 0.8 ? 1 : 0.9) + 'px ' + FONT;
    const label = entry.category.toUpperCase();
    const pillW = ctx.measureText(label).width + 52;
    ctx.fillStyle = PURPLE; roundPath(ctx, SIDE, y, pillW, CATEGORY_HEIGHT, CATEGORY_HEIGHT / 2); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(label, SIDE + 26, y + CATEGORY_HEIGHT / 2 + 1);
    const lineGradient = ctx.createLinearGradient(SIDE + pillW + 20, 0, SHEET.width - SIDE, 0);
    lineGradient.addColorStop(0, '#d9c9f0'); lineGradient.addColorStop(1, 'rgb(217 201 240 / 0%)');
    ctx.fillStyle = lineGradient; ctx.fillRect(SIDE + pillW + 20, y + CATEGORY_HEIGHT / 2 - 1.5, SHEET.width - SIDE * 2 - pillW - 20, 3);
    y += CATEGORY_HEIGHT + CATEGORY_GAP;
    const tone = TONES[groupIndex % TONES.length]!;
    entry.items.forEach((item, index) => {
      const col = index % tier.cols, row = Math.floor(index / tier.cols);
      const x = SIDE + col * (width + GAP), top = y + row * (rowHeight(tier) + GAP);
      ctx.save();
      ctx.shadowColor = 'rgb(81 21 155 / 14%)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 4;
      ctx.fillStyle = '#ffffff'; roundPath(ctx, x, top, width, rowHeight(tier), 24); ctx.fill();
      ctx.restore();
      ctx.strokeStyle = '#efe8fa'; ctx.lineWidth = 2.5; roundPath(ctx, x, top, width, rowHeight(tier), 24); ctx.stroke();
      ctx.save();
      roundPath(ctx, x, top, width, photoH, 24, 24, 0, 0); ctx.clip();
      const photo = photoOf.get(item.id) ?? null;
      if (photo) drawCover(ctx, photo, x, top, width, photoH);
      else {
        const gradient = ctx.createLinearGradient(x, top, x + width, top + photoH);
        gradient.addColorStop(0, tone[0]); gradient.addColorStop(1, tone[1]);
        ctx.fillStyle = gradient; ctx.fillRect(x, top, width, photoH);
        drawPackage(ctx, x + width / 2, top + photoH / 2 - 6, photoH * 0.36, tone[2]);
      }
      ctx.restore();
      if (showPrice) {
        const chipFont = 18.5 * tier.scale;
        ctx.font = '800 ' + chipFont + 'px ' + FONT;
        const chipW = Math.min(width - 20, ctx.measureText(item.priceLabel).width + 28 * tier.scale);
        drawChip(ctx, item.priceLabel, x + 12, top + photoH - 12 - 30 * tier.scale, chipFont, item.soldOut ? '#8b8599' : PURPLE, '#ffffff', 14 * tier.scale, 30 * tier.scale, 'center', chipW);
      }
      ctx.font = '700 ' + font + 'px ' + FONT; ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      wrapLines(ctx, item.name, width - 24, 2).forEach((line, lineIndex) => ctx.fillText(line, x + 12, top + photoH + 12 + font * (1 + lineIndex * 1.25)));
    });
    y += Math.ceil(entry.items.length / tier.cols) * rowHeight(tier) + (Math.ceil(entry.items.length / tier.cols) - 1) * GAP + SECTION_GAP;
  });
  if (!shownItems.length) {
    ctx.fillStyle = MUTED; ctx.font = '600 22px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('Pilih Minimal Satu Produk.', SHEET.width / 2, HEADER_HEIGHT + 200);
  }

  // ---- Footer -------------------------------------------------------------------------------
  const footTop = SHEET.height - FOOTER_HEIGHT;
  ctx.fillStyle = PURPLE; roundPath(ctx, 0, footTop, SHEET.width, FOOTER_HEIGHT, 50, 50, 0, 0); ctx.fill();
  let textLeft = SIDE;
  if (logoWide) {
    const logoH = 66, logoW = logoH * (logoWide.naturalWidth / logoWide.naturalHeight);
    ctx.drawImage(logoWide, SIDE, footTop + (FOOTER_HEIGHT - logoH) / 2 + 4, logoW, logoH);
    textLeft = SIDE + logoW + 34;
  }
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = '800 23px ' + FONT; ctx.fillStyle = '#ffffff';
  ctx.fillText('Pesan lewat Cak Ed Delivery', textLeft, footTop + 50);
  ctx.font = '500 19px ' + FONT; ctx.fillStyle = '#e4d8f6';
  const hint = 'Buka ' + options.url.replace(/^https?:\/\//, '') ;
  ctx.fillText(cut(ctx, hint, SHEET.width - SIDE - textLeft), textLeft, footTop + 80);

  return { canvas, cut: plan.cut, shown: plan.shown };
}

/** The QR poster (A5): store name, a big QR card and the address to type when scanning is not possible. */
export async function renderQrPoster(merchant: CatalogMerchant, url: string): Promise<HTMLCanvasElement> {
  await ensureFonts();
  const W = 1000, H = 1420;
  const [logoWide, logoStore] = await Promise.all([loadImage(LOGO_URL), loadImage(merchant.logo_url ?? null)]);
  const { canvas, ctx } = newSheet(W, H, PDF_SCALE);
  ctx.fillStyle = '#fbf9ff'; ctx.fillRect(0, 0, W, H);
  drawBand(ctx, W, 360, 70);
  if (logoWide) { const logoH = 84; ctx.drawImage(logoWide, (W - logoH * (logoWide.naturalWidth / logoWide.naturalHeight)) / 2, 44, logoH * (logoWide.naturalWidth / logoWide.naturalHeight), logoH); }
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  drawChip(ctx, 'Pesan Online ' + KIND_LABEL[merchant.merchant_type], W / 2 - 150, 164, 20, ORANGE, '#4a2705', 22, 40, 'center', 300);
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  let size = 64;
  ctx.font = '800 ' + size + 'px ' + FONT;
  while (size > 34 && ctx.measureText(merchant.name).width > W - 120) { size -= 2; ctx.font = '800 ' + size + 'px ' + FONT; }
  ctx.fillStyle = '#ffffff';
  ctx.fillText(cut(ctx, merchant.name, W - 120), W / 2, 268);
  ctx.font = '500 24px ' + FONT; ctx.fillStyle = '#e4d8f6';
  ctx.fillText('Scan untuk lihat menu dan pesan', W / 2, 312);

  const card = 640, cardX = (W - card) / 2, cardY = 410;
  ctx.save(); ctx.shadowColor = 'rgb(81 21 155 / 22%)'; ctx.shadowBlur = 44; ctx.shadowOffsetY = 14;
  ctx.fillStyle = '#ffffff'; roundPath(ctx, cardX, cardY, card, card, 56); ctx.fill(); ctx.restore();
  ctx.strokeStyle = PURPLE; ctx.lineWidth = 8; roundPath(ctx, cardX, cardY, card, card, 56); ctx.stroke();
  drawQr(ctx, qrMatrix(url), cardX + 96, cardY + 96, card - 192, PURPLE);
  // The store's logo sits on a white tile over the middle of the code (level M survives up to ~15% covered; this covers about 4%).
  if (logoStore) {
    const tile = 96;
    ctx.fillStyle = '#ffffff'; roundPath(ctx, W / 2 - tile / 2, cardY + card / 2 - tile / 2, tile, tile, 22); ctx.fill();
    ctx.save(); roundPath(ctx, W / 2 - tile / 2 + 6, cardY + card / 2 - tile / 2 + 6, tile - 12, tile - 12, 18); ctx.clip();
    drawCover(ctx, logoStore, W / 2 - tile / 2 + 6, cardY + card / 2 - tile / 2 + 6, tile - 12, tile - 12); ctx.restore();
  }
  drawChip(ctx, 'SCAN & PESAN', W / 2 - 170, cardY + card + 46, 26, PURPLE, '#ffffff', 0, 62, 'center', 340);
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.font = '700 26px ' + FONT; ctx.fillStyle = INK;
  ctx.fillText('Atau buka alamat ini di peramban:', W / 2, cardY + card + 168);
  ctx.font = '800 30px ' + FONT; ctx.fillStyle = PURPLE;
  ctx.fillText(cut(ctx, url.replace(/^https?:\/\//, ''), W - 120), W / 2, cardY + card + 212);
  ctx.fillStyle = PURPLE_SOFT; roundPath(ctx, 0, H - 120, W, 120, 50, 50, 0, 0); ctx.fill();
  ctx.font = '600 22px ' + FONT; ctx.fillStyle = MUTED;
  ctx.fillText('Pesanan diantar driver Cak Ed Delivery', W / 2, H - 52);
  return canvas;
}

/** The bare QR as a PNG: white margin, brand-purple modules, ready for stickers and packaging. */
export function renderQrPng(url: string): HTMLCanvasElement {
  const matrix = qrMatrix(url);
  const size = 1024, margin = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Peramban Tidak Mendukung Pembuatan Gambar.');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, size, size);
  drawQr(ctx, matrix, margin, margin, size - margin * 2, PURPLE);
  return canvas;
}

// ---- Download helpers --------------------------------------------------------------------------

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const slugName = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'toko';

function canvasPdf(canvas: HTMLCanvasElement, page: { width: number; height: number }, title: string): Blob {
  const bytes = jpegToPdf(dataUrlToBytes(canvas.toDataURL('image/jpeg', 0.8)), canvas.width, canvas.height, page, title);
  return new Blob([bytes.slice().buffer], { type: 'application/pdf' });
}

// ---- Dialog ------------------------------------------------------------------------------------

/** "Katalog Dan QR Toko": preview, choose what goes in, download the catalog (PDF), the QR (PNG), a QR poster (PDF), or copy the store link. */
export function openStoreCatalogDialog(merchant: CatalogMerchant): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(4));
  const dialog = openDialog({ title: 'Katalog Dan QR Toko', body, variant: 'drawer', guard: false });
  void (async () => {
    try {
      const [origin, loaded] = await Promise.all([customerOrigin(), loadBranches(merchant.id)]);
      if (!loaded.branches.length) { mount(body, errorState('Katalog Tersedia Setelah Cabang Toko Siap Menerima Order Marketplace.')); return; }
      draw(body, { ...merchant, ...loaded.merchant }, loaded.branches, storeUrl(origin, merchant.slug));
    } catch (error) {
      mount(body, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.'));
    }
  })();
  void dialog;
}

function draw(body: HTMLElement, merchant: CatalogMerchant, branches: Branch[], url: string): void {
  let branch = branches[0]!;
  let items: Item[] = [];
  const selected = new Set<string>();
  let showPrice = true, showQr = true;
  let busy = 0;
  const preview = h('img', { class: 'ce-catalog-preview', alt: 'Pratinjau Katalog' });
  const note = h('p', { class: 'ce-hint', role: 'status' });
  const list = h('div', { class: 'ce-check-list' });
  const branchSelect = h('select', { class: 'ce-input', 'aria-label': 'Cabang' }, ...branches.map((entry) => h('option', { value: entry.id }, entry.name)));

  const chosen = (): Item[] => items.filter((item) => selected.has(item.id));
  const refresh = async (): Promise<void> => {
    const ticket = ++busy;
    const result = await renderCatalog({ merchant, branch, items: chosen(), showPrice, showQr, url, scale: PREVIEW_SCALE });
    if (ticket !== busy) return;
    preview.src = result.canvas.toDataURL('image/jpeg', 0.8);
    note.textContent = result.cut > 0 ? result.cut + ' Produk Terakhir Tidak Muat Di 1 Halaman A4. Kurangi Pilihan Produk.' : 'Selalu 1 Halaman A4 · ' + result.shown + ' Produk.';
  };
  const loadBranch = async (): Promise<void> => {
    mount(list, skeleton(2));
    items = await loadItems(branch.id, merchant.merchant_type);
    selected.clear();
    for (const item of items) selected.add(item.id);
    mount(list, items.length ? items.map((item) => {
      const input = h('input', { type: 'checkbox', checked: selected.has(item.id) }) as HTMLInputElement;
      input.addEventListener('change', () => { if (input.checked) selected.add(item.id); else selected.delete(item.id); void refresh(); });
      return h('label', { class: 'ce-check' }, input, h('span', null, item.name));
    }) : h('p', { class: 'ce-muted' }, 'Cabang Ini Belum Punya Produk.'));
    await refresh();
  };
  branchSelect.addEventListener('change', () => { branch = branches.find((entry) => entry.id === branchSelect.value) ?? branch; void loadBranch(); });

  const toggle = (label: string, initial: boolean, onChange: (value: boolean) => void): HTMLElement => {
    const input = h('input', { type: 'checkbox', checked: initial }) as HTMLInputElement;
    input.addEventListener('change', () => { onChange(input.checked); void refresh(); });
    return h('label', { class: 'ce-check' }, input, h('span', null, label));
  };

  const run = (target: HTMLButtonElement, work: () => Promise<void>): void => {
    void withBusy(target, work, (error) => toast(error.message, 'error')).catch((error: unknown) => toast(error instanceof Error ? error.message : 'Gagal Membuat File.', 'error'));
  };
  const pdfButton = button('Download Katalog PDF', { variant: 'primary', icon: 'download', full: true });
  pdfButton.addEventListener('click', () => run(pdfButton, async () => {
    const result = await renderCatalog({ merchant, branch, items: chosen(), showPrice, showQr, url });
    saveBlob(canvasPdf(result.canvas, A4, 'Katalog ' + merchant.name), 'katalog-' + slugName(merchant.name) + '.pdf');
    toast('Katalog PDF Diunduh.', 'success');
  }));
  const qrButton = button('Download QR (PNG)', { icon: 'download', full: true });
  qrButton.addEventListener('click', () => run(qrButton, async () => {
    await new Promise<void>((resolve, reject) => renderQrPng(url).toBlob((blob) => { if (!blob) { reject(new Error('Gambar Tidak Dapat Dibuat.')); return; } saveBlob(blob, 'qr-' + slugName(merchant.name) + '.png'); resolve(); }, 'image/png'));
    toast('QR Diunduh.', 'success');
  }));
  const posterButton = button('Download Poster QR (PDF)', { icon: 'download', full: true });
  posterButton.addEventListener('click', () => run(posterButton, async () => {
    saveBlob(canvasPdf(await renderQrPoster(merchant, url), A5, 'Poster QR ' + merchant.name), 'poster-qr-' + slugName(merchant.name) + '.pdf');
    toast('Poster QR Diunduh.', 'success');
  }));
  const copyButton = button('Salin Tautan Toko', { icon: 'file', full: true });
  copyButton.addEventListener('click', () => {
    void navigator.clipboard.writeText(url).then(() => toast('Tautan Toko Disalin.', 'success'), () => toast(url, 'info'));
  });

  mount(body,
    branches.length > 1 ? h('label', { class: 'ce-stack' }, h('small', { class: 'ce-hint' }, 'Cabang'), branchSelect) : null,
    preview, note,
    h('div', { class: 'ce-stack' }, toggle('Tampilkan Harga', true, (value) => { showPrice = value; }), toggle('Tampilkan QR Di Kop Katalog', true, (value) => { showQr = value; })),
    h('div', { class: 'ce-stack' }, h('strong', null, 'Produk Yang Dimasukkan'), list),
    h('div', { class: 'ce-stack' }, pdfButton, qrButton, posterButton, copyButton),
    h('small', { class: 'ce-hint' }, 'QR Membuka Toko Ini Di ' + url.replace(/^https?:\/\//, '') + '. QR Tetap Berlaku Walau Menu Atau Harga Berubah.'));
  void loadBranch().catch((error: unknown) => mount(list, errorState(error instanceof Error ? error.message : 'Produk Tidak Dapat Dimuat.')));
}

// ---- Customer side: fixed catalog, no settings ----------------------------------------------------

/** "Katalog Toko" for a Customer: the same one-page catalog with price and QR, ready products only, nothing to configure. Download it as a PDF or
 * share it (the PDF itself where the phone allows, otherwise the store link) to a WhatsApp group. */
export function openCustomerCatalogDialog(merchant: CatalogMerchant, branch: CatalogBranch): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(4));
  openDialog({ title: 'Katalog ' + merchant.name, body, variant: 'sheet', guard: false });
  void (async () => {
    try {
      const items = await loadItems(branch.id, merchant.merchant_type);
      if (!items.length) { mount(body, errorState('Belum Ada Produk Yang Tersedia Untuk Dibuat Katalog.')); return; }
      const url = storeUrl(window.location.origin, merchant.slug);
      const result = await renderCatalog({ merchant, branch, items, showPrice: true, showQr: true, url, scale: PREVIEW_SCALE });
      const filename = 'katalog-' + slugName(merchant.name) + '.pdf';
      // The print-size sheet is drawn only when needed, so opening the dialog stays light on older phones.
      const makePdf = async (): Promise<Blob> => canvasPdf((await renderCatalog({ merchant, branch, items, showPrice: true, showQr: true, url })).canvas, A4, 'Katalog ' + merchant.name);
      const text = '*' + merchant.name + '*\nLihat menu dan pesan online lewat Cak Ed Delivery:\n' + url + '\n\nKatalog lengkap ada di file PDF terlampir.';
      const download = button('Download Katalog PDF', { variant: 'primary', icon: 'download', full: true });
      download.addEventListener('click', () => { void withBusy(download, async () => { saveBlob(await makePdf(), filename); toast('Katalog PDF Diunduh.', 'success'); }, (error) => toast(error.message, 'error')).catch(() => toast('Gagal Membuat File.', 'error')); });
      const share = button('Bagikan Ke WhatsApp', { icon: 'whatsapp', full: true });
      share.addEventListener('click', () => {
        void withBusy(share, async () => {
          const file = new File([await makePdf()], filename, { type: 'application/pdf' });
          try {
            if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Katalog ' + merchant.name, text }); return; }
          } catch (error) { if (error instanceof DOMException && error.name === 'AbortError') return; }
          const linkText = '*' + merchant.name + '*\nLihat menu dan pesan online lewat Cak Ed Delivery:\n' + url;
          window.open('https://wa.me/?text=' + encodeURIComponent(linkText), '_blank', 'noopener');
        }, (error) => toast(error.message, 'error')).catch(() => toast('Gagal Membuat File.', 'error'));
      });
      mount(body,
        h('img', { class: 'ce-catalog-preview', alt: 'Pratinjau Katalog', src: result.canvas.toDataURL('image/jpeg', 0.8) }),
        result.cut > 0 ? h('small', { class: 'ce-hint' }, 'Katalog Memuat ' + result.shown + ' Dari ' + (result.shown + result.cut) + ' Produk Agar Tetap 1 Halaman.') : null,
        h('div', { class: 'ce-stack' }, download, share),
        h('small', { class: 'ce-hint' }, 'Berisi produk yang masih tersedia. Di WhatsApp Yang Tidak Bisa Melampirkan File, Yang Dibagikan Adalah Tautan Toko.'));
    } catch (error) {
      mount(body, errorState(error instanceof Error ? error.message : 'Katalog Tidak Dapat Dibuat.'));
    }
  })();
}
