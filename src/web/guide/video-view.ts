import { ApiError, get, post, put } from '../ui/api.js';
import { button, emptyState, errorState, openDialog, skeleton, toast } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { GROUP_LABELS, matchUploadName, type VideoGroup, type VideoMode } from '../../shared/tutorial-videos.js';

type VideoRow = { id: string; group: VideoGroup; title: string; summary: string; modes: VideoMode[]; available: VideoMode[] };
type VideoList = { videos: VideoRow[]; can_upload: boolean };

const MODE_LABEL: Record<VideoMode, string> = { hp: 'Versi HP', desktop: 'Versi Laptop' };
const GROUP_ORDER: VideoGroup[] = ['driver', 'merchant', 'admin', 'hrd', 'keuangan'];

/** Layar lebar mendapat versi laptop bila ada; selain itu versi HP. */
const preferredMode = (row: VideoRow): VideoMode => (window.innerWidth >= 900 && row.available.includes('desktop') ? 'desktop' : row.available.includes('hp') ? 'hp' : row.available[0]!);

async function play(row: VideoRow): Promise<void> {
  let mode = preferredMode(row);
  const stage = h('div', { class: 'ce-video-stage' });
  const switcher = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Versi Video' });
  async function load(): Promise<void> {
    mount(stage, skeleton(3));
    try {
      const { data } = await post<{ url: string }>('tutorial-videos/' + row.id + '/link', { mode });
      const video = h('video', { class: 'ce-video is-' + mode, controls: true, playsinline: true, preload: 'metadata', 'aria-label': row.title, src: data.url });
      mount(stage, video);
    } catch (error) {
      mount(stage, errorState(error instanceof ApiError ? error.message : 'Video belum bisa dibuka.', () => { void load(); }));
    }
  }
  function paintSwitch(): void {
    mount(switcher, row.available.map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(mode === value), onClick: () => { mode = value; paintSwitch(); void load(); } }, MODE_LABEL[value])));
  }
  paintSwitch();
  openDialog({ title: row.title, variant: 'modal', body: h('div', { class: 'ce-stack' }, row.available.length > 1 ? switcher : null, stage, h('p', { class: 'ce-muted' }, row.summary)), guard: false, onClose: () => { stage.querySelector('video')?.pause(); } });
  await load();
}

/** Unggah massal oleh Owner: tiap berkas dicocokkan dengan videonya lewat nama berkas, lalu dikirim satu per satu. */
function uploader(onDone: () => void): HTMLElement {
  const input = h('input', { type: 'file', accept: 'video/mp4,.mp4', multiple: true, class: 'ce-visually-hidden', 'aria-label': 'Pilih berkas video MP4' }) as HTMLInputElement;
  const status = h('div', { class: 'ce-video-upload-status', role: 'status', 'aria-live': 'polite' });
  async function run(files: File[]): Promise<void> {
    const matched = files.map((file) => ({ file, match: matchUploadName(file.name) }));
    const unknown = matched.filter((item) => !item.match).map((item) => item.file.name);
    const lines: HTMLElement[] = [];
    let done = 0;
    const paint = (current: string | null): void => mount(status,
      h('p', null, 'Terunggah: ' + done + ' dari ' + matched.filter((item) => item.match).length + (current ? '. Sedang mengunggah ' + current + '…' : '.')),
      unknown.length ? h('p', { class: 'ce-muted' }, 'Nama berkas tidak dikenali dan dilewati: ' + unknown.join(', ')) : null, lines);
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
    h('strong', null, 'Unggah Video'),
    h('p', { class: 'ce-muted' }, 'Pilih banyak berkas MP4 sekaligus. Nama berkas harus memuat kode video, misalnya T01-merchant-daftar.mp4 atau A01-admin-dashboard-desktop.mp4. Unggahan baru menggantikan video lama.'),
    button('Pilih Berkas Video', { icon: 'upload', variant: 'secondary', onClick: () => input.click() }), input, status);
}

/** Tab Video di Panduan Dan FAQ: daftar video yang boleh dilihat akun ini (diatur server), diputar dalam popup. */
export function renderVideoTab(host: HTMLElement): void {
  async function load(): Promise<void> {
    mount(host, skeleton(5));
    let list: VideoList;
    try { list = (await get<VideoList>('tutorial-videos')).data; }
    catch (error) { mount(host, errorState(error instanceof ApiError ? error.message : 'Daftar video belum bisa dimuat.', () => { void load(); })); return; }
    const groups = GROUP_ORDER.filter((group) => list.videos.some((row) => row.group === group));
    const sections = groups.map((group) => {
      const rows = list.videos.filter((row) => row.group === group);
      return h('section', { class: 'ce-guide-faqgroup' },
        groups.length > 1 ? h('h3', null, GROUP_LABELS[group]) : null,
        h('div', { class: 'ce-list' }, rows.map((row) => {
          const ready = row.available.length > 0;
          const versions = row.modes.length > 1 ? ' · HP dan Laptop' : '';
          return h('button', { type: 'button', class: 'ce-list-item ce-tappable-row ce-guide-chapter' + (ready ? '' : ' is-pending'), disabled: !ready, onClick: () => { void play(row); } },
            h('span', { class: 'ce-guide-num ce-video-playmark', 'aria-hidden': 'true' }),
            h('div', null, h('strong', null, row.title), h('small', null, ready ? row.summary + versions : 'Segera hadir')),
            ready ? icon('chevron', { size: 18 }) : null);
        })));
    });
    mount(host,
      list.can_upload ? uploader(() => { void load(); }) : null,
      sections.length ? sections : emptyState('file', 'Belum Ada Video', 'Video tutorial untuk peran Anda belum tersedia.'));
  }
  void load();
}
