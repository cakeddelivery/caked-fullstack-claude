import { extractNotaTotal, type NotaLine } from '../../shared/nota-total.js';
import { post } from './api.js';

/**
 * Membaca total belanja dari foto nota (Cak Ed, 28 Des 2026). Yang utama OCR di HP driver (Tesseract, dari /vendor/tesseract): tanpa
 * kuota dan foto tidak keluar dari HP untuk dibaca. Baru bila HP tidak menemukan total, fotonya dikirim ke cadangan AI di server.
 */
const BASE = '/vendor/tesseract/';
/** Unduhan pertama (sekitar 5 MB) di jaringan lambat jangan menahan cadangan AI. Unduhannya tetap berlanjut untuk nota berikutnya. */
const PHONE_WAIT_MS = 20_000;
const SERVER_WAIT_MS = 20_000;

type Worker = {
  setParameters: (parameters: Record<string, string>) => Promise<unknown>;
  recognize: (image: string, options: object, output: object) => Promise<{ data: { blocks?: { paragraphs: { lines: { text: string; words: { text: string; confidence: number }[] }[] }[] }[] | null } }>;
};
type Library = { createWorker: (language: string, engine: number, options: Record<string, unknown>) => Promise<Worker> };

let loading: Promise<Worker> | null = null;

function loadWorker(): Promise<Worker> {
  loading ??= (async () => {
    const url = BASE + 'tesseract.esm.min.js';
    const library = ((await import(/* webpackIgnore: true */ url)) as { default: Library }).default;
    const worker = await library.createWorker('ind', 1, { workerPath: BASE + 'worker.min.js', corePath: BASE + 'tesseract-core-simd-lstm.wasm.js', langPath: BASE.slice(0, -1), workerBlobURL: false, errorHandler: () => undefined });
    // Satu blok teks: kolom nama dan harga pada satu baris nota tetap terbaca sebagai satu baris.
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    return worker;
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

/** Meratakan bayangan dan kertas pudar: tiap titik dibandingkan dengan terang di sekitarnya. */
async function flatten(photo: string): Promise<string> {
  const image = new Image();
  image.src = photo;
  await image.decode();
  const canvas = document.createElement('canvas');
  const width = (canvas.width = image.naturalWidth);
  const height = (canvas.height = image.naturalHeight);
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, 0, 0);
  const frame = context.getImageData(0, 0, width, height);
  const pixels = frame.data;
  const gray = new Uint8Array(width * height);
  for (let index = 0; index < gray.length; index += 1) gray[index] = (pixels[4 * index]! * 77 + pixels[4 * index + 1]! * 150 + pixels[4 * index + 2]! * 29) >> 8;
  const stride = width + 1;
  const sums = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) { row += gray[y * width + x]!; sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1]! + row; }
  }
  const radius = Math.round(width / 40);
  for (let y = 0; y < height; y += 1) {
    const top = Math.max(0, y - radius); const bottom = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x += 1) {
      const left = Math.max(0, x - radius); const right = Math.min(width, x + radius + 1);
      const mean = (sums[bottom * stride + right]! - sums[top * stride + right]! - sums[bottom * stride + left]! + sums[top * stride + left]!) / ((right - left) * (bottom - top));
      const index = y * width + x;
      pixels[4 * index] = pixels[4 * index + 1] = pixels[4 * index + 2] = Math.max(0, Math.min(255, 255 - (mean - gray[index]!) * 3));
    }
  }
  context.putImageData(frame, 0, 0);
  return canvas.toDataURL('image/png');
}

/** Total di nota menurut HP, atau null. Foto yang diratakan dicoba dulu, lalu foto aslinya. */
export async function readNotaOnPhone(photo: string): Promise<number | null> {
  const worker = await loadWorker();
  const read = async (image: string): Promise<number | null> => {
    const { data } = await worker.recognize(image, {}, { blocks: true, text: false });
    const lines: NotaLine[] = (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines.map((line) => ({ text: line.text.trim(), words: line.words }))));
    return extractNotaTotal(lines);
  };
  return (await read(await flatten(photo))) ?? read(photo);
}

/** Jawaban null bila terlalu lama atau gagal: membaca nota tidak pernah boleh menghalangi driver. */
const within = <T>(work: Promise<T | null>, ms: number): Promise<T | null> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then((value) => { clearTimeout(timer); resolve(value); }, () => { clearTimeout(timer); resolve(null); });
  });

/** `wanted` berhenti bernilai true bila foto sudah diganti atau popup ditutup: cadangan AI tidak dipanggil percuma. */
export async function readNota(orderId: string, photo: string, wanted: () => boolean = () => true): Promise<number | null> {
  const onPhone = await within(readNotaOnPhone(photo), PHONE_WAIT_MS);
  if (onPhone !== null || !wanted()) return onPhone;
  return within(post<{ total: number | null }>('driver/orders/' + orderId + '/nota-read', { photo }).then(({ data }) => data.total), SERVER_WAIT_MS);
}
