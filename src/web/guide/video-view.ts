import { ApiError, get, post, put } from '../ui/api.js';
import { button, errorState, openDialog, skeleton, toast } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { matchUploadName, thumbUrl, videosForChapter, TUTORIAL_VIDEOS, type VideoGroup, type VideoMode } from '../../shared/tutorial-videos.js';

type VideoRow = { id: string; group: VideoGroup; title: string; summary: string; modes: VideoMode[]; available: VideoMode[] };
type VideoList = { videos: VideoRow[]; can_upload: boolean };

/** Hanya satu video yang aktif: membuka video baru menutup dan menjeda video inline sebelumnya (pratinjaunya kembali ke thumbnail). */
let closeActive: (() => void) | null = null;

const PLAY_FAILED = 'Video terputus saat dimuat. Periksa koneksi Anda lalu coba lagi.';

const MODE_LABEL: Record<VideoMode, string> = { hp: 'Versi HP', desktop: 'Versi Laptop' };

/** Layar lebar mendapat versi laptop bila ada; selain itu versi HP. */
const preferredMode = (row: VideoRow): VideoMode => (window.innerWidth >= 900 && !isTouch() && row.available.includes('desktop') ? 'desktop' : row.available.includes('hp') ? 'hp' : row.available[0]!);

/** HP dan tablet (layar sentuh): video diputar langsung di bab dan boleh layar penuh. Desktop: hanya popup pratinjau. */
function isTouch(): boolean { return window.matchMedia('(hover: none) and (pointer: coarse)').matches; }

/** Pemutar satu video. Sampulnya langsung tampil selama video dimuat, dan kegagalan memuat tampil sebagai pesan dengan tombol ulang, bukan kotak hitam. */
function player(row: VideoRow, mode: VideoMode, url: string, extra: Record<string, unknown>, onFail: () => void): HTMLVideoElement {
  const video = h('video', { class: 'ce-video is-' + mode, controls: true, autoplay: true, playsinline: true, preload: 'auto', poster: thumbUrl(row.id), 'aria-label': row.title, src: url, ...extra });
  video.addEventListener('error', onFail, { once: true });
  return video;
}

const signedLink = async (row: VideoRow, mode: VideoMode): Promise<string> => (await post<{ url: string }>('tutorial-videos/' + row.id + '/link', { mode })).data.url;

function enterFullscreen(video: HTMLVideoElement): void {
  const legacy = video as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
  if (typeof video.requestFullscreen === 'function') void video.requestFullscreen().catch(() => undefined);
  else legacy.webkitEnterFullscreen?.();
}

async function play(row: VideoRow): Promise<void> {
  closeActive?.();
  let mode = preferredMode(row);
  const stage = h('div', { class: 'ce-video-stage' });
  const switcher = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Versi Video' });
  async function load(): Promise<void> {
    mount(stage, skeleton(3));
    try {
      const url = await signedLink(row, mode);
      // Desktop: pratinjau saja di popup, tanpa layar penuh dan tanpa gambar-dalam-gambar.
      const video = player(row, mode, url, { controlslist: 'nofullscreen noremoteplayback', disablepictureinpicture: true }, () => mount(stage, errorState(PLAY_FAILED, () => { void load(); })));
      mount(stage, video);
    } catch (error) {
      mount(stage, errorState(error instanceof ApiError ? error.message : 'Video belum bisa dibuka.', () => { void load(); }));
    }
  }
  function paintSwitch(): void {
    mount(switcher, row.available.map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(mode === value), onClick: () => { mode = value; paintSwitch(); void load(); } }, MODE_LABEL[value])));
  }
  paintSwitch();
  openDialog({ title: row.title, variant: 'modal', body: h('div', { class: 'ce-stack' }, row.available.length > 1 ? switcher : null, stage, h('p', { class: 'ce-muted ce-desc-hide' }, row.summary)), guard: false, onClose: () => { stage.querySelector('video')?.pause(); } });
  await load();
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
/** Daftar video yang boleh dilihat akun ini (diatur server), dimuat sekali per kunjungan dan dipakai semua bab. */
function loadVideos(force = false): Promise<VideoList> {
  if (!cache || force) {
    cache = get<VideoList>('tutorial-videos').then((response) => response.data);
    cache.catch(() => { cache = null; });
  }
  return cache;
}

