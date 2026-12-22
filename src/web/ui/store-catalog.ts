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
const INK = '#2b2740';
const LINE = '#e6e2ee';
const MUTED = '#7a7390';
const FONT = '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif';
const LOGO_URL = '/brand/logo-wide.png';
const LOGO_WHITE_URL = '/brand/logo-cak-ed-putih.png';
const TAGLINE_URL = '/brand/tagline-adacaked.png';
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

// ---- Print-style sheets (for Art Paper): stronger colour, square edges, label-style prices ---------

const MUSTARD = '#f4c13d';
type PrintArgs = { theme: 'blok' | 'klasik' | 'ungu'; merchant: CatalogMerchant; branch: Branch; url: string; plan: ReturnType<typeof planCatalog<Item>>; photoOf: Map<string, HTMLImageElement | null>; logoStore: HTMLImageElement | null; logoWide: HTMLImageElement | null; logoWhite?: HTMLImageElement | null; tagline?: HTMLImageElement | null; showPrice: boolean; showQr: boolean };

function spaced(ctx: Ctx, value: string): void { try { ctx.letterSpacing = value; } catch { /* engines without letter spacing print the text unspaced */ } }

function drawPrintSheet(ctx: Ctx, a: PrintArgs): void {
  const { theme, merchant, branch, plan, photoOf, logoStore, logoWide } = a;
  const W = SHEET.width, H = SHEET.height;
  const solid = theme === 'blok', night = theme === 'ungu', classic = theme === 'klasik';
  const onDark = solid || night;
  const pageBg = classic ? '#fffaf0' : solid ? '#fbf8f1' : PURPLE;
  const warmLine = '#e4d9c3';
  ctx.fillStyle = pageBg; ctx.fillRect(0, 0, W, H);

  // Header
  if (solid) { ctx.fillStyle = PURPLE; ctx.fillRect(0, 0, W, HEADER_HEIGHT); ctx.fillStyle = MUSTARD; ctx.fillRect(0, HEADER_HEIGHT, W, 6); }
  if (classic) { ctx.fillStyle = PURPLE; ctx.fillRect(0, 0, W, 6); }
  const avatar = 84, avatarX = SIDE, avatarY = 50;
  ctx.fillStyle = onDark ? '#ffffff' : PURPLE_SOFT; ctx.beginPath(); ctx.arc(avatarX + avatar / 2, avatarY + avatar / 2, avatar / 2, 0, Math.PI * 2); ctx.fill();
  if (logoStore) { ctx.save(); ctx.beginPath(); ctx.arc(avatarX + avatar / 2, avatarY + avatar / 2, avatar / 2, 0, Math.PI * 2); ctx.clip(); drawCover(ctx, logoStore, avatarX, avatarY, avatar, avatar); ctx.restore(); }
  else {
    ctx.fillStyle = PURPLE; ctx.font = '800 30px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(merchant.name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join(''), avatarX + avatar / 2, avatarY + avatar / 2 + 2);
  }
  const qrSize = 104, qrX = W - SIDE - qrSize, qrY = classic ? 40 : 38;
  const left = avatarX + avatar + 24;
  const textMax = (a.showQr ? qrX - 28 : W - SIDE) - left;
  const centerX = classic ? (left + (a.showQr ? qrX - 24 : W - SIDE)) / 2 : left;
  ctx.textAlign = classic ? 'center' : 'left'; ctx.textBaseline = 'alphabetic';
  spaced(ctx, '2px');
  ctx.font = '800 14px ' + FONT; ctx.fillStyle = onDark ? MUSTARD : '#a8741a';
  ctx.fillText('KATALOG ' + KIND_LABEL[merchant.merchant_type].toUpperCase(), centerX, 72);
  spaced(ctx, '0px');
  let nameSize = 42;
  ctx.font = '800 ' + nameSize + 'px ' + FONT;
  while (nameSize > 26 && ctx.measureText(merchant.name).width > textMax) { nameSize -= 2; ctx.font = '800 ' + nameSize + 'px ' + FONT; }
  ctx.fillStyle = onDark ? '#ffffff' : '#34105f';
  ctx.fillText(cut(ctx, merchant.name, textMax), centerX, 118);
  const hours = branch.opens_at && branch.closes_at ? 'Buka ' + branch.opens_at.slice(0, 5).replace(':', '.') + ' – ' + branch.closes_at.slice(0, 5).replace(':', '.') + ' WIB' : '';
  const rating = merchant.rating_summary && merchant.rating_summary.count > 0 ? '★ ' + merchant.rating_summary.average.toFixed(1).replace('.', ',') + ' (' + merchant.rating_summary.count + ')' : '';
  const meta = [hours, rating].filter(Boolean).join('   ·   ');
  if (meta) { ctx.font = '600 21px ' + FONT; ctx.fillStyle = onDark ? '#e2d3f6' : MUTED; ctx.fillText(cut(ctx, meta, textMax), centerX, 152); }
  if (a.showQr) {
    if (onDark) { ctx.fillStyle = '#ffffff'; roundPath(ctx, qrX - 12, qrY - 10, qrSize + 24, qrSize + 50, 8); ctx.fill(); }
    drawQr(ctx, qrMatrix(a.url), qrX, qrY, qrSize, PURPLE);
    spaced(ctx, '1.5px');
    ctx.font = '800 12px ' + FONT; ctx.fillStyle = onDark ? PURPLE : MUTED; ctx.textAlign = 'center';
    ctx.fillText('SCAN & PESAN', qrX + qrSize / 2, qrY + qrSize + 24);
    spaced(ctx, '0px');
  }
  if (classic) { ctx.fillStyle = PURPLE; ctx.fillRect(SIDE, HEADER_HEIGHT - 16, W - SIDE * 2, 4); ctx.fillStyle = '#cdbd98'; ctx.fillRect(SIDE, HEADER_HEIGHT - 8, W - SIDE * 2, 1.5); }
  if (night) { ctx.fillStyle = MUSTARD; ctx.fillRect(SIDE, HEADER_HEIGHT - 6, W - SIDE * 2, 3); }

  // Products
  const tier = plan.tier;
  const width = itemWidth(tier), photoH = photoHeight(tier), font = nameFont(tier), rowH = rowHeight(tier);
  let y = HEADER_HEIGHT + BODY_TOP + (solid ? 6 : 0);
  plan.groups.forEach((entry) => {
    const label = entry.category.toUpperCase();
    ctx.font = '800 15px ' + FONT; spaced(ctx, '2px'); ctx.textBaseline = 'alphabetic';
    const labelW = ctx.measureText(cut(ctx, label, W - SIDE * 2 - 80)).width;
    const shown = cut(ctx, label, W - SIDE * 2 - 80);
    if (classic) {
      const startX = (W - labelW) / 2;
      ctx.fillStyle = '#cdbd98'; ctx.fillRect(SIDE, y + 14, startX - SIDE - 18, 1.5); ctx.fillRect(startX + labelW + 18, y + 14, W - SIDE - (startX + labelW + 18), 1.5);
      ctx.fillStyle = PURPLE; ctx.textAlign = 'left'; ctx.fillText(shown, startX, y + 20);
    } else {
      const tabW = labelW + 36;
      ctx.fillStyle = night ? MUSTARD : PURPLE; roundPath(ctx, SIDE, y, tabW, 30, 3); ctx.fill();
      ctx.fillStyle = night ? '#2b2740' : '#ffffff'; ctx.textAlign = 'left'; ctx.fillText(shown, SIDE + 18, y + 21);
      ctx.fillStyle = night ? MUSTARD : PURPLE; ctx.fillRect(SIDE + tabW, y + 14, W - SIDE * 2 - tabW, 2);
    }
    spaced(ctx, '0px');
    y += CATEGORY_HEIGHT + CATEGORY_GAP;
    entry.items.forEach((item, index) => {
      const col = index % tier.cols, row = Math.floor(index / tier.cols);
      const x = SIDE + col * (width + GAP), top = y + row * (rowH + GAP);
      ctx.fillStyle = '#ffffff'; roundPath(ctx, x, top, width, rowH, 6); ctx.fill();
      ctx.save(); roundPath(ctx, x, top, width, photoH, 6, 6, 0, 0); ctx.clip();
      const photo = photoOf.get(item.id) ?? null;
      if (photo) drawCover(ctx, photo, x, top, width, photoH);
      else { ctx.fillStyle = night ? '#ece5f6' : '#f2ecdf'; ctx.fillRect(x, top, width, photoH); drawPackage(ctx, x + width / 2, top + photoH / 2, photoH * 0.34, night ? '#bfb0d8' : '#cfc3a8'); }
      ctx.restore();
      if (!night) { ctx.strokeStyle = classic || solid ? warmLine : 'transparent'; ctx.lineWidth = 1.5; roundPath(ctx, x + 0.75, top + 0.75, width - 1.5, rowH - 1.5, 6); ctx.stroke(); }
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = '700 ' + font + 'px ' + FONT; ctx.fillStyle = INK;
      const lines = wrapLines(ctx, item.name, width - 20, 2);
      if (classic) {
        lines.forEach((line, lineIndex) => ctx.fillText(line, x + 10, top + photoH + 12 + font * (0.95 + lineIndex * 1.25)));
        if (a.showPrice) { ctx.font = '800 17px ' + FONT; ctx.fillStyle = PURPLE; ctx.fillText(cut(ctx, item.priceLabel, width - 20), x + 10, top + rowH - 11); }
      } else {
        const block = lines.length * font * 1.25, start = photoH + (84 - block) / 2;
        lines.forEach((line, lineIndex) => ctx.fillText(line, x + 10, top + start + font * (0.95 + lineIndex * 1.25)));
        if (a.showPrice) {
          ctx.font = '800 16px ' + FONT;
          const label2 = cut(ctx, item.priceLabel, width - 30);
          const tagW = ctx.measureText(label2).width + 22;
          ctx.fillStyle = MUSTARD; roundPath(ctx, x, top + photoH - 28, tagW, 28, 0, 6, 0, 0); ctx.fill();
          ctx.fillStyle = '#2b2740'; ctx.textBaseline = 'middle'; ctx.fillText(label2, x + 11, top + photoH - 13); ctx.textBaseline = 'alphabetic';
        }
      }
    });
    y += Math.ceil(entry.items.length / tier.cols) * rowH + (Math.ceil(entry.items.length / tier.cols) - 1) * GAP + SECTION_GAP;
  });

  // Footer
  const footTop = H - FOOTER_HEIGHT;
  if (onDark) { ctx.fillStyle = solid ? PURPLE : '#3b0d73'; ctx.fillRect(0, footTop, W, FOOTER_HEIGHT); }
  else { ctx.fillStyle = PURPLE; ctx.fillRect(SIDE, footTop, W - SIDE * 2, 4); ctx.fillStyle = '#cdbd98'; ctx.fillRect(SIDE, footTop + 8, W - SIDE * 2, 1.5); }
  if (logoWide) {
    const logoH = 38, logoW = logoH * (logoWide.naturalWidth / logoWide.naturalHeight);
    if (onDark) { ctx.fillStyle = '#ffffff'; roundPath(ctx, SIDE - 4, footTop + 14, logoW + 22, FOOTER_HEIGHT - 28, 8); ctx.fill(); }
    ctx.drawImage(logoWide, onDark ? SIDE + 7 : SIDE, footTop + (FOOTER_HEIGHT - logoH) / 2 + (onDark ? 0 : 3), logoW, logoH);
  }
  ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
  ctx.font = '800 17px ' + FONT; ctx.fillStyle = onDark ? '#ffffff' : INK;
  ctx.fillText('Pesan lewat Cak Ed Delivery', W - SIDE, footTop + 40);
  ctx.font = '500 14px ' + FONT; ctx.fillStyle = onDark ? '#dccaf3' : MUTED;
  ctx.fillText(a.url.replace(/^https?:\/\//, ''), W - SIDE, footTop + 62);
}

// ---- Festive print sheets: wave edges, ribbon and small ornaments ----------------------------------

type FestiveArgs = Omit<PrintArgs, 'theme'> & { theme: 'gelombang' | 'gelombang-ungu' | 'pita' | 'mitra' };

const ICONS = {
  utensils: ['M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2', 'M7 2v20', 'M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7'],
  coffee: ['M10 2v2', 'M14 2v2', 'M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1', 'M6 2v2'],
  bag: ['M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z', 'M3 6h18', 'M16 10a4 4 0 0 1-8 0'],
  box: ['M16.5 9.4l-9-5.19', 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z', 'M3.27 6.96L12 12.01l8.73-5.05', 'M12 22.08V12'],
} as const;

function drawIcon(ctx: Ctx, paths: readonly string[], cx: number, cy: number, size: number, color: string, lineWidth: number, turns: number): void {
  ctx.save();
  ctx.translate(cx, cy); ctx.rotate(turns); ctx.scale(size / 24, size / 24); ctx.translate(-12, -12);
  ctx.strokeStyle = color; ctx.lineWidth = lineWidth; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (const path of paths) ctx.stroke(new Path2D(path));
  ctx.restore();
}

/** A closed shape under a sine wave: used for the header and footer edges. `down` fills below the wave, otherwise above it. */
function waveShape(ctx: Ctx, base: number, amplitude: number, length: number, phase: number, down: boolean, fill: string | CanvasGradient): void {
  ctx.beginPath();
  ctx.moveTo(0, down ? SHEET.height : 0);
  for (let x = 0; x <= SHEET.width + 4; x += 4) ctx.lineTo(x, base + amplitude * Math.sin((x / length) * Math.PI * 2 + phase));
  ctx.lineTo(SHEET.width, down ? SHEET.height : 0);
  ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
}

function drawFestiveSheet(ctx: Ctx, a: FestiveArgs): void {
  const { theme, merchant, branch, plan, photoOf, logoStore, logoWide, logoWhite, tagline } = a;
  const W = SHEET.width, H = SHEET.height;
  const ribbon = theme === 'pita', night = theme === 'gelombang-ungu', mitra = theme === 'mitra';
  const AMBER = '#f59e0b', ORANGE = '#ea580c';
  const dark = '#3b0d73', warm = '#e0a82a';
  const icons = merchant.merchant_type === 'FOOD' ? [ICONS.utensils, ICONS.coffee] : [ICONS.bag, ICONS.box];
  ctx.fillStyle = night ? PURPLE : mitra ? '#fffdf8' : '#fbf8f1'; ctx.fillRect(0, 0, W, H);
  // A faint dot texture over the whole sheet; cards and bands cover it where they sit.
  ctx.fillStyle = night ? 'rgb(255 255 255 / 7%)' : 'rgb(81 21 155 / 7%)';
  for (let dy = 12; dy < H; dy += 26) for (let dx = 12 + ((dy / 26) % 2) * 13; dx < W; dx += 26) { ctx.beginPath(); ctx.arc(dx, dy, 1.6, 0, Math.PI * 2); ctx.fill(); }

  const hours = branch.opens_at && branch.closes_at ? 'Buka ' + branch.opens_at.slice(0, 5).replace(':', '.') + ' – ' + branch.closes_at.slice(0, 5).replace(':', '.') + ' WIB' : '';
  const rating = merchant.rating_summary && merchant.rating_summary.count > 0 ? '★ ' + merchant.rating_summary.average.toFixed(1).replace('.', ',') + ' (' + merchant.rating_summary.count + ')' : '';
  const meta = [hours, rating].filter(Boolean).join('   ·   ');
  const initials = merchant.name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('');
  const kind = 'KATALOG ' + KIND_LABEL[merchant.merchant_type].toUpperCase();
  const qrSize = 104, qrX = W - SIDE - qrSize, qrY = mitra ? 26 : 38;

  const avatarAt = (cx: number, cy: number, r: number, ring: string): void => {
    ctx.fillStyle = ring; ctx.beginPath(); ctx.arc(cx, cy, r + 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = PURPLE_SOFT; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    if (logoStore) { ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip(); drawCover(ctx, logoStore, cx - r, cy - r, r * 2, r * 2); ctx.restore(); }
    else { ctx.fillStyle = PURPLE; ctx.font = '800 ' + Math.round(r * 0.72) + 'px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(initials, cx, cy + 2); }
  };

  if (!ribbon) {
    // ---- Wave header ----
    const base = mitra ? HEADER_HEIGHT - 6 : HEADER_HEIGHT - 20;
    if (mitra) {
      const grad = ctx.createLinearGradient(0, 0, W, HEADER_HEIGHT);
      grad.addColorStop(0, '#380b73'); grad.addColorStop(0.52, '#51159b'); grad.addColorStop(1, '#7e22ce');
      waveShape(ctx, base + 12, 9, 260, 1.1, false, AMBER);
      waveShape(ctx, base, 9, 260, 0, false, grad);
    } else if (!night) {
      waveShape(ctx, base + 11, 8, 190, 1.1, false, MUSTARD);
      waveShape(ctx, base, 8, 190, 0, false, PURPLE);
    } else {
      ctx.fillStyle = '#4a118c'; ctx.fillRect(0, 0, W, 0);
      waveShape(ctx, base, 8, 190, 0, false, dark);
      waveShape(ctx, base + 12, 8, 190, 1.1, false, PURPLE);
      // The mustard wave sits on the lighter edge so the dark header band has a clear outline.
      ctx.strokeStyle = MUSTARD; ctx.lineWidth = 3; ctx.beginPath();
      for (let x = 0; x <= W + 4; x += 4) { const yy = base + 12 + 8 * Math.sin((x / 190) * Math.PI * 2 + 1.1); if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy); }
      ctx.stroke();
    }
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, HEADER_HEIGHT - 10); ctx.clip();
    ctx.strokeStyle = 'rgb(255 255 255 / 12%)'; ctx.lineWidth = 2;
    for (const r of [96, 134, 172]) { ctx.beginPath(); ctx.arc(W * 0.66, -30, r, 0, Math.PI * 2); ctx.stroke(); }
    ctx.fillStyle = 'rgb(255 255 255 / 6%)'; ctx.beginPath(); ctx.arc(W - 10, 176, 96, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(30, 190, 70, 0, Math.PI * 2); ctx.fill();
    if (!mitra) {
      drawIcon(ctx, icons[0]!, W * 0.60, 118, 84, 'rgb(255 255 255 / 15%)', 1.5, -0.25);
      drawIcon(ctx, icons[1]!, W * 0.73, 92, 64, 'rgb(255 255 255 / 15%)', 1.7, 0.2);
    }
    ctx.fillStyle = MUSTARD;
    for (const [dx, dy, r] of [[560, 38, 5], [705, 30, 3], [790, 150, 4]] as const) { ctx.beginPath(); ctx.arc(dx, dy, r, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
    if (mitra) {
      // Tilted rounded-square avatar in an amber frame.
      ctx.save(); ctx.translate(SIDE + 46, 88); ctx.rotate(-0.035);
      const ag = ctx.createLinearGradient(-46, -46, 46, 46); ag.addColorStop(0, '#fcd34d'); ag.addColorStop(0.5, AMBER); ag.addColorStop(1, ORANGE);
      ctx.fillStyle = ag; roundPath(ctx, -46, -46, 92, 92, 18); ctx.fill();
      ctx.fillStyle = '#ffffff'; roundPath(ctx, -42, -42, 84, 84, 15); ctx.fill();
      if (logoStore) { ctx.save(); roundPath(ctx, -42, -42, 84, 84, 15); ctx.clip(); drawCover(ctx, logoStore, -42, -42, 84, 84); ctx.restore(); }
      else { ctx.fillStyle = PURPLE; ctx.font = '800 34px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(initials, 0, 2); }
      ctx.restore();
    } else avatarAt(SIDE + 42, 98, 42, '#ffffff');
    const left = SIDE + 42 * 2 + (mitra ? 40 : 28), textMax = (a.showQr ? qrX - (mitra ? 40 : 28) : W - SIDE) - left;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; spaced(ctx, '2px');
    if (mitra) {
      ctx.font = '800 13px ' + FONT;
      const kw = ctx.measureText(kind).width + 28;
      ctx.fillStyle = AMBER; roundPath(ctx, left, 44, kw, 26, 13); ctx.fill();
      ctx.fillStyle = '#2b1245'; ctx.fillText(kind, left + 14, 62); spaced(ctx, '0px');
    } else { ctx.font = '800 14px ' + FONT; ctx.fillStyle = MUSTARD; ctx.fillText(kind, left, 70); spaced(ctx, '0px'); }
    let size = 42; ctx.font = '800 ' + size + 'px ' + FONT;
    while (size > 26 && ctx.measureText(merchant.name).width > textMax) { size -= 2; ctx.font = '800 ' + size + 'px ' + FONT; }
    ctx.fillStyle = '#ffffff'; ctx.fillText(cut(ctx, merchant.name, textMax), left, mitra ? 108 : 116);
    if (mitra) {
      let px = left; ctx.font = '700 17px ' + FONT; ctx.textBaseline = 'middle';
      for (const [text, bg, fg] of [[hours, 'rgb(255 255 255 / 16%)', '#ffffff'], [rating, 'rgb(245 158 11 / 28%)', '#fde68a']] as const) {
        if (!text) continue;
        const pw = ctx.measureText(text).width + 28;
        ctx.fillStyle = bg; roundPath(ctx, px, 124, pw, 30, 10); ctx.fill();
        ctx.fillStyle = fg; ctx.fillText(text, px + 14, 140); px += pw + 10;
      }
      ctx.textBaseline = 'alphabetic';
    } else if (meta) { ctx.font = '600 21px ' + FONT; ctx.fillStyle = '#e2d3f6'; ctx.fillText(cut(ctx, meta, textMax), left, 150); }
    if (a.showQr) {
      ctx.save();
      if (mitra) { ctx.translate(qrX + qrSize / 2, qrY + 70); ctx.rotate(0.026); ctx.translate(-(qrX + qrSize / 2), -(qrY + 70)); }
      ctx.fillStyle = '#ffffff'; roundPath(ctx, qrX - 12, qrY - 10, qrSize + 24, qrSize + 46, mitra ? 16 : 12); ctx.fill();
      if (mitra) { ctx.strokeStyle = '#fcd34d'; ctx.lineWidth = 3; roundPath(ctx, qrX - 11, qrY - 9, qrSize + 22, qrSize + 44, 15); ctx.stroke(); }
      drawQr(ctx, qrMatrix(a.url), qrX, qrY, qrSize, PURPLE);
      spaced(ctx, '1.5px'); ctx.font = '800 12px ' + FONT; ctx.fillStyle = PURPLE; ctx.textAlign = 'center'; ctx.fillText('SCAN & PESAN', qrX + qrSize / 2, qrY + qrSize + 24); spaced(ctx, '0px');
      ctx.restore();
    }
  } else {
    // ---- Ribbon header ----
    ctx.fillStyle = '#efe7fa'; ctx.beginPath(); ctx.arc(0, 0, 150, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fbe6a6'; ctx.beginPath(); ctx.arc(W, 0, 110, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgb(81 21 155 / 18%)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 186, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.arc(W, 0, 146, 0, Math.PI * 2); ctx.stroke();
    drawIcon(ctx, icons[0]!, 66, 66, 54, 'rgb(81 21 155 / 28%)', 1.6, -0.2);
    drawIcon(ctx, icons[1]!, W - 62, 62, 48, 'rgb(168 100 26 / 38%)', 1.7, 0.2);
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; spaced(ctx, '3px');
    ctx.font = '800 14px ' + FONT; ctx.fillStyle = '#a8741a'; ctx.fillText(kind, W / 2, 46); spaced(ctx, '0px');
    const rx = SIDE + 30, rw = W - (SIDE + 30) * 2, ry = 62, rh = 68;
    ctx.fillStyle = dark; // folded tails
    ctx.beginPath(); ctx.moveTo(SIDE - 14, ry + 14); ctx.lineTo(rx + 22, ry + 14); ctx.lineTo(rx + 22, ry + rh + 14); ctx.lineTo(SIDE - 14, ry + rh + 14); ctx.lineTo(SIDE + 12, ry + rh / 2 + 14); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(W - SIDE + 14, ry + 14); ctx.lineTo(rx + rw - 22, ry + 14); ctx.lineTo(rx + rw - 22, ry + rh + 14); ctx.lineTo(W - SIDE + 14, ry + rh + 14); ctx.lineTo(W - SIDE - 12, ry + rh / 2 + 14); ctx.closePath(); ctx.fill();
    ctx.fillStyle = PURPLE; ctx.fillRect(rx, ry, rw, rh);
    ctx.fillStyle = dark; ctx.beginPath(); ctx.moveTo(rx, ry + rh); ctx.lineTo(rx + 22, ry + rh); ctx.lineTo(rx + 22, ry + rh + 14); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(rx + rw, ry + rh); ctx.lineTo(rx + rw - 22, ry + rh); ctx.lineTo(rx + rw - 22, ry + rh + 14); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = MUSTARD; ctx.lineWidth = 2; ctx.setLineDash([8, 6]); ctx.strokeRect(rx + 8, ry + 8, rw - 16, rh - 16); ctx.setLineDash([]);
    const nameLeft = rx + 22 + 96, nameMax = rx + rw - 40 - nameLeft;
    let size = 38; ctx.font = '800 ' + size + 'px ' + FONT;
    while (size > 24 && ctx.measureText(merchant.name).width > nameMax) { size -= 2; ctx.font = '800 ' + size + 'px ' + FONT; }
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.fillText(cut(ctx, merchant.name, nameMax), (nameLeft + rx + rw - 40) / 2, ry + rh / 2 + size * 0.34);
    avatarAt(rx + 22 + 44, ry + rh / 2 + 2, 34, '#ffffff');
    if (meta) {
      ctx.font = '700 20px ' + FONT; ctx.fillStyle = INK; ctx.textAlign = 'center';
      const label = cut(ctx, meta, W - SIDE * 2 - 120), width = ctx.measureText(label).width;
      ctx.fillText(label, W / 2, 176);
      ctx.fillStyle = MUSTARD;
      for (const sx of [W / 2 - width / 2 - 22, W / 2 + width / 2 + 22]) { ctx.beginPath(); ctx.moveTo(sx, 169); ctx.lineTo(sx + 6, 175); ctx.lineTo(sx, 181); ctx.lineTo(sx - 6, 175); ctx.closePath(); ctx.fill(); }
    }
  }

  // ---- Products ----
  const tier = plan.tier;
  const width = itemWidth(tier), photoH = photoHeight(tier), font = nameFont(tier), rowH = rowHeight(tier);
  let y = HEADER_HEIGHT + BODY_TOP + (ribbon ? 0 : 4);
  plan.groups.forEach((entry, groupIndex) => {
    const label = entry.category.toUpperCase();
    if (mitra) {
      ctx.font = '800 15px ' + FONT; spaced(ctx, '1px'); ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
      const shown = cut(ctx, label, W - SIDE * 2 - 260), tabW = ctx.measureText(shown).width + 62;
      const warmTab = groupIndex % 2 === 1, tabGrad = ctx.createLinearGradient(SIDE, 0, SIDE + tabW, 0);
      if (warmTab) { tabGrad.addColorStop(0, ORANGE); tabGrad.addColorStop(1, AMBER); } else { tabGrad.addColorStop(0, PURPLE); tabGrad.addColorStop(1, PURPLE); }
      ctx.fillStyle = tabGrad; roundPath(ctx, SIDE, y, tabW, 30, 15); ctx.fill();
      ctx.fillStyle = warmTab ? '#ffffff' : AMBER; ctx.beginPath(); ctx.arc(SIDE + 17, y + 15, 8, 0, Math.PI * 2); ctx.fill();
      drawIcon(ctx, groupIndex % 2 === 1 ? icons[1]! : icons[0]!, SIDE + 17, y + 15, 11, warmTab ? ORANGE : '#2b1245', 2.4, 0);
      ctx.fillStyle = '#ffffff'; ctx.fillText(shown, SIDE + 34, y + 21); spaced(ctx, '0px');
      ctx.font = '600 13px ' + FONT; ctx.fillStyle = '#7a6a96';
      const countText = entry.items.length + ' produk', cw = ctx.measureText(countText).width;
      ctx.fillText(countText, SIDE + tabW + 14, y + 20);
      const lg = ctx.createLinearGradient(SIDE + tabW + cw + 28, 0, W - SIDE, 0); lg.addColorStop(0, warmTab ? '#fcd34d' : '#ddd0f2'); lg.addColorStop(0.5, warmTab ? '#e9d5ff' : '#fcd34d'); lg.addColorStop(1, 'rgb(255 253 248 / 0%)');
      ctx.fillStyle = lg; ctx.fillRect(SIDE + tabW + cw + 28, y + 14, W - SIDE - (SIDE + tabW + cw + 28), 2);
    } else {
    ctx.font = '800 15px ' + FONT; spaced(ctx, '2px'); ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    const shown = cut(ctx, label, W - SIDE * 2 - 120), tabW = ctx.measureText(shown).width + 40;
    ctx.fillStyle = night ? MUSTARD : PURPLE;
    ctx.beginPath(); ctx.moveTo(SIDE, y); ctx.lineTo(SIDE + tabW, y); ctx.lineTo(SIDE + tabW + 16, y + 15); ctx.lineTo(SIDE + tabW, y + 30); ctx.lineTo(SIDE, y + 30); ctx.closePath(); ctx.fill();
    ctx.fillStyle = night ? '#2b2740' : '#ffffff'; ctx.fillText(shown, SIDE + 20, y + 21); spaced(ctx, '0px');
    ctx.strokeStyle = night ? MUSTARD : warm; ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.setLineDash([0.1, 8]);
    ctx.beginPath(); ctx.moveTo(SIDE + tabW + 34, y + 15); ctx.lineTo(W - SIDE - 20, y + 15); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = night ? MUSTARD : warm; ctx.beginPath(); ctx.moveTo(W - SIDE, y + 15); ctx.lineTo(W - SIDE - 8, y + 21); ctx.lineTo(W - SIDE - 16, y + 15); ctx.lineTo(W - SIDE - 8, y + 9); ctx.closePath(); ctx.fill();
    }
    y += CATEGORY_HEIGHT + CATEGORY_GAP;
    entry.items.forEach((item, index) => {
      const col = index % tier.cols, row = Math.floor(index / tier.cols);
      const x = SIDE + col * (width + GAP), top = y + row * (rowH + GAP);
      ctx.fillStyle = '#ffffff'; roundPath(ctx, x, top, width, rowH, 10); ctx.fill();
      ctx.save(); roundPath(ctx, x, top, width, photoH, 10, 10, 0, 0); ctx.clip();
      const photo = photoOf.get(item.id) ?? null;
      if (photo) drawCover(ctx, photo, x, top, width, photoH);
      else { ctx.fillStyle = '#f2ecdf'; ctx.fillRect(x, top, width, photoH); drawPackage(ctx, x + width / 2, top + photoH / 2, photoH * 0.34, '#cfc3a8'); }
      ctx.restore();
      if (!night) { ctx.strokeStyle = '#e4d9c3'; ctx.lineWidth = 1.5; roundPath(ctx, x + 0.75, top + 0.75, width - 1.5, rowH - 1.5, 10); ctx.stroke(); }
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.font = '700 ' + font + 'px ' + FONT; ctx.fillStyle = INK;
      const lines = wrapLines(ctx, item.name, width - 20, 2);
      const block = lines.length * font * 1.25, start = photoH + (84 - block) / 2;
      lines.forEach((line, lineIndex) => ctx.fillText(line, x + 10, top + start + font * (0.95 + lineIndex * 1.25)));
      if (a.showPrice) {
        ctx.font = '800 16px ' + FONT;
        const text = cut(ctx, item.priceLabel, width - 30), tagW = ctx.measureText(text).width + 24;
        if (mitra) {
          const bx = x + width - tagW - 6, by = top + photoH - 34;
          ctx.fillStyle = AMBER; roundPath(ctx, bx, by, tagW, 28, 10); ctx.fill();
          ctx.strokeStyle = 'rgb(255 255 255 / 70%)'; ctx.lineWidth = 1.5; roundPath(ctx, bx, by, tagW, 28, 10); ctx.stroke();
          ctx.fillStyle = '#2b1245'; ctx.textBaseline = 'middle'; ctx.fillText(text, bx + 12, by + 15); ctx.textBaseline = 'alphabetic';
        } else {
        ctx.fillStyle = MUSTARD; roundPath(ctx, x, top + photoH - 28, tagW, 28, 0, 14, 14, 0); ctx.fill();
        ctx.fillStyle = '#2b2740'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + 11, top + photoH - 13); ctx.textBaseline = 'alphabetic';
        }
      }
    });
    y += Math.ceil(entry.items.length / tier.cols) * rowH + (Math.ceil(entry.items.length / tier.cols) - 1) * GAP + SECTION_GAP;
  });

  // ---- Footer ----
  const footTop = H - FOOTER_HEIGHT;
  if (!ribbon) {
    const fg = ctx.createLinearGradient(0, footTop, W, H); fg.addColorStop(0, '#3b0d78'); fg.addColorStop(0.6, '#51159b'); fg.addColorStop(1, '#6d28d9');
    waveShape(ctx, footTop + 4, 7, mitra ? 260 : 190, 2.3, true, mitra ? AMBER : MUSTARD);
    waveShape(ctx, footTop + 13, 7, mitra ? 260 : 190, 1.4, true, mitra ? fg : night ? dark : PURPLE);
    ctx.save(); ctx.beginPath(); ctx.rect(0, footTop + 6, W, FOOTER_HEIGHT); ctx.clip();
    if (!mitra) {
    ctx.strokeStyle = 'rgb(255 255 255 / 11%)'; ctx.lineWidth = 2; for (const r of [60, 94]) { ctx.beginPath(); ctx.arc(W * 0.56, H + 24, r, 0, Math.PI * 2); ctx.stroke(); }
    drawIcon(ctx, icons[1]!, W * 0.46, footTop + 52, 44, 'rgb(255 255 255 / 14%)', 1.8, -0.2);
    ctx.fillStyle = MUSTARD; for (const [dx, dy, r] of [[330, footTop + 34, 3], [700, footTop + 22, 4], [610, footTop + 68, 3]] as const) { ctx.beginPath(); ctx.arc(dx, dy, r, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.restore();
  } else {
    ctx.fillStyle = dark; ctx.fillRect(0, footTop + 20, W, FOOTER_HEIGHT);
    for (let cx = 0; cx < W + 30; cx += 44) { ctx.beginPath(); ctx.arc(cx + 22, footTop + 20, 22, Math.PI, 0); ctx.fill(); }
    ctx.fillStyle = MUSTARD; for (let cx = 22; cx < W + 30; cx += 44) { ctx.beginPath(); ctx.arc(cx, footTop + 12, 3, 0, Math.PI * 2); ctx.fill(); }
  }
  const footMid = footTop + (ribbon ? 56 : 52);
  if (mitra && logoWhite) {
    // White logo straight on the purple footer, with the #AdaCakEd tagline icon beside it.
    const logoH = 44, logoW = logoH * (logoWhite.naturalWidth / logoWhite.naturalHeight);
    ctx.drawImage(logoWhite, SIDE, footMid - logoH / 2 - 4, logoW, logoH);
    if (tagline) { const tagH = 50, tagW = tagH * (tagline.naturalWidth / tagline.naturalHeight); ctx.drawImage(tagline, SIDE + logoW + 34, footMid - tagH / 2 - 4, tagW, tagH); }
  } else if (logoWide) {
    const logoH = 38, logoW = logoH * (logoWide.naturalWidth / logoWide.naturalHeight);
    ctx.fillStyle = '#ffffff'; roundPath(ctx, SIDE - 4, footMid - 26, logoW + 22, 52, 10); ctx.fill();
    ctx.drawImage(logoWide, SIDE + 7, footMid - logoH / 2, logoW, logoH);
  }
  const textRight = ribbon && a.showQr ? W - SIDE - 72 - 18 : W - SIDE;
  if (ribbon && a.showQr) { ctx.fillStyle = '#ffffff'; roundPath(ctx, W - SIDE - 58, footTop + 22, 58, 58, 8); ctx.fill(); drawQr(ctx, qrMatrix(a.url), W - SIDE - 54, footTop + 26, 50, PURPLE); }
  ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
  if (mitra) {
    const urlText = a.url.replace(/^https?:\/\//, '');
    ctx.font = '800 16px ' + FONT; ctx.fillStyle = '#ffffff'; ctx.fillText('Pesan lewat Cak Ed Delivery', textRight, footMid - 10);
    ctx.font = '800 15px ' + FONT;
    const uw = ctx.measureText(urlText).width + 28;
    ctx.fillStyle = AMBER; roundPath(ctx, textRight - uw, footMid - 2, uw, 28, 14); ctx.fill();
    ctx.fillStyle = '#2b1245'; ctx.textAlign = 'left'; ctx.fillText(urlText, textRight - uw + 14, footMid + 17); ctx.textAlign = 'right';
    return;
  }
  ctx.font = '800 17px ' + FONT; ctx.fillStyle = '#ffffff'; ctx.fillText('Pesan lewat Cak Ed Delivery', textRight, footMid - 4);
  ctx.font = '500 14px ' + FONT; ctx.fillStyle = '#dccaf3'; ctx.fillText(a.url.replace(/^https?:\/\//, ''), textRight, footMid + 18);
}

export type CatalogTheme = 'putih' | 'abu' | 'lavender' | 'titik' | 'blok' | 'klasik' | 'ungu' | 'gelombang' | 'gelombang-ungu' | 'pita' | 'mitra';
export type CatalogOptions = {
  theme?: CatalogTheme;
  merchant: CatalogMerchant; branch: Branch; items: Item[]; showPrice: boolean; showQr: boolean; url: string; scale?: number;
};

/** The one-page A4 catalog. Returns the canvas and how many products did not fit (they are left out, never squeezed unreadably). */
export async function renderCatalog(options: CatalogOptions): Promise<{ canvas: HTMLCanvasElement; cut: number; shown: number }> {
  const { merchant, branch, showPrice, showQr } = options;
  await ensureFonts();
  const plan = planCatalog(options.items);
  const shownItems = plan.groups.flatMap((entry) => entry.items);
  const [logoWide, logoStore, logoWhite, tagline, ...photos] = await Promise.all([loadImage(LOGO_URL), loadImage(merchant.logo_url ?? null), loadImage(options.theme === 'mitra' ? LOGO_WHITE_URL : null), loadImage(options.theme === 'mitra' ? TAGLINE_URL : null), ...shownItems.map((item) => loadImage(item.photoUrl))]);
  const photoOf = new Map(shownItems.map((item, index) => [item.id, photos[index] ?? null]));
  const { canvas, ctx } = newSheet(SHEET.width, SHEET.height, options.scale ?? PDF_SCALE);

  const theme = options.theme ?? 'mitra';
  const centered = theme === 'titik';
  ctx.fillStyle = theme === 'abu' ? '#f3f1f7' : '#ffffff'; ctx.fillRect(0, 0, SHEET.width, SHEET.height);
  if (theme === 'gelombang' || theme === 'gelombang-ungu' || theme === 'pita' || theme === 'mitra') {
    drawFestiveSheet(ctx, { theme, merchant, branch, url: options.url, plan, photoOf, logoStore, logoWide, logoWhite, tagline, showPrice, showQr });
    return { canvas, cut: plan.cut, shown: plan.shown };
  }
  if (theme === 'blok' || theme === 'klasik' || theme === 'ungu') {
    drawPrintSheet(ctx, { theme, merchant, branch, url: options.url, plan, photoOf, logoStore, logoWide, showPrice, showQr });
    return { canvas, cut: plan.cut, shown: plan.shown };
  }
  if (theme === 'titik') {
    ctx.fillStyle = 'rgb(81 21 155 / 8%)';
    for (let dy = HEADER_HEIGHT + 14; dy < SHEET.height - FOOTER_HEIGHT; dy += 24) for (let dx = 14; dx < SHEET.width; dx += 24) { ctx.beginPath(); ctx.arc(dx, dy, 1.7, 0, Math.PI * 2); ctx.fill(); }
  }

  // ---- Header: quiet band, one thin accent line -----------------------------------------------
  if (theme === 'lavender') {
    ctx.fillStyle = '#f0eaf9'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(SHEET.width, 0); ctx.lineTo(SHEET.width, HEADER_HEIGHT - 34); ctx.quadraticCurveTo(SHEET.width / 2, HEADER_HEIGHT + 8, 0, HEADER_HEIGHT - 34); ctx.closePath(); ctx.fill();
  }
  if (theme === 'abu') {
    ctx.fillStyle = '#ffffff'; roundPath(ctx, 30, 24, SHEET.width - 60, HEADER_HEIGHT - 38, 16); ctx.fill();
    ctx.strokeStyle = LINE; ctx.lineWidth = 1.5; roundPath(ctx, 30.75, 24.75, SHEET.width - 61.5, HEADER_HEIGHT - 39.5, 16); ctx.stroke();
  }
  ctx.fillStyle = PURPLE; ctx.fillRect(0, 0, SHEET.width, 5);
  const avatar = centered ? 56 : 84, avatarX = centered ? (SHEET.width - avatar) / 2 : SIDE, avatarY = centered ? 22 : 52;
  ctx.fillStyle = theme === 'lavender' ? '#ffffff' : PURPLE_SOFT; ctx.beginPath(); ctx.arc(avatarX + avatar / 2, avatarY + avatar / 2, avatar / 2, 0, Math.PI * 2); ctx.fill();
  if (logoStore) { ctx.save(); ctx.beginPath(); ctx.arc(avatarX + avatar / 2, avatarY + avatar / 2, avatar / 2, 0, Math.PI * 2); ctx.clip(); drawCover(ctx, logoStore, avatarX, avatarY, avatar, avatar); ctx.restore(); }
  else {
    ctx.fillStyle = PURPLE; ctx.font = '800 ' + (centered ? 22 : 30) + 'px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(merchant.name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join(''), avatarX + avatar / 2, avatarY + avatar / 2 + 2);
  }
  const qrSize = 104, qrX = SHEET.width - SIDE - qrSize, qrY = 40;
  const textX = centered ? SHEET.width / 2 : avatarX + avatar + 24;
  const textMax = centered ? SHEET.width - SIDE * 2 : (showQr ? qrX - 28 : SHEET.width - SIDE) - textX;
  ctx.textAlign = centered ? 'center' : 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = '700 14px ' + FONT; ctx.fillStyle = PURPLE;
  ctx.fillText('KATALOG ' + KIND_LABEL[merchant.merchant_type].toUpperCase(), textX, centered ? 100 : 70);
  let nameSize = centered ? 36 : 40;
  ctx.font = '800 ' + nameSize + 'px ' + FONT;
  while (nameSize > 26 && ctx.measureText(merchant.name).width > textMax) { nameSize -= 2; ctx.font = '800 ' + nameSize + 'px ' + FONT; }
  ctx.fillStyle = INK;
  ctx.fillText(cut(ctx, merchant.name, textMax), textX, centered ? 140 : 112);
  const hours = branch.opens_at && branch.closes_at ? 'Buka ' + branch.opens_at.slice(0, 5).replace(':', '.') + ' – ' + branch.closes_at.slice(0, 5).replace(':', '.') + ' WIB' : '';
  const rating = merchant.rating_summary && merchant.rating_summary.count > 0 ? '★ ' + merchant.rating_summary.average.toFixed(1).replace('.', ',') + ' (' + merchant.rating_summary.count + ')' : '';
  const meta = [hours, rating].filter(Boolean).join('   ·   ');
  if (meta) { ctx.font = '600 ' + (centered ? 18 : 20) + 'px ' + FONT; ctx.fillStyle = MUTED; ctx.fillText(cut(ctx, meta, textMax), textX, centered ? 168 : 146); }
  if (showQr && !centered) {
    if (theme === 'lavender') { ctx.fillStyle = '#ffffff'; roundPath(ctx, qrX - 12, qrY - 10, qrSize + 24, qrSize + 44, 14); ctx.fill(); }
    drawQr(ctx, qrMatrix(options.url), qrX, qrY, qrSize, PURPLE);
    ctx.font = '600 13px ' + FONT; ctx.fillStyle = MUTED; ctx.textAlign = 'center';
    ctx.fillText('Scan untuk pesan', qrX + qrSize / 2, qrY + qrSize + 20);
  }
  if (theme === 'putih' || centered) { ctx.fillStyle = LINE; ctx.fillRect(SIDE, HEADER_HEIGHT - 1, SHEET.width - SIDE * 2, 1.5); }

  // ---- Products: one fixed card size ---------------------------------------------------------
  const tier = plan.tier;
  const width = itemWidth(tier), photoH = photoHeight(tier), font = nameFont(tier);
  let y = HEADER_HEIGHT + BODY_TOP;
  plan.groups.forEach((entry) => {
    ctx.font = '800 15px ' + FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    try { ctx.letterSpacing = '2px'; } catch { /* older engines print the heading without spacing */ }
    const label = entry.category.toUpperCase();
    ctx.fillStyle = PURPLE; ctx.fillText(cut(ctx, label, SHEET.width - SIDE * 2 - 40), SIDE, y + 20);
    const labelW = ctx.measureText(cut(ctx, label, SHEET.width - SIDE * 2 - 40)).width;
    try { ctx.letterSpacing = '0px'; } catch { /* see above */ }
    ctx.fillStyle = LINE; ctx.fillRect(SIDE + labelW + 16, y + 14, SHEET.width - SIDE * 2 - labelW - 16, 1.5);
    y += CATEGORY_HEIGHT + CATEGORY_GAP;
    entry.items.forEach((item, index) => {
      const col = index % tier.cols, row = Math.floor(index / tier.cols);
      const x = SIDE + col * (width + GAP), top = y + row * (rowHeight(tier) + GAP);
      ctx.fillStyle = '#ffffff'; roundPath(ctx, x, top, width, rowHeight(tier), 12); ctx.fill();
      ctx.save();
      roundPath(ctx, x, top, width, photoH, 12, 12, 0, 0); ctx.clip();
      const photo = photoOf.get(item.id) ?? null;
      if (photo) drawCover(ctx, photo, x, top, width, photoH);
      else { ctx.fillStyle = '#f3f1f7'; ctx.fillRect(x, top, width, photoH); drawPackage(ctx, x + width / 2, top + photoH / 2, photoH * 0.34, '#c8c1d6'); }
      ctx.restore();
      ctx.strokeStyle = LINE; ctx.lineWidth = 1.5; roundPath(ctx, x + 0.75, top + 0.75, width - 1.5, rowHeight(tier) - 1.5, 12); ctx.stroke();
      ctx.font = '700 ' + font + 'px ' + FONT; ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      wrapLines(ctx, item.name, width - 20, 2).forEach((line, lineIndex) => ctx.fillText(line, x + 10, top + photoH + 12 + font * (0.95 + lineIndex * 1.25)));
      if (showPrice) { ctx.font = '800 17px ' + FONT; ctx.fillStyle = PURPLE; ctx.fillText(cut(ctx, item.priceLabel, width - 20), x + 10, top + rowHeight(tier) - 11); }
    });
    y += Math.ceil(entry.items.length / tier.cols) * rowHeight(tier) + (Math.ceil(entry.items.length / tier.cols) - 1) * GAP + SECTION_GAP;
  });
  if (!shownItems.length) {
    ctx.fillStyle = MUTED; ctx.font = '600 22px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('Pilih Minimal Satu Produk.', SHEET.width / 2, HEADER_HEIGHT + 200);
  }

  // ---- Footer: hairline, small logo, address of the store page -------------------------------
  const footTop = SHEET.height - FOOTER_HEIGHT;
  if (theme !== 'titik') { ctx.fillStyle = theme === 'abu' ? '#f3f1f7' : '#ffffff'; ctx.fillRect(0, footTop - 2, SHEET.width, FOOTER_HEIGHT + 2); }
  else { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, footTop, SHEET.width, FOOTER_HEIGHT); }
  ctx.fillStyle = LINE; ctx.fillRect(SIDE, footTop, SHEET.width - SIDE * 2, 1.5);
  if (logoWide) {
    const logoH = 38, logoW = logoH * (logoWide.naturalWidth / logoWide.naturalHeight);
    ctx.drawImage(logoWide, SIDE, footTop + (FOOTER_HEIGHT - logoH) / 2, logoW, logoH);
  }
  const textRight = centered && showQr ? SHEET.width - SIDE - 70 - 18 : SHEET.width - SIDE;
  if (centered && showQr) drawQr(ctx, qrMatrix(options.url), SHEET.width - SIDE - 70, footTop + 7, 70, PURPLE);
  ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
  ctx.font = '700 16px ' + FONT; ctx.fillStyle = INK;
  ctx.fillText('Pesan lewat Cak Ed Delivery', textRight, footTop + 38);
  ctx.font = '500 14px ' + FONT; ctx.fillStyle = MUTED;
  ctx.fillText(options.url.replace(/^https?:\/\//, ''), textRight, footTop + 60);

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
    }) : h('p', { class: 'ce-muted ce-keep' }, 'Cabang Ini Belum Punya Produk.'));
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
    h('small', { class: 'ce-hint ce-desc-hide' }, 'QR Membuka Toko Ini Di ' + url.replace(/^https?:\/\//, '') + '. QR Tetap Berlaku Walau Menu Atau Harga Berubah.'));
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
        h('small', { class: 'ce-hint ce-desc-hide' }, 'Berisi produk yang masih tersedia. Di WhatsApp Yang Tidak Bisa Melampirkan File, Yang Dibagikan Adalah Tautan Toko.'));
    } catch (error) {
      mount(body, errorState(error instanceof Error ? error.message : 'Katalog Tidak Dapat Dibuat.'));
    }
  })();
}
