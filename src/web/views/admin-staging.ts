import type { AppContext } from '../session.js';
import { get, post, put } from '../ui/api.js';
import { badge, button, card, errorState, friendlyError, skeleton, toast } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { liveRefresh } from '../ui/realtime.js';
import { decisions, type View } from './admin-release.js';

type Ticket = { role: 'customer' | 'merchant' | 'driver' | 'admin'; label: string; account: string; url: string };
type CheckItem = { key: string; text: string; indicator: string; status: 'ok' | 'bad' | null };
type Checklist = { groups: { number: number; title: string; items: CheckItem[] }[]; missing: { number: number; title: string }[]; total: number; done: number; failed: number };

const FRAME_ALLOW = 'geolocation; camera; microphone; clipboard-write; fullscreen';

/** Four frames (one per staging app), already signed in as the test accounts. They share one staging database and one realtime stream, so what happens in one shows up in the others. */
function frames(host: HTMLElement): void {
  const frameBoxes = new Map<Ticket['role'], { box: HTMLElement; frame: HTMLIFrameElement; ticket: Ticket }>();
  // Four live apps stacked on a phone are a long scroll away from the checklist; start a phone on one app at a time.
  let mode: 'grid' | 'single' = window.matchMedia('(max-width: 700px)').matches ? 'single' : 'grid';
  let current: Ticket['role'] = 'customer';
  const grid = h('div', { class: 'ce-stg-grid is-grid' });
  const modeButtons = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Tampilan aplikasi' });
  const paintMode = (): void => {
    grid.classList.toggle('is-grid', mode === 'grid');
    grid.classList.toggle('is-single', mode === 'single');
    for (const [role, item] of frameBoxes) item.box.hidden = mode === 'single' && role !== current;
    for (const node of Array.from(modeButtons.children)) { const el = node as HTMLElement; el.setAttribute('aria-pressed', String(el.dataset.mode === mode)); }
    for (const node of Array.from(picker.children)) { const el = node as HTMLElement; el.setAttribute('aria-pressed', String(el.dataset.role === current)); }
    picker.hidden = mode !== 'single';
  };
  const picker = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Pilih aplikasi' });
  const leaveFull = (): void => { for (const item of frameBoxes.values()) item.box.classList.remove('is-full'); document.body.classList.remove('ce-stg-locked'); };
  const onKey = (event: KeyboardEvent): void => { if (!host.isConnected) { document.removeEventListener('keydown', onKey); leaveFull(); return; } if (event.key === 'Escape') leaveFull(); };
  document.addEventListener('keydown', onKey);

  const reloadFrame = async (role: Ticket['role']): Promise<void> => {
    try {
      const { data } = await post<{ enabled: boolean; apps: Ticket[] }>('admin/release/embed-tickets', {});
      const fresh = data.apps.find((app) => app.role === role);
      const item = frameBoxes.get(role);
      if (fresh && item) { item.ticket = fresh; item.frame.src = fresh.url; }
    } catch (error) { toast(error instanceof Error ? error.message : 'Gagal memuat ulang.', 'error'); }
  };

  const build = (tickets: Ticket[]): void => {
    for (const ticket of tickets) {
      const frame = h('iframe', { class: 'ce-stg-frame', title: 'Staging ' + ticket.label, src: ticket.url, allow: FRAME_ALLOW, loading: 'eager' });
      const full = button('⛶', { variant: 'ghost', size: 'sm', label: 'Layar penuh ' + ticket.label, onClick: () => { leaveFull(); box.classList.add('is-full'); document.body.classList.add('ce-stg-locked'); } });
      const close = button('Tutup (Esc)', { variant: 'secondary', size: 'sm', onClick: leaveFull });
      close.classList.add('ce-stg-close');
      const box = h('div', { class: 'ce-stg-box is-' + ticket.role },
        h('div', { class: 'ce-stg-head' }, h('b', null, ticket.label), h('small', null, ticket.account), button('↻', { variant: 'ghost', size: 'sm', label: 'Muat ulang ' + ticket.label, onClick: () => { void reloadFrame(ticket.role); } }), full, close),
        frame);
      frameBoxes.set(ticket.role, { box, frame, ticket });
      grid.append(box);
      picker.append(h('button', { type: 'button', class: 'ce-tab', 'data-role': ticket.role, 'aria-pressed': 'false', onClick: () => { current = ticket.role; paintMode(); } }, ticket.label));
    }
    for (const [key, label] of [['grid', 'Berdampingan (4)'], ['single', 'Satu Aplikasi']] as const) modeButtons.append(h('button', { type: 'button', class: 'ce-tab', 'data-mode': key, 'aria-pressed': 'false', onClick: () => { mode = key; paintMode(); } }, label));
    paintMode();
  };
  mount(host, h('div', { class: 'ce-stack' }, h('div', { class: 'ce-stg-modes' }, modeButtons, picker), grid));
  void (async () => {
    try {
      const { data } = await post<{ enabled: boolean; apps: Ticket[] }>('admin/release/embed-tickets', {});
      if (!data.enabled) { mount(host, card('Uji Staging Belum Aktif', h('p', null, 'Kunci tiket login belum dipasang di server (STAGING_LOGIN_SECRET). Lihat docs/PANTAU_RILIS.md.'))); return; }
      build(data.apps);
    } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Gagal menyiapkan aplikasi staging.')); }
  })();
}