/** Satu video di daftar bab: thumbnail 1:1 berisi judul, lalu judul dan ringkasan. Thumbnail adalah gambar kecil, bukan elemen video: belasan
 * elemen video dalam satu daftar menahan semua koneksi, sehingga video yang diketuk tampil hitam (22 Des 2026). Di HP diketuk lalu diputar langsung di
 * tempat dengan tombol Layar Penuh; di desktop diketuk lalu terbuka popup pratinjau. */
function videoCard(row: VideoRow): HTMLElement {
  const mode = preferredMode(row);
  const thumb = h('span', { class: 'ce-video-thumb' },
    h('img', { class: 'ce-video-thumb-img', src: thumbUrl(row.id), alt: '', width: 320, height: 320, loading: 'lazy', decoding: 'async' }),
    h('span', { class: 'ce-video-playmark ce-video-thumb-play', 'aria-hidden': 'true' }));
  const inline = h('div', { class: 'ce-video-inline', hidden: true });
  let opened = false;
  function close(): void {
    inline.querySelector('video')?.pause();
    inline.hidden = true;
    if (closeActive === close) closeActive = null;
  }
  async function openInline(): Promise<void> {
    if (opened) {
      const video = inline.querySelector('video');
      if (!inline.hidden) { close(); return; }
      closeActive?.();
      inline.hidden = false;
      closeActive = close;
      void video?.play().catch(() => undefined);
      return;
    }
    closeActive?.();
    opened = true;
    inline.hidden = false;
    closeActive = close;
    mount(inline, skeleton(3));
    try {
      const url = await signedLink(row, mode);
      const video = player(row, mode, url, { controlslist: 'noremoteplayback' }, () => {
        opened = false;
        mount(inline, errorState(PLAY_FAILED, () => { void openInline(); }));
      });
      mount(inline, video, h('div', { class: 'ce-video-actions' },
        button('Layar Penuh', { icon: 'expand', variant: 'secondary', onClick: () => enterFullscreen(video) }),
        button('Tutup', { variant: 'ghost', onClick: close })));
      inline.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch (error) {
      opened = false;
      if (closeActive === close) closeActive = null;
      mount(inline, errorState(error instanceof ApiError ? error.message : 'Video belum bisa dibuka.', () => { void openInline(); }));
    }
  }
  return h('div', { class: 'ce-video-card' },
    h('button', { type: 'button', class: 'ce-list-item ce-tappable-row ce-guide-chapter ce-video-open', 'aria-label': 'Putar video ' + row.title, onClick: () => { if (isTouch()) void openInline(); else void play(row); } },
      thumb,
      h('div', null, h('strong', null, row.title), h('small', null, row.summary + (row.modes.length > 1 ? ' · HP dan Laptop' : '')))),
    inline);
}

/** Video yang relevan dengan satu bab, tampil di bawah ringkasan bab. Hanya video yang sudah diunggah; tanpa video atau
 * bila daftar gagal dimuat, bagian ini tidak tampil sama sekali (panduan tetap bisa dibaca). */
export function renderChapterVideos(guideRole: string, chapterId: string): HTMLElement {
  const host = h('section', { class: 'ce-guide-faqgroup ce-guide-chaptervideos', hidden: true });
  const wanted = new Set(videosForChapter(guideRole, chapterId).map((item) => item.id));
  if (!wanted.size) return host;
  void loadVideos().then((list) => {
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

/** Staf Admin boleh melihat semua video, termasuk video aplikasi Driver dan Merchant. Videonya tidak punya bab di panduan Admin,
 * jadi dikumpulkan di bawah daftar bab, satu lipatan untuk tiap aplikasi. */
export function renderAppVideos(host: HTMLElement = h('div', { class: 'ce-guide-appvideos', hidden: true })): HTMLElement {
  void loadVideos().then((list) => {
    const sections = ([['driver', 'Video Aplikasi Driver'], ['merchant', 'Video Aplikasi Merchant']] as const).flatMap(([group, label]) => {
      const rows = list.videos.filter((row) => row.group === group && row.available.length > 0);
      return rows.length ? [h('details', { class: 'ce-guide-faq ce-guide-appvideo' }, h('summary', null, label + ' (' + rows.length + ')'), h('div', { class: 'ce-list' }, rows.map(videoCard)))] : [];
    });
    if (!sections.length) return;
    host.hidden = false;
    mount(host, h('h2', null, 'Video Untuk Driver Dan Merchant'), h('p', { class: 'ce-muted ce-desc-hide' }, 'Admin bisa melihat semua video yang dipakai Driver dan Merchant.'), sections);
  }).catch(() => undefined);
  return host;
}
