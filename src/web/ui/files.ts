import { getObjectUrl } from './api.js';
import { button, openDialog } from './components.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { zoomableImage } from './zoom-viewer.js';

const urls = new Set<string>();

/**
 * One preview popup for every image or PDF in every portal, so a file never opens in a new browser tab (Owner, 2 Nov 2026).
 * Images are shown whole inside the dialog and can be zoomed, moved and reset (zoom-viewer.ts); a PDF (detected from the blob type) is embedded in a frame.
 */
export function openFilePreview(title: string, url: string, alt = title): void {
  const body = h('div', { class: 'ce-file-preview' }, h('div', { class: 'ce-skeleton-line ce-file-preview-loading' }));
  const dialog = openDialog({ title, variant: 'modal', guard: false, body: [body], footer: button('Tutup', { variant: 'ghost', onClick: () => dialog.close() }) });
  const show = (isPdf: boolean): void => {
    body.replaceChildren(isPdf
      ? h('iframe', { class: 'ce-photo-viewer ce-pdf-viewer', src: url, title: alt })
      : zoomableImage(url, alt));
  };
  void fetch(url).then((response) => response.blob()).then((blob) => show(blob.type === 'application/pdf'), () => show(false));
}

/** Click-to-preview wrapper for a thumbnail: a button (never a link), so nothing opens in a new tab. */
export function previewTrigger(title: string, url: string, alt: string, thumbnail: HTMLElement): HTMLElement {
  return h('button', { type: 'button', class: 'ce-doc-open', 'aria-label': 'Lihat ' + alt, onClick: () => openFilePreview(title, url, alt) }, thumbnail);
}

/** Private document preview: fetched with the session token, shown as a blob, released on sign-out. */
export function authImage(fileId: string, alt: string): HTMLElement {
  const figure = h('figure', { class: 'ce-doc' }, h('div', { class: 'ce-doc-frame ce-skeleton-line' }), h('figcaption', null, alt));
  const frame = figure.querySelector('.ce-doc-frame')!;
  void getObjectUrl('files/' + encodeURIComponent(fileId)).then(
    (url) => {
      urls.add(url);
      const image = h('img', { src: url, alt, loading: 'lazy' });
      frame.replaceWith(h('div', { class: 'ce-doc-frame' }, previewTrigger(alt, url, alt, image)));
    },
    () => frame.replaceWith(h('div', { class: 'ce-doc-frame ce-doc-missing' }, icon('alert', { size: 20 }), 'Tidak dapat dimuat')),
  );
  return figure;
}

/** Round avatar, same `.ce-avatar` shell used everywhere: shows initials until (and unless) a photo loads. */
export function avatarImage(fileId: string | undefined, initials: string, className?: string): HTMLElement {
  const avatar = h('span', { class: className ? 'ce-avatar ' + className : 'ce-avatar', 'aria-hidden': 'true' }, initials);
  if (!fileId) return avatar;
  void getObjectUrl('files/' + encodeURIComponent(fileId)).then(
    (url) => { urls.add(url); mountAvatarPhoto(avatar, url); },
    () => {},
  );
  return avatar;
}

function mountAvatarPhoto(avatar: HTMLElement, url: string): void {
  avatar.replaceChildren(h('img', { src: url, alt: '', class: 'ce-avatar-photo' }));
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
/** Every live camera is 9:16 portrait (Owner, 6 Okt 2026): the frame is centre-cropped to that ratio, so the saved photo matches what the viewfinder shows. */
export function frameToDataUrl(video: HTMLVideoElement, maxSide = 960, quality = 0.75): string {
  const sw = video.videoWidth;
  const sh = video.videoHeight;
  const cropW = Math.min(sw, (sh * 9) / 16);
  const cropH = Math.min(sh, (sw * 16) / 9);
  const sx = (sw - cropW) / 2;
  const sy = (sh - cropH) / 2;
  const scale = Math.min(1, maxSide / cropH);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(cropW * scale));
  canvas.height = Math.max(1, Math.round(cropH * scale));
  canvas.getContext('2d')?.drawImage(video, sx, sy, cropW, cropH, 0, 0, canvas.width, canvas.height);
  // Cak Ed, 29 Nov 2026: a live camera photo is always compressed further until it is at most ~250 KB, so the upload stays small on mobile data.
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  for (const lower of [0.65, 0.55, 0.45, 0.35]) {
    if (Math.floor((dataUrl.length - 23) * 0.75) <= 250_000) break;
    dataUrl = canvas.toDataURL('image/jpeg', Math.min(quality, lower));
  }
  return dataUrl;
}

/**
 * Dresscode advisor: the share (0-100) of pixels close to the Cak Ed purple (#51159B, hue ~268 deg) in the lower half of a photo,
 * where the jacket is in a check-in selfie (the face and background fill the upper half). Cak Ed, 22 Nov 2026: drivers in the purple
 * jacket were not detected because the whole frame was measured (about 20-25% purple); the lower half of the same photos is 50%+.
 * The hue band is a little wider to cover the lighter and the shaded parts of the jacket. Runs on a 96px-wide copy so it stays
 * instant on a phone; it is advice for the Admin, not a security control.
 */
export async function purpleShare(dataUrl: string): Promise<number> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error('Foto tidak dapat dianalisis.'));
    element.src = dataUrl;
  });
  const width = 96;
  const height = Math.max(2, Math.round((image.naturalHeight / image.naturalWidth) * width));
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Peramban tidak dapat menganalisis foto.');
  context.drawImage(image, 0, 0, width, height);
  const top = Math.floor(height / 2);
  const { data } = context.getImageData(0, top, width, height - top);
  let purple = 0;
  for (let index = 0; index < data.length; index += 4) {
    const r = data[index]! / 255; const g = data[index + 1]! / 255; const b = data[index + 2]! / 255;
    const max = Math.max(r, g, b); const min = Math.min(r, g, b); const delta = max - min;
    if (max < 0.12 || delta / max < 0.15) continue;
    const hue = max === r ? ((g - b) / delta + 6) % 6 * 60 : max === g ? ((b - r) / delta + 2) * 60 : ((r - g) / delta + 4) * 60;
    if (hue >= 240 && hue <= 320) purple += 1;
  }
  return Math.round((purple / (data.length / 4)) * 100);
}
