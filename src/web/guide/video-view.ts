import { ApiError, ask, get, put } from '../ui/api.js';
import { button, errorState, openDialog, toast } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { matchUploadName, thumbUrl, videosForChapter, TUTORIAL_VIDEOS, type VideoGroup, type VideoMode } from '../../shared/tutorial-videos.js';

type VideoRow = { id: string; group: VideoGroup; title: string; summary: string; modes: VideoMode[]; available: VideoMode[] };
type VideoList = { videos: VideoRow[]; can_upload: boolean };

/** Video pelanggan punya alamat sendiri yang tidak meminta masuk. */
const source = (open: boolean): string => (open ? 'public/tutorial-videos' : 'tutorial-videos');

/** Hanya satu video yang aktif: membuka video baru menutup dan menjeda video inline sebelumnya (pratinjaunya kembali ke thumbnail). */
let closeActive: (() => void) | null = null;

const PLAY_FAILED = 'Video terputus saat dimuat. Periksa koneksi Anda lalu coba lagi.';

const MODE_LABEL: Record<VideoMode, string> = { hp: 'Versi HP', desktop: 'Versi Laptop' };

/** Layar lebar mendapat versi laptop bila ada; selain itu versi HP. */
const preferredMode = (row: VideoRow): VideoMode => (window.innerWidth >= 900 && !isTouch() && row.available.includes('desktop') ? 'desktop' : row.available.includes('hp') ? 'hp' : row.available[0]!);

/** HP dan tablet (layar sentuh): video diputar langsung di bab dan boleh layar penuh. Desktop: hanya popup pratinjau. */
function isTouch(): boolean { return window.matchMedia('(hover: none) and (pointer: coarse)').matches; }

/** Pemutar satu video, dipasang saat itu juga dengan sampulnya; tautan video datang sesudahnya. Safari di iPhone hanya mengizinkan suara pada
 * elemen yang dimuat di dalam ketukan, karena itu `load()` dipanggil sebelum menunggu tautan. Kegagalan memuat tampil sebagai pesan dengan
 * tombol ulang, bukan kotak hitam. */
function startPlayer(host: HTMLElement, row: VideoRow, mode: VideoMode, extra: Record<string, unknown>, retry: () => void, isOpen: () => boolean = () => true): void {
  const video = h('video', { class: 'ce-video is-' + mode, controls: true, playsinline: true, preload: 'auto', poster: thumbUrl(row.id), 'aria-label': row.title, ...extra });
  // Video yang sudah ditutup atau diganti tidak boleh main di belakang atau menampilkan pesan.
  const wanted = (): boolean => video.isConnected && isOpen();
  const fail = (message: string): void => { if (wanted()) mount(host, errorState(message, retry)); };
  video.addEventListener('error', () => fail(PLAY_FAILED), { once: true });
  video.load();
  mount(host, video);
  ask<{ url: string }>(source(row.group === 'pelanggan') + '/' + row.id + '/link', { mode }, { anonymous: row.group === 'pelanggan' }).then(({ data }) => {
    if (!wanted()) return;
    video.src = data.url;
    // Bila peramban menolak memutar otomatis (hemat daya di iPhone), sampul dan tombol putar bawaannya tetap tampil.
    video.play().catch(() => undefined);
  }, (error: unknown) => fail(error instanceof ApiError ? error.message : 'Video belum bisa dibuka.'));
}

/** Lama perpindahan buka dan tutup pemutar; sama dengan transisi .ce-video-card di ui.css. */
const MOVE_MS = 320;

/** Membawa kartu ke tengah layar selama pemutarnya membuka. Posisinya dihitung ulang tiap gambar, karena video sebelumnya (mungkin di atasnya)
 * menutup pada saat yang sama; gulir biasa akan meleset dan melompat. */
function followIntoView(card: HTMLElement, finalHeight: number): void {
  let scroller: Element = document.scrollingElement ?? document.documentElement;
  for (let node = card.parentElement; node && node !== document.body; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) { scroller = node; break; }
  }
  const from = card.getBoundingClientRect().top;
  const to = Math.max(72, (window.innerHeight - finalHeight) / 2);
  const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : MOVE_MS;
  const began = performance.now();
  const step = (now: number): void => {
    if (!card.isConnected || !card.classList.contains('is-open')) return;
    const part = duration ? Math.min(1, Math.max(0, now - began) / duration) : 1;
    const eased = 1 - (1 - part) ** 3;
    scroller.scrollBy({ top: card.getBoundingClientRect().top - (from + (to - from) * eased), behavior: 'instant' });
    if (part < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function play(row: VideoRow): void {
  closeActive?.();
  let mode = preferredMode(row);
  const stage = h('div', { class: 'ce-video-stage' });
  const switcher = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Versi Video' });
  // Desktop: pratinjau saja di popup, tanpa layar penuh dan tanpa gambar-dalam-gambar.
  const load = (): void => startPlayer(stage, row, mode, { controlslist: 'nofullscreen noremoteplayback', disablepictureinpicture: true }, load);
  function paintSwitch(): void {
    mount(switcher, row.available.map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(mode === value), onClick: () => { mode = value; paintSwitch(); load(); } }, MODE_LABEL[value])));
  }
  paintSwitch();
  openDialog({ title: row.title, variant: 'modal', body: h('div', { class: 'ce-stack' }, row.available.length > 1 ? switcher : null, stage, h('p', { class: 'ce-muted ce-desc-hide' }, row.summary)), guard: false, onClose: () => { stage.querySelector('video')?.pause(); } });
  load();
}

