import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { badge, button, card, confirmDialog, errorState, friendlyError, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { liveRefresh } from '../ui/realtime.js';

type Working = { kind: 'ci' | 'staging' | 'production' | 'other'; run_id: number; title: string; pr_number: number | null; sha: string; started_at: string; step_done: number; step_total: number; step_name: string | null; percent: number; avg_seconds: number | null; url: string };
export type Snapshot = {
  configured: true; generated_at: string;
  runner: { known: boolean; online: boolean | null; busy: boolean | null; name: string | null };
  working: Working | null; waiting_runs: number; stalled_minutes: number | null;
  staging: { sha: string | null; at: string | null; state: 'ok' | 'running' | 'failed' | 'none'; failed_step: string | null; is_main: boolean };
  production: { sha: string | null; at: string | null; state: 'ok' | 'running' | 'failed' | 'none' };
  main: { sha: string; title: string } | null;
  pending: { numbers: number[]; count: number };
  queue: { number: number; title: string; draft: boolean; state: 'testing' | 'queued' | 'ready' | 'waiting' | 'broken' }[];
  events: { at: string; tone: 'ok' | 'bad' | 'info' | 'neutral'; text: string }[];
  actions: { deploy_production: { available: boolean; reason: string | null; sha: string | null }; retry_staging: { available: boolean; reason: string | null; sha: string | null } };
};
export type View = Snapshot | { configured: false; message: string };

const REFRESH_MS = 15_000;
const KIND_LABEL: Record<Working['kind'], string> = { ci: 'Sedang dites', staging: 'Sedang dipasang ke Staging', production: 'Sedang dipasang ke aplikasi asli', other: 'Sedang berjalan' };
const QUEUE_LABEL: Record<Snapshot['queue'][number]['state'], [string, Tone]> = { testing: ['Sedang dites', 'info'], queued: ['Antre dites', 'neutral'], ready: ['Siap digabung', 'success'], waiting: ['Menunggu giliran', 'neutral'], broken: ['Perlu perbaikan', 'danger'] };
const wibTime = (iso: string): string => new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(/\./g, '.');
const clock = (iso: string): string => new Date(iso).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' }).replace(':', '.');
export const spoken = (totalSeconds: number): string => { const s = Math.max(0, Math.round(totalSeconds)); const m = Math.floor(s / 60); return m ? m + ' menit ' + (s % 60) + ' detik' : s + ' detik'; };
const short = (sha: string | null): string => (sha ? sha.slice(0, 7) : '-');

function hero(data: Snapshot, tickers: (() => void)[]): HTMLElement {
  const work = data.working;
  if (!work && data.stalled_minutes !== null) {
    return h('section', { class: 'ce-rel-hero is-stalled', role: 'alert' }, h('div', { class: 'ce-rel-hero-top' }, h('span', { class: 'ce-rel-hero-ico' }, '⚠️'), h('div', null,
      h('div', { class: 'ce-rel-hero-title' }, 'Runner diam ' + data.stalled_minutes + ' menit'),
      h('div', { class: 'ce-rel-hero-sub' }, data.waiting_runs + ' proses menunggu, tetapi tidak ada yang dikerjakan. Komputer pekerja (runner caked-vps) kemungkinan mati atau macet. Kabari Claude di chat proyek.'))));
  }
  if (!work) {
    return h('section', { class: 'ce-rel-hero is-idle' }, h('div', { class: 'ce-rel-hero-top' }, h('span', { class: 'ce-rel-hero-ico' }, '✓'), h('div', null, h('div', { class: 'ce-rel-hero-title' }, 'Tidak ada proses yang berjalan'), h('div', { class: 'ce-rel-hero-sub' }, data.waiting_runs ? data.waiting_runs + ' proses menunggu giliran.' : 'Runner menganggur, siap menerima pekerjaan berikutnya.'))));
  }
  const title = work.kind === 'ci' && work.pr_number ? KIND_LABEL.ci + ': perubahan #' + work.pr_number : KIND_LABEL[work.kind];
  const elapsed = h('b', null, '');
  const left = h('b', null, '');
  const bar = h('span');
  const paint = (): void => {
    const seconds = (Date.now() - Date.parse(work.started_at)) / 1000;
    elapsed.textContent = spoken(seconds);
    const remaining = work.avg_seconds ? Math.max(60, work.avg_seconds - seconds) : null;
    left.textContent = remaining ? 'sekitar ' + Math.max(1, Math.round(remaining / 60)) + ' menit' : 'belum bisa diperkirakan';
    const estimate = work.step_total ? work.percent : work.avg_seconds ? Math.min(95, Math.round((seconds / work.avg_seconds) * 100)) : work.percent;
    bar.style.width = Math.max(4, estimate) + '%';
  };
  paint(); tickers.push(paint);
  return h('section', { class: 'ce-rel-hero' },
    h('div', { class: 'ce-rel-hero-top' }, h('span', { class: 'ce-rel-hero-ico' }, '⏳'), h('div', null, h('div', { class: 'ce-rel-hero-title' }, title), h('div', { class: 'ce-rel-hero-sub' }, work.title))),
    h('div', { class: 'ce-rel-bar', role: 'progressbar', 'aria-label': 'Kemajuan proses' }, bar),
    h('div', { class: 'ce-rel-hero-meta' }, h('span', null, 'Berjalan ', elapsed), h('span', null, work.step_name ? work.step_name + (work.step_total ? ' (' + (work.step_done + 1) + '/' + work.step_total + ')' : '') : ''), h('span', null, 'Sisa ', left)),
    data.waiting_runs ? h('div', { class: 'ce-rel-hero-note' }, data.waiting_runs + ' proses lain menunggu giliran (runner hanya bisa satu pekerjaan sekali jalan).') : null);
}

export function decisions(data: Snapshot, reload: () => void, warning = ''): HTMLElement | null {
  const rows: HTMLElement[] = [];
  const run = (label: string, path: string, confirmTitle: string, confirmText: string, okText: string, destructive = false): ((event: MouseEvent, target: HTMLButtonElement) => void) => (_event, target) => {
    void (async () => {
      if (!(await confirmDialog(confirmTitle, confirmText, label, destructive))) return;
      await withBusy(target, async () => { await post(path, {}); toast(okText, 'success'); reload(); }, (error) => toast(friendlyError(error), 'error'));
    })();
  };
  const deploy = data.actions.deploy_production;
  if (deploy.available) {
    const list = data.pending.numbers.length ? data.pending.numbers.map((n) => '#' + n).join(', ') : 'versi terbaru';
    rows.push(h('div', { class: 'ce-rel-ask' },
      h('div', null, h('b', null, 'Pasang ' + (data.pending.count || 'perubahan') + ' perubahan ke aplikasi asli?'), h('small', null, 'Sudah berjalan di Staging: ' + list + '. Pastikan sudah Cak Ed coba dan cocok.')),
      button('Deploy Production', { variant: 'primary', icon: 'check', onClick: run('Deploy Production', 'admin/release/deploy-production', 'Pasang ke aplikasi asli?', (warning ? warning + ' ' : '') + 'Versi ' + short(deploy.sha) + ' (' + list + ') akan langsung dipakai pelanggan, driver, dan merchant. Lanjutkan?', 'Perintah deploy production terkirim. Pantau kemajuannya di atas.') })));
  }
  const retry = data.actions.retry_staging;
  if (retry.available && data.staging.state === 'failed') {
    rows.push(h('div', { class: 'ce-rel-ask' },
      h('div', null, h('b', null, 'Pemasangan ke Staging gagal'), h('small', null, data.staging.failed_step ? 'Gagal di langkah: ' + data.staging.failed_step + '. Bisa dicoba ulang setelah penyebabnya diperbaiki.' : 'Bisa dicoba ulang setelah penyebabnya diperbaiki.')),
      button('Coba Ulang', { variant: 'secondary', onClick: run('Coba Ulang', 'admin/release/retry-staging', 'Coba ulang pemasangan Staging?', 'Pemasangan ke Staging untuk versi ' + short(retry.sha) + ' dijalankan lagi.', 'Pemasangan Staging dijalankan ulang.') })));
  }
  if (!rows.length) return null;
  return card('Menunggu Keputusan Cak Ed', h('div', { class: 'ce-stack' }, rows), { className: 'ce-rel-decide' });
}

function road(data: Snapshot): HTMLElement {
  const queued = data.queue.filter((item) => item.state === 'testing' || item.state === 'queued').length;
  const stop = (label: string, note: string | null, tone: Tone, badgeText: string, detail: string, extra = ''): HTMLElement =>
    h('div', { class: 'ce-rel-stop ' + extra }, h('span', { class: 'ce-rel-stop-label' }, label, note ? h('i', null, ' ' + note) : null), badge(badgeText, tone), h('small', null, detail));
  const s = data.staging; const p = data.production;
  const stageText = s.state === 'failed' ? 'Gagal dipasang' : s.state === 'running' ? 'Sedang dipasang' : s.state === 'none' ? 'Belum ada' : s.is_main ? 'Sudah versi terbaru' : 'Menunggu versi terbaru';
  const stageTone: Tone = s.state === 'failed' ? 'danger' : s.state === 'running' ? 'info' : s.state === 'ok' && s.is_main ? 'success' : 'warning';
  return h('div', { class: 'ce-rel-road' },
    stop('Antre Dites', null, 'neutral', queued + ' perubahan', 'Perubahan yang sedang dites atau menunggu giliran tes'),
    h('span', { class: 'ce-rel-arrow', 'aria-hidden': 'true' }, '→'),
    stop('Staging', '(uji coba)', stageTone, stageText, 'Versi ' + short(s.sha) + (s.at ? ' · ' + wibTime(s.at) : ''), s.state === 'failed' ? 'is-bad' : ''),
    h('span', { class: 'ce-rel-arrow', 'aria-hidden': 'true' }, '→'),
    stop('Produksi', '(aplikasi asli)', p.state === 'failed' ? 'danger' : p.state === 'running' ? 'info' : 'success', p.state === 'failed' ? 'Pemasangan terakhir gagal' : p.state === 'running' ? 'Sedang dipasang' : 'Aman', 'Versi ' + short(p.sha) + (p.at ? ' · ' + wibTime(p.at) : ''), p.state === 'ok' ? 'is-ok' : p.state === 'failed' ? 'is-bad' : ''));
}

function details(data: Snapshot): HTMLElement {
  const queue = data.queue.length ? h('ul', { class: 'ce-rel-list' }, data.queue.map((item) => { const [text, tone] = QUEUE_LABEL[item.state]; return h('li', null, h('b', null, '#' + item.number), h('span', null, item.title), badge(text, tone)); })) : h('p', { class: 'ce-muted ce-keep' }, 'Tidak ada perubahan yang antre.');
  const events = data.events.length ? h('ul', { class: 'ce-rel-time' }, data.events.map((item) => h('li', null, h('i', { class: 'ce-rel-dot is-' + item.tone }), h('time', null, clock(item.at)), h('span', null, item.text)))) : h('p', { class: 'ce-muted ce-keep' }, 'Belum ada kejadian.');
  const runner = data.runner.known ? (data.runner.online === false ? badge('Mati', 'danger') : data.runner.busy ? badge('Sibuk', 'warning') : badge('Menganggur', 'success')) : badge(data.working ? 'Sibuk' : 'Menganggur', data.working ? 'warning' : 'success');
  return h('details', { class: 'ce-card ce-rel-details' }, h('summary', null, 'Lihat rincian: antrean perubahan, kejadian, arti istilah'),
    h('div', { class: 'ce-card-body' }, h('div', { class: 'ce-stack' },
      h('h4', null, 'Antrean Perubahan (' + data.queue.length + ')'), queue,
      h('small', { class: 'ce-muted ce-desc-hide' }, '“Menunggu giliran” = masih draf atau belum dites.'),
      h('h4', null, 'Kejadian Terbaru'), events,
      h('h4', null, 'Arti Istilah'),
      h('dl', { class: 'ce-kv' },
        h('div', null, h('dt', null, 'Dites'), h('dd', null, 'Komputer memeriksa otomatis apakah perubahan merusak sesuatu. Lulus = hijau.')),
        h('div', null, h('dt', null, 'Staging'), h('dd', null, 'Aplikasi uji coba, untuk dicoba Cak Ed dulu sebelum aplikasi asli diubah.')),
        h('div', null, h('dt', null, 'Produksi'), h('dd', null, 'Aplikasi asli yang dipakai pelanggan, driver, dan merchant.')),
        h('div', null, h('dt', null, 'Runner'), h('dd', null, 'Komputer pekerja yang menjalankan tes dan pemasangan, satu pekerjaan sekali jalan. Sekarang: ', runner))))));
}

function notReady(message: string): HTMLElement {
  return card('Pantau Rilis Belum Aktif', h('div', { class: 'ce-stack' }, h('p', null, message), h('p', { class: 'ce-muted ce-desc-hide' }, 'Setelah token dipasang dan aplikasi dijalankan ulang, halaman ini terisi otomatis.')));
}

export function renderAdminRelease(host: HTMLElement, _app: AppContext): void {
  const body = h('div', { class: 'ce-stack ce-release' }, skeleton(4));
  const stamp = h('small', { class: 'ce-muted' }, 'Memuat...');
  const tickers: (() => void)[] = [];
  mount(host, h('div', { class: 'ce-stack' }, h('div', { class: 'ce-page-head' }, h('div', null, h('h2', { class: 'ce-section-title' }, 'Pantau Rilis'), h('p', { class: 'ce-muted ce-desc-hide' }, 'Kondisi perubahan aplikasi, dan keputusan yang menunggu Cak Ed. Terbarui otomatis.')), stamp), body));
  let loadedAt = 0;
  const load = async (): Promise<void> => {
    try {
      const { data } = await get<View>('admin/release');
      loadedAt = Date.now();
      tickers.length = 0;
      if (!data.configured) { mount(body, notReady(data.message)); stamp.textContent = ''; return; }
      mount(body, hero(data, tickers), decisions(data, () => { void load(); }), h('h3', { class: 'ce-rel-h3' }, 'Posisi Aplikasi'), road(data), details(data));
    } catch (error) {
      mount(body, errorState(error instanceof Error ? error.message : 'Gagal memuat Pantau Rilis.', () => { void load(); }));
    }
  };
  const seconds = window.setInterval(() => {
    if (!host.isConnected) { window.clearInterval(seconds); return; }
    for (const tick of tickers) tick();
    if (loadedAt) stamp.textContent = '● Langsung · diperbarui ' + Math.max(0, Math.round((Date.now() - loadedAt) / 1000)) + ' detik lalu';
  }, 1000);
  void load();
  liveRefresh(host, ['release'], load, REFRESH_MS);
}
