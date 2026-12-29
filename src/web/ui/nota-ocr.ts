import { NOTA_UNREAD, readNotaLines, type NotaLine, type NotaResult } from '../../shared/nota-total.js';
import { post } from './api.js';

/**
 * Membaca total, jumlah, dan jenis item dari foto nota (Cak Ed, 28 Des 2026). Yang utama OCR di HP driver (Tesseract, dari /vendor/tesseract): tanpa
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

async function linesOf(worker: Worker, image: string): Promise<NotaLine[]> {
  const { data } = await worker.recognize(image, {}, { blocks: true, text: false });
  return (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines.map((line) => ({ text: line.text.trim(), words: line.words }))));
}

/** `text` semua tulisan yang terbaca HP, untuk mengecek nama outlet di nota. */
export type NotaReading = NotaResult & { text?: string };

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

/**
 * Hasil baca HP. Foto yang diratakan dicoba dulu; foto aslinya dipakai bila totalnya belum ketemu, atau untuk melengkapi jumlah
 * yang belum terbaca selama totalnya sama persis.
 */
export async function readNotaOnPhone(photo: string): Promise<NotaReading> {
  const worker = await loadWorker();
  let text = '';
  const read = async (image: string): Promise<NotaResult> => {
    const lines = await linesOf(worker, image);
    text += lines.map((line) => line.text).join('\n') + '\n';
    return readNotaLines(lines);
  };
  const flat = await read(await flatten(photo));
  if (flat.total !== null && flat.quantity !== null) return { ...flat, text };
  const raw = await read(photo);
  if (flat.total === null) return { ...raw, text };
  return { ...(raw.total === flat.total ? { total: flat.total, quantity: raw.quantity, items: flat.items ?? raw.items } : flat), text };
}

/** Jawaban kosong bila terlalu lama atau gagal: membaca nota tidak pernah boleh menghalangi driver. */
const within = (work: Promise<NotaReading>, ms: number): Promise<NotaReading> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(NOTA_UNREAD), ms);
    work.then((value) => { clearTimeout(timer); resolve(value); }, () => { clearTimeout(timer); resolve(NOTA_UNREAD); });
  });

/**
 * AI hanya dipanggil bila HP tidak menemukan total, supaya kuota tidak habis untuk melengkapi jumlah saja. `wanted` berhenti bernilai
 * true bila foto sudah diganti atau popup ditutup: AI tidak dipanggil percuma.
 */
export async function readNota(orderId: string, photo: string, wanted: () => boolean = () => true): Promise<NotaReading> {
  const onPhone = await within(readNotaOnPhone(photo), PHONE_WAIT_MS);
  if (onPhone.total !== null || !wanted()) return onPhone;
  const answer = await within(post<NotaResult>('driver/orders/' + orderId + '/nota-read', { photo }).then(({ data }) => data), SERVER_WAIT_MS);
  return { ...answer, ...(onPhone.text ? { text: onPhone.text } : {}) };
}

/** Mengunduh OCR lebih dulu (sekali saja, lalu tersimpan), supaya bukti transfer langsung terbaca saat dipilih. */
export const prepareOcr = (): void => { void loadWorker().catch(() => undefined); };

/**
 * Baris tulisan pada bukti transfer top-up, dibaca di HP saja: bukti pembayaran tidak dikirim ke AI. Tangkapan layar dibaca apa adanya;
 * foto kertas atau layar yang belum memuat nominal dicoba lagi setelah diratakan. Kosong bila gagal atau terlalu lama.
 */
export async function readTransferLines(photo: string, enough: (lines: string[]) => boolean): Promise<string[]> {
  const work = (async () => {
    const worker = await loadWorker();
    const plain = (await linesOf(worker, photo)).map((line) => line.text);
    return enough(plain) ? plain : [...plain, ...(await linesOf(worker, await flatten(photo))).map((line) => line.text)];
  })();
  return Promise.race([work.catch(() => []), new Promise<string[]>((resolve) => { setTimeout(() => resolve([]), PHONE_WAIT_MS); })]);
}