/** Unggah massal oleh Owner: tiap berkas dicocokkan dengan videonya lewat nama berkas, lalu dikirim satu per satu. */
function uploader(onDone: () => void, uploaded: number): HTMLElement {
  const input = h('input', { type: 'file', accept: 'video/mp4,.mp4', multiple: true, class: 'ce-visually-hidden', 'aria-label': 'Pilih berkas video MP4' }) as HTMLInputElement;
  const status = h('div', { class: 'ce-video-upload-status', role: 'status', 'aria-live': 'polite' });
  async function run(files: File[]): Promise<void> {
    const matched = files.map((file) => ({ file, match: matchUploadName(file.name) }));
    const unknown = matched.filter((item) => !item.match).map((item) => item.file.name);
    const lines: HTMLElement[] = [];
    let done = 0;
    const paint = (current: string | null): void => mount(status,
      h('p', null, 'Terunggah: ' + done + ' dari ' + matched.filter((item) => item.match).length + (current ? '. Sedang mengunggah ' + current + '…' : '.')),
      unknown.length ? h('p', { class: 'ce-muted ce-keep' }, 'Nama berkas tidak dikenali dan dilewati: ' + unknown.join(', ')) : null, lines);
    paint(null);
    for (const { file, match } of matched) {
      if (!match) continue;
      paint(file.name);
      try {
        await put('tutorial-videos/' + match.id + '/' + match.mode, undefined, { raw: new Blob([file], { type: 'video/mp4' }), timeoutMs: 15 * 60_000 });
        done += 1;
      } catch (error) {
        lines.push(h('p', { class: 'ce-field-error' }, file.name + ': ' + (error instanceof ApiError ? error.message : 'gagal diunggah.')));
      }
    }
    paint(null);
    toast(done + ' video terunggah.', done ? 'success' : 'error');
    input.value = '';
    onDone();
  }
  input.addEventListener('change', () => { if (input.files?.length) void run(Array.from(input.files)); });
  return h('section', { class: 'ce-video-upload' },
    h('strong', null, 'Unggah Video Tutorial'),
    h('p', { class: 'ce-muted ce-keep' }, uploaded + ' dari ' + TUTORIAL_VIDEOS.filter((item) => !item.hold).reduce((sum, item) => sum + item.modes.length, 0) + ' berkas video sudah terunggah. Video tampil di dalam bab Panduan yang sesuai.'),
    h('p', { class: 'ce-muted ce-desc-hide' }, 'Pilih banyak berkas MP4 sekaligus. Nama berkas harus memuat kode video, misalnya T01-merchant-daftar.mp4 atau A01-admin-dashboard-desktop.mp4. Unggahan baru menggantikan video lama.'),
    button('Pilih Berkas Video', { icon: 'upload', variant: 'secondary', onClick: () => input.click() }), input, status);
}

let cache: Promise<VideoList> | null = null;
let publicCache: Promise<VideoList> | null = null;
/** Daftar video pelanggan, dimuat tanpa masuk. */
function loadPublicVideos(): Promise<VideoList> {
  if (!publicCache) {
    publicCache = get<VideoList>(source(true), { anonymous: true }).then((response) => response.data);
    publicCache.catch(() => { publicCache = null; });
  }
  return publicCache;
}
/** Daftar video yang boleh dilihat akun ini (diatur server), dimuat sekali per kunjungan dan dipakai semua bab. */
function loadVideos(force = false): Promise<VideoList> {
  if (!cache || force) {
    cache = get<VideoList>(source(false)).then((response) => response.data);
    cache.catch(() => { cache = null; });
  }
  return cache;
}

/** Satu video di daftar bab: thumbnail 1:1 berisi judul, lalu judul dan ringkasan. Thumbnail adalah gambar kecil, bukan elemen video: belasan
 * elemen video dalam satu daftar menahan semua koneksi, sehingga video yang diketuk tampil hitam (22 Des 2026). Di HP diketuk lalu diputar langsung di
 * tempat: thumbnailnya mengecil hilang, judulnya tinggal di atas video, dan mengetuk judul menutup video (Cak Ed, 23 Des 2026). Layar penuh
 * memakai tombol bawaan pemutar. Di desktop diketuk lalu terbuka popup pratinjau. */
