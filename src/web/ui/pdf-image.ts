/**
 * Smallest possible PDF writer: one page that holds one JPEG picture. The catalog is drawn on a canvas and exported as
 * JPEG, so no PDF library is needed (and the build keeps its fixed dependency list). Page sizes are in points.
 */
export const A4 = { width: 595.28, height: 841.89 } as const;
export const A5 = { width: 419.53, height: 595.28 } as const;

const encoder = new TextEncoder();

export function jpegToPdf(jpeg: Uint8Array, pixelWidth: number, pixelHeight: number, page: { width: number; height: number } = A4, title = 'Katalog'): Uint8Array {
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (chunk: Uint8Array | string): void => {
    const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
    parts.push(bytes);
    length += bytes.length;
  };
  const begin = (id: number): void => { offsets[id] = length; push(id + ' 0 obj\n'); };
  const n = (value: number): string => value.toFixed(2);
  const safeTitle = title.replace(/[^\x20-\x7e]/g, '').replace(/[()\\]/g, '').slice(0, 80);

  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  begin(1); push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  begin(2); push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  begin(3); push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + n(page.width) + ' ' + n(page.height) + '] /Resources << /ProcSet [/PDF /ImageC] /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n');
  begin(4);
  push('<< /Type /XObject /Subtype /Image /Width ' + pixelWidth + ' /Height ' + pixelHeight + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpeg.length + ' >>\nstream\n');
  push(jpeg);
  push('\nendstream\nendobj\n');
  const content = 'q ' + n(page.width) + ' 0 0 ' + n(page.height) + ' 0 0 cm /Im0 Do Q';
  begin(5); push('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream\nendobj\n');
  begin(6); push('<< /Title (' + safeTitle + ') /Producer (Cak Ed Indonesia) >>\nendobj\n');
  const xref = length;
  push('xref\n0 7\n0000000000 65535 f \n');
  for (let id = 1; id <= 6; id += 1) push(String(offsets[id]).padStart(10, '0') + ' 00000 n \n');
  push('trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');

  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/** The header comment above uses two bytes >127 to mark the file as binary; encoder.encode turns them into UTF-8, which is fine for that purpose. */
export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
