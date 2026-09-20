import { AppError } from './errors.js';

export type DecodedImage = { bytes: Buffer; mimeType: 'image/jpeg' | 'image/png'; extension: 'jpg' | 'png' };

const DATA_URL = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/;

/**
 * Accepts only JPEG or PNG data URLs and verifies the magic bytes, because the declared type
 * comes from the client and must not decide what is stored or served back.
 */
export function decodeImageDataUrl(value: string, label: string, maxBytes = 600_000): DecodedImage {
  const match = DATA_URL.exec(value);
  if (!match) throw new AppError(400, 'VALIDATION_ERROR', 'Format ' + label + ' tidak valid. Gunakan JPG atau PNG.', [{ field: label, code: 'invalid_string' }]);
  const bytes = Buffer.from(match[2]!, 'base64');
  if (bytes.length === 0 || bytes.length > maxBytes) throw new AppError(400, 'VALIDATION_ERROR', 'Ukuran ' + label + ' terlalu besar.', [{ field: label, code: 'too_big' }]);
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (!isJpeg && !isPng) throw new AppError(400, 'VALIDATION_ERROR', 'Isi ' + label + ' bukan gambar JPG atau PNG.', [{ field: label, code: 'invalid_string' }]);
  return isJpeg ? { bytes, mimeType: 'image/jpeg', extension: 'jpg' } : { bytes, mimeType: 'image/png', extension: 'png' };
}