function videoCard(row: VideoRow): HTMLElement {
  const mode = preferredMode(row);
  const thumb = h('span', { class: 'ce-video-thumb' },
    h('img', { class: 'ce-video-thumb-img', src: thumbUrl(row.id), alt: '', width: 320, height: 320, loading: 'lazy', decoding: 'async' }),
    h('span', { class: 'ce-video-playmark ce-video-thumb-play', 'aria-hidden': 'true' }));
  const inline = h('div', { class: 'ce-video-inline' });
  const reveal = h('div', { class: 'ce-video-reveal', inert: true }, inline);
  const opener = h('button', { type: 'button', class: 'ce-list-item ce-tappable-row ce-guide-chapter ce-video-open', onClick: () => { if (isTouch()) toggleInline(); else play(row); } },
    thumb,
    h('div', null, h('strong', null, row.title), h('small', null, row.summary + (row.modes.length > 1 ? ' · HP dan Laptop' : ''))));
  const card = h('div', { class: 'ce-video-card' }, opener, reveal);
  let open = false;
  function setOpen(value: boolean): void {
    open = value;
    card.classList.toggle('is-open', value);
    reveal.inert = !value;
    opener.setAttribute('aria-label', (value ? 'Tutup video ' : 'Putar video ') + row.title);
  }
  function close(): void {
    const video = inline.querySelector('video');
    video?.pause();
    setOpen(false);
    // Belum sempat main (tautannya belum datang) atau gagal: ketukan berikutnya mulai dari awal. Isinya dibuang setelah selesai menutup.
    if (!video?.src) window.setTimeout(() => { if (!open) mount(inline); }, MOVE_MS);
    if (closeActive === close) closeActive = null;
  }
  const start = (): void => startPlayer(inline, row, mode, { controlslist: 'noremoteplayback' }, start, () => open);
  function toggleInline(): void {
    if (open) { close(); return; }
    closeActive?.();
    closeActive = close;
    setOpen(true);
    const video = inline.querySelector('video');
    if (video?.src) void video.play().catch(() => undefined);
    else start();
    followIntoView(card, 64 + inline.scrollHeight);
  }
  setOpen(false);
  return card;
}

/** Video yang relevan dengan satu bab, tampil di bawah ringkasan bab. Hanya video yang sudah diunggah; tanpa video atau
 * bila daftar gagal dimuat, bagian ini tidak tampil sama sekali (panduan tetap bisa dibaca). */
export function renderChapterVideos(guideRole: string, chapterId: string): HTMLElement {
  const host = h('section', { class: 'ce-guide-faqgroup ce-guide-chaptervideos', hidden: true });
  const wanted = new Set(videosForChapter(guideRole, chapterId).map((item) => item.id));
  if (!wanted.size) return host;
  void (guideRole === 'customer' ? loadPublicVideos() : loadVideos()).then((list) => {
    const rows = list.videos.filter((row) => wanted.has(row.id) && row.available.length > 0);
    if (!rows.length) return;
    host.hidden = false;
    mount(host, h('h2', null, 'Video Panduan'), h('div', { class: 'ce-list' }, rows.map(videoCard)));
  }).catch(() => undefined);
  return host;
}

/** Bagian Owner di daftar bab: unggah massal. Akun lain tidak melihat apa pun. */
export function renderVideoUploader(onUploaded: () => void = () => undefined): HTMLElement {
  const host = h('div', { class: 'ce-guide-videoupload', hidden: true });
  function paint(force: boolean): void {
    void loadVideos(force).then((list) => {
      if (!list.can_upload) return;
      host.hidden = false;
      mount(host, uploader(() => { paint(true); onUploaded(); }, list.videos.reduce((sum, row) => sum + row.available.length, 0)));
    }).catch(() => undefined);
  }
  paint(false);
  return host;
}

/** Staf Admin boleh melihat semua video, termasuk video aplikasi Driver, Merchant, dan pelanggan. Videonya tidak punya bab di panduan Admin,
 * jadi dikumpulkan di bawah daftar bab, satu lipatan untuk tiap aplikasi. */
export function renderAppVideos(host: HTMLElement = h('div', { class: 'ce-guide-appvideos', hidden: true })): HTMLElement {
  void loadVideos().then((list) => {
    const sections = ([['driver', 'Video Aplikasi Driver'], ['merchant', 'Video Aplikasi Merchant'], ['pelanggan', 'Video Untuk Pelanggan']] as const).flatMap(([group, label]) => {
      const rows = list.videos.filter((row) => row.group === group && row.available.length > 0);
      return rows.length ? [h('details', { class: 'ce-guide-faq ce-guide-appvideo' }, h('summary', null, label + ' (' + rows.length + ')'), h('div', { class: 'ce-list' }, rows.map(videoCard)))] : [];
    });
    if (!sections.length) return;
    host.hidden = false;
    mount(host, h('h2', null, 'Video Untuk Driver, Merchant, Dan Pelanggan'), h('p', { class: 'ce-muted ce-desc-hide' }, 'Admin bisa melihat semua video yang dipakai Driver, Merchant, dan pelanggan.'), sections);
  }).catch(() => undefined);
  return host;
}
