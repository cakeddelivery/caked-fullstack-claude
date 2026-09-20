// Builds the app icons and the small brand mark from the official logo (public/brand/logo.png), without any image library.
// Run again after replacing the logo:  npm run icons
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** Decodes an 8-bit, non-interlaced RGB/RGBA PNG into { width, height, data (RGBA) }. */
function decode(file) {
  const buffer = readFileSync(file);
  const width = buffer.readUInt32BE(16); const height = buffer.readUInt32BE(20);
  const depth = buffer[24]; const colorType = buffer[25]; const interlace = buffer[28];
  if (depth !== 8 || interlace !== 0 || (colorType !== 6 && colorType !== 2)) throw new Error('Logo must be an 8-bit, non-interlaced RGB or RGBA PNG.');
  const channels = colorType === 6 ? 4 : 3;
  const parts = [];
  for (let offset = 8; offset < buffer.length;) {
    const length = buffer.readUInt32BE(offset);
    if (buffer.toString('ascii', offset + 4, offset + 8) === 'IDAT') parts.push(buffer.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const value = raw[y * (stride + 1) + 1 + x];
      const left = x >= channels ? pixels[y * stride + x - channels] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? pixels[(y - 1) * stride + x - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left; else if (filter === 2) predictor = up; else if (filter === 3) predictor = (left + up) >> 1;
      else if (filter === 4) { const p = left + up - upLeft; const pa = Math.abs(p - left); const pb = Math.abs(p - up); const pc = Math.abs(p - upLeft); predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft; }
      pixels[y * stride + x] = (value + predictor) & 0xff;
    }
  }
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = pixels[i * channels]; data[i * 4 + 1] = pixels[i * channels + 1]; data[i * 4 + 2] = pixels[i * channels + 2]; data[i * 4 + 3] = channels === 4 ? pixels[i * channels + 3] : 255;
  }
  return { width, height, data };
}

function encode(size, data) {
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) data.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Area-averaged sampling of a square region of the source into a size x size RGBA image, over a solid background. */
function render(source, size, region, background) {
  const out = Buffer.alloc(size * size * 4);
  const scale = region.size / size;
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    let r = 0; let g = 0; let b = 0; let weight = 0;
    const x0 = region.x + x * scale; const x1 = x0 + scale; const y0 = region.y + y * scale; const y1 = y0 + scale;
    for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy += 1) for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx += 1) {
      if (sx < 0 || sy < 0 || sx >= source.width || sy >= source.height) continue;
      const w = (Math.min(x1, sx + 1) - Math.max(x0, sx)) * (Math.min(y1, sy + 1) - Math.max(y0, sy));
      const i = (sy * source.width + sx) * 4; const a = source.data[i + 3] / 255;
      r += (source.data[i] * a + background[0] * (1 - a)) * w; g += (source.data[i + 1] * a + background[1] * (1 - a)) * w; b += (source.data[i + 2] * a + background[2] * (1 - a)) * w; weight += w;
    }
    const o = (y * size + x) * 4;
    out[o] = weight ? Math.round(r / weight) : background[0]; out[o + 1] = weight ? Math.round(g / weight) : background[1]; out[o + 2] = weight ? Math.round(b / weight) : background[2]; out[o + 3] = 255;
  }
  return out;
}

const logo = decode('public/brand/logo.png');
const background = [logo.data[0], logo.data[1], logo.data[2]];
mkdirSync('public/icons', { recursive: true });
const full = { x: 0, y: 0, size: logo.width };
writeFileSync('public/icons/icon-192.png', encode(192, render(logo, 192, full, background)));
writeFileSync('public/icons/icon-512.png', encode(512, render(logo, 512, full, background)));
// Maskable: the OS crops to a circle or squircle, so the artwork sits in the central ~72% on the logo's own background colour.
const margin = logo.width * ((1 / 0.72 - 1) / 2);
writeFileSync('public/icons/icon-maskable-512.png', encode(512, render(logo, 512, { x: -margin, y: -margin, size: logo.width + margin * 2 }, background)));
// Small mark for headers: the mascot only (no wordmark), square.
writeFileSync('public/brand/logo-mark.png', encode(192, render(logo, 192, { x: 85, y: 10, size: 330 }, background)));
console.info('Icons written. Logo background colour: #' + background.map((value) => value.toString(16).padStart(2, '0')).join(''));
