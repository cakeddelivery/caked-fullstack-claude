// Draws the app icons (a placeholder "ce" mark in the brand colours) without any image library.
// Replace public/icons/*.png with the real logo later; the manifest already points at these file names.
// Usage: node scripts/make-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BRAND = [0x68, 0x34, 0xa6];
const ACCENT = [0xf2, 0x8c, 0x28];
const WHITE = [255, 255, 255];

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}
function png(size, pixel) {
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    rows[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x += 1) {
      // 3x3 supersampling gives smooth edges.
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let sy = 0; sy < 3; sy += 1) for (let sx = 0; sx < 3; sx += 1) {
        const c = pixel((x + (sx + 0.5) / 3) / size, (y + (sy + 0.5) / 3) / size);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a += 1; }
      }
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      rows[offset] = a ? Math.round(r / a) : 0; rows[offset + 1] = a ? Math.round(g / a) : 0; rows[offset + 2] = a ? Math.round(b / a) : 0; rows[offset + 3] = Math.round((a / 9) * 255);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const deg = (value) => (value * Math.PI) / 180;
function mark(scale, rounded) {
  const R = 0.2 * scale; const t = 0.075 * scale;
  const cxC = 0.5 - 0.215 * scale; const cxE = 0.5 + 0.215 * scale; const cy = 0.5 + 0.02 * scale;
  return (x, y) => {
    if (rounded) {
      const r = 0.22; const px = Math.min(x, 1 - x); const py = Math.min(y, 1 - y);
      if (px < r && py < r && Math.hypot(r - px, r - py) > r) return null;
    }
    // c: a ring open on the right.
    let d = Math.hypot(x - cxC, y - cy); let angle = Math.atan2(y - cy, x - cxC);
    if (d <= R && d >= R - t && Math.abs(angle) > deg(42)) return WHITE;
    // e: a ring with a bar, open at the lower right.
    d = Math.hypot(x - cxE, y - cy); angle = Math.atan2(y - cy, x - cxE);
    if (d <= R && d >= R - t && !(angle > deg(6) && angle < deg(52))) return WHITE;
    if (Math.abs(y - cy) <= t / 2 && Math.abs(x - cxE) <= R - t * 0.2) return WHITE;
    // accent dot
    if (Math.hypot(x - (0.5 + 0.28 * scale), y - (0.5 - 0.3 * scale)) <= 0.05 * scale) return ACCENT;
    return BRAND;
  };
}

mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/icon-192.png', png(192, mark(0.9, true)));
writeFileSync('public/icons/icon-512.png', png(512, mark(0.9, true)));
// Maskable icons are cropped to a circle or squircle by the OS: keep the mark inside the central 60%.
writeFileSync('public/icons/icon-maskable-512.png', png(512, mark(0.68, false)));
console.info('Icons written to public/icons/');
