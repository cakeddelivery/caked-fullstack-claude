import { getObjectUrl } from './api.js';
import { h } from './dom.js';
import { icon } from './icons.js';

const urls = new Set<string>();

/** Private document preview: fetched with the session token, shown as a blob, released on sign-out. */
export function authImage(fileId: string, alt: string): HTMLElement {
  const figure = h('figure', { class: 'ce-doc' }, h('div', { class: 'ce-doc-frame ce-skeleton-line' }), h('figcaption', null, alt));
  const frame = figure.querySelector('.ce-doc-frame')!;
  void getObjectUrl('files/' + encodeURIComponent(fileId)).then(
    (url) => {
      urls.add(url);
      const image = h('img', { src: url, alt, loading: 'lazy' });
      const link = h('a', { href: url, target: '_blank', rel: 'noreferrer', 'aria-label': 'Buka ' + alt + ' di tab baru' }, image);
      frame.replaceWith(h('div', { class: 'ce-doc-frame' }, link));
    },
    () => frame.replaceWith(h('div', { class: 'ce-doc-frame ce-doc-missing' }, icon('alert', { size: 20 }), 'Tidak dapat dimuat')),
  );
  return figure;
}

export function releaseFileUrls(): void {
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
}

/** Shrinks a camera photo so the upload stays small on mobile data (JPEG, longest side 1280px). */
export async function compressImage(file: File, maxSide = 1280, targetBytes = 420_000): Promise<string> {
  if (!/^image\/(jpeg|png)$/.test(file.type)) throw new Error('Gunakan foto berformat JPG atau PNG.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Peramban tidak dapat memproses foto ini.');
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.8, 0.7, 0.6, 0.5, 0.4]) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (Math.floor((dataUrl.length - 23) * 0.75) <= targetBytes) return dataUrl;
  }
  throw new Error('Foto terlalu besar. Ambil ulang dengan resolusi lebih kecil.');
}

/** Grabs the current camera frame as a compact JPEG (longest side 960px). */
export function frameToDataUrl(video: HTMLVideoElement, maxSide = 960, quality = 0.75): string {
  const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}