function checklistPanel(data: Checklist, reload: () => void): HTMLElement {
  const mark = (item: CheckItem, status: 'ok' | 'bad'): void => { void put('admin/release/checklist', { key: item.key, status: item.status === status ? null : status }).then(reload).catch((error) => toast(friendlyError(error), 'error')); };
  const rows = data.groups.map((group) => h('div', { class: 'ce-stg-group' },
    h('b', null, '#' + group.number + ' ' + group.title),
    group.items.map((item) => h('div', { class: 'ce-stg-item is-' + (item.status ?? 'open') },
      h('span', { class: 'ce-stg-text' }, item.text, item.indicator ? h('small', null, 'Berhasil: ' + item.indicator) : null),
      h('span', { class: 'ce-stg-marks' },
        h('button', { type: 'button', class: 'ce-stg-mark ok', 'aria-pressed': String(item.status === 'ok'), 'aria-label': 'Lolos', onClick: () => mark(item, 'ok') }, '✓'),
        h('button', { type: 'button', class: 'ce-stg-mark bad', 'aria-pressed': String(item.status === 'bad'), 'aria-label': 'Gagal', onClick: () => mark(item, 'bad') }, '✗'))))));
  const empty = data.total === 0 ? h('p', { class: 'ce-muted ce-keep' }, data.missing.length ? 'Perubahan di Staging belum punya daftar cek.' : 'Tidak ada perubahan yang menunggu dicek.') : null;
  return card('Daftar Cek', h('div', { class: 'ce-stack' }, empty, rows,
    data.missing.length ? h('small', { class: 'ce-muted' }, 'Tanpa daftar cek: ' + data.missing.map((pull) => '#' + pull.number).join(', ') + '. Coba manual, atau minta daftar ditambahkan di deskripsi perubahannya.') : null,
    h('small', { class: 'ce-muted ce-desc-hide' }, 'Daftar diambil otomatis dari deskripsi tiap perubahan. Tanda ✓ dan ✗ tersimpan.')),
  { action: data.total ? badge(data.done + ' dari ' + data.total, data.failed ? 'danger' : data.done === data.total ? 'success' : 'brand') : null, className: 'ce-stg-checks' });
}

export function renderAdminStaging(host: HTMLElement, _app: AppContext): void {
  const framesHost = h('div');
  const side = h('div', { class: 'ce-stack' }, skeleton(3));
  const bar = h('div');
  mount(host, h('div', { class: 'ce-stack' },
    h('div', { class: 'ce-page-head' }, h('div', null, h('h2', { class: 'ce-section-title' }, 'Uji Staging'), h('p', { class: 'ce-muted ce-desc-hide' }, 'Coba aplikasi, centang hasilnya di daftar cek, lalu putuskan. Semua aplikasi memakai data staging yang sama dan berubah langsung.'))),
    h('div', { class: 'ce-stg-split' }, framesHost, side), bar));
  frames(framesHost);
  const load = async (): Promise<void> => {
    try {
      const [{ data: list }, { data: release }] = await Promise.all([get<Checklist>('admin/release/checklist'), get<View>('admin/release')]);
      const warning = list.failed ? 'Ada ' + list.failed + ' poin yang ditandai gagal.' : list.total > list.done ? 'Masih ada ' + (list.total - list.done) + ' poin yang belum dicek.' : '';
      mount(side, checklistPanel(list, () => { void load(); }));
      if (!release.configured) { mount(bar, card('Keputusan', h('p', null, release.message))); return; }
      const summary = list.failed ? 'Ada ' + list.failed + ' poin gagal. Sebaiknya tahan produksi.' : list.total === 0 ? 'Tidak ada daftar cek untuk perubahan ini.' : list.total > list.done ? 'Masih ada ' + (list.total - list.done) + ' poin yang belum dicek.' : 'Semua poin sudah lolos.';
      mount(bar, h('div', { class: 'ce-stack' }, h('p', { class: 'ce-stg-summary is-' + (list.failed ? 'bad' : list.total > list.done ? 'open' : 'ok') }, summary), decisions(release, () => { void load(); }, warning) ?? h('p', { class: 'ce-muted ce-keep' }, 'Belum ada keputusan yang perlu diambil saat ini.')));
    } catch (error) { mount(side, errorState(error instanceof Error ? error.message : 'Gagal memuat daftar cek.', () => { void load(); })); }
  };
  void load();
  liveRefresh(host, ['release'], load, 20_000);
}
