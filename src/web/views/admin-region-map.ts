import type { AppContext } from '../session.js';
import { downloadFile, get, post, put, del } from '../ui/api.js';
import { badge, button, card, progressBar, confirmDialog, dataTable, openDialog, emptyState, errorState, field, friendlyError, skeleton, stat, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { loadLibrary, type Library, type MapConfig } from '../ui/live-map.js';
import { pager } from '../ui/pager.js';
import type { HubSection } from './admin-hub.js';

/**
 * Peta Region (Cak Ed, 22 Nov 2026, poin 26). Boundaries of the Master Ongkir regions come from open data and are matched by name; the
 * Owner only confirms the uncertain ones and draws the ones nobody found. A tap on the map shows which region the point falls in.
 */
type Summary = { regions: number; mapped: number; pending: number; rejected: number; not_found: number; job: Job; research?: Research };
type ResearchItem = { region_name: string; state: 'waiting' | 'running' | 'mapped' | 'pending' | 'not_found' | 'failed'; note: string | null };
type Research = { status: 'idle' | 'running' | 'done'; items: ResearchItem[] };
type Candidate = { area_id: string; region_key: string; region_name: string; boundary_id: string | null; status: 'ACTIVE' | 'PENDING' | 'NOT_FOUND'; uses_this: boolean; reviewed: boolean };
type Owners = { id: string; desa: string; kecamatan: string | null; bbox: [number, number, number, number]; candidates: Candidate[] };
const RESEARCH_STATE: Record<ResearchItem['state'], [string, Tone]> = { waiting: ['Antre', 'neutral'], running: ['Dicari', 'info'], mapped: ['Terpetakan', 'success'], pending: ['Menunggu Konfirmasi', 'warning'], not_found: ['Tidak Ada', 'danger'], failed: ['Gagal', 'danger'] };
const CANDIDATE_STATE: Record<Candidate['status'], [string, Tone]> = { ACTIVE: ['Sudah Dipetakan', 'success'], PENDING: ['Menunggu', 'warning'], NOT_FOUND: ['Belum Dipetakan', 'neutral'] };
type KabRow = { name: string; regions: number; samples?: string[]; status: 'waiting' | 'running' | 'done' | 'partial' | 'failed'; kecamatan_total: number; kecamatan_done: number; kecamatan_skipped: number; desa: number; mapped: number; current: string | null; note: string | null };
type Progress = { kabupaten: KabRow[]; no_kabupaten: number; busy: string | null; busy_until: string | null };
type Job = { status: 'idle' | 'running' | 'done' | 'failed'; started_at: string | null; finished_at: string | null; message: string; summary: ImportSummary | null; progress?: Progress | null };
const KAB_STATUS: Record<KabRow['status'], [string, Tone]> = { waiting: ['Menunggu', 'neutral'], running: ['Berjalan', 'info'], done: ['Selesai', 'success'], partial: ['Sebagian', 'warning'], failed: ['Gagal', 'danger'] };

/** How long the import has run, as "12 Menit 05 Detik". */
function elapsed(start: string | null, end: string | null): string {
  if (!start) return '';
  const seconds = Math.max(0, Math.round(((end ? Date.parse(end) : Date.now()) - Date.parse(start)) / 1000));
  const minutes = Math.floor(seconds / 60);
  return (minutes ? minutes + ' Menit ' : '') + String(seconds % 60).padStart(2, '0') + ' Detik';
}

/** The import broken down per kabupaten (kecamatan done out of all, villages found, regions mapped), so a long run never looks stuck. */
function progressView(job: Job): HTMLElement | null {
  const progress = job.progress;
  if (!progress || progress.kabupaten.length === 0) return null;
  const rows = progress.kabupaten;
  const kecTotal = rows.reduce((sum, row) => sum + row.kecamatan_total, 0);
  const kecDone = rows.reduce((sum, row) => sum + row.kecamatan_done, 0);
  const kabDone = rows.filter((row) => row.status === 'done' || row.status === 'partial' || row.status === 'failed').length;
  const percent = kecTotal ? Math.round(((kabDone / rows.length) * 0.3 + (kecDone / kecTotal) * 0.7) * 100) : Math.round((kabDone / rows.length) * 100);
  const busyLeft = progress.busy_until ? Math.max(0, Math.round((Date.parse(progress.busy_until) - Date.now()) / 1000)) : 0;
  return h('div', { class: 'ce-stack' },
    h('div', { class: 'ce-actions' },
      badge(kabDone + ' Dari ' + rows.length + ' Kabupaten', 'neutral'),
      badge(kecDone + (kecTotal ? ' Dari ' + kecTotal : '') + ' Kecamatan', 'neutral'),
      badge(rows.reduce((sum, row) => sum + row.desa, 0) + ' Desa Ditemukan', 'neutral'),
      badge(rows.reduce((sum, row) => sum + row.mapped, 0) + ' Region Terpetakan', 'success'),
      job.started_at ? badge('Waktu ' + elapsed(job.started_at, job.finished_at), 'neutral') : null),
    job.status === 'running' ? progressBar(percent, 'Kemajuan Impor') : null,
    progress.busy && job.status === 'running' ? h('p', { class: 'ce-hint ce-keep' }, 'Server Peta Sedang Sibuk, Dicoba Lagi Otomatis' + (busyLeft ? ' Dalam ' + busyLeft + ' Detik' : '') + '. Impor Tidak Macet.') : null,
    dataTable([{ label: 'Kabupaten', title: true }, { label: 'Region', num: true }, { label: 'Kecamatan', num: true }, { label: 'Desa Ditemukan', num: true }, { label: 'Region Terpetakan', num: true }, { label: 'Status' }],
      rows.map((row) => [
        h('div', null, h('strong', null, row.name), row.current ? h('div', { class: 'ce-hint' }, 'Sedang: ' + row.current) : null, row.note ? h('div', { class: 'ce-hint' }, row.note) : null, row.samples?.length ? h('div', { class: 'ce-hint' }, 'Region: ' + row.samples.join(' · ')) : null),
        String(row.regions),
        row.kecamatan_total ? row.kecamatan_done + ' / ' + row.kecamatan_total + (row.kecamatan_skipped ? ' (' + row.kecamatan_skipped + ' Sudah Ada)' : '') : '-',
        String(row.desa), String(row.mapped),
        badge(KAB_STATUS[row.status][0], KAB_STATUS[row.status][1]),
      ])),
    progress.no_kabupaten ? h('p', { class: 'ce-hint ce-keep' }, progress.no_kabupaten + ' Region Tidak Punya Nama Kabupaten (Format Bukan Desa, Kecamatan, Kabupaten), Jadi Tidak Ikut Impor.') : null,
    h('p', { class: 'ce-hint ce-desc-hide' }, 'Daftar Kabupaten Diambil Dari Bagian Ketiga Nama Region. Ejaan Yang Hampir Sama Digabung; Kabupaten Dengan Sedikit Region Biasanya Salah Ketik Di Master Ongkir.'));
}
type ImportSummary = { regions: number; exact: number; auto_fuzzy: number; pending: number; not_found: number; kept: number; features: number; skipped: number };
type Item = { id: string | null; area_id: string; region_key: string; region_name: string; status: 'ACTIVE' | 'PENDING' | 'NOT_FOUND'; confidence: number; source_name: string | null; source_kecamatan?: string | null; note: string | null; bbox: [number, number, number, number] | null; choose_owner?: boolean };
type CarrySummary = { items: number; applied: number; reviewed: number; kept: number; unknown: number; invalid: number };
type Tab = 'pending' | 'not_found' | 'active';
type OverlapSummary = { checked: number; cut: number; removed: number; examples: string[] };
const overlapText = (data: OverlapSummary) => data.cut + data.removed === 0 ? 'Tidak Ada Batas Yang Tumpang Tindih.'
  : 'Tumpang Tindih Dirapikan: ' + data.cut + ' Batas Dipotong' + (data.removed ? ', ' + data.removed + ' Tertutup Seluruhnya' : '') + '.';
type Located = { match: 'INSIDE' | 'OVERLAP' | 'NONE'; regions: { region_name: string; confidence: number }[] };

const TAB_LABEL: Record<Tab, string> = { pending: 'Menunggu Konfirmasi', not_found: 'Belum Dipetakan', active: 'Sudah Dipetakan' };
const PAGE_SIZE = 20;
const FALLBACK_CENTER: [number, number] = [112.4167, -7.1167];

// The slice of MapLibre this screen uses (the library is loaded from /vendor at run time).
type LngLat = [number, number];
type ClickEvent = { lngLat: { lng: number; lat: number } };
type GeoSource = { setData(data: unknown): void };
type MapApi = {
  on(event: string, handler: (event: ClickEvent) => void): void; addSource(id: string, source: unknown): void; addLayer(layer: unknown): void; getSource(id: string): GeoSource | undefined;
  fitBounds(bounds: [LngLat, LngLat], options: unknown): void; getBounds(): { getWest(): number; getSouth(): number; getEast(): number; getNorth(): number }; getZoom(): number; remove(): void; resize(): void;
  addControl(control: unknown, position?: string): void; getCanvas(): HTMLCanvasElement;
};

const confidenceTone = (confidence: number): Tone => (confidence >= 85 ? 'success' : confidence >= 60 ? 'warning' : 'danger');
const EMPTY = { type: 'FeatureCollection', features: [] };

export function regionMapSections(app: AppContext): HubSection[] {
  const canWrite = app.identity.permissions.includes('masterdata.manage');
  return [{
    id: 'region-map', label: 'Peta Region', group: 'Tarif Dan Layanan', icon: 'pin',
    render: async (panel) => { const body = h('div', { class: 'ce-stack' }); mount(panel, canWrite ? null : h('p', { class: 'ce-inline-notice' }, 'Anda Dapat Melihat Peta Region. Pemetaan Hanya Oleh Owner.'), body); await renderRegionMap(body, canWrite); },
  }];
}

async function renderRegionMap(host: HTMLElement, canWrite: boolean): Promise<void> {
  mount(host, skeleton(4));
  let tab: Tab = 'pending';
  let search = '';
  let pollTimer = 0;
  let pollCount = 0;
  let draw: { item: Item; points: LngLat[] } | null = null;
  let map: MapApi | null = null;
  let lib: Library | null = null;
  let marker: { remove(): void } | null = null;
  let loadTimer = 0;

  const statHost = h('div', { class: 'ce-stat-grid' });
  const jobHost = h('div', { class: 'ce-stack' });
  const researchHost = h('div', { class: 'ce-stack' });
  let researchTimer = 0;
  const listHost = h('div', { class: 'ce-stack' });
  const mapNote = h('p', { class: 'ce-hint ce-keep', role: 'status' }, 'Ketuk Peta Untuk Melihat Titik Itu Masuk Region Yang Mana.');
  const drawBar = h('div', { class: 'ce-actions', hidden: true });
  const canvas = h('div', { class: 'ce-region-map', role: 'application', 'aria-label': 'Peta Batas Region' });
  // Layar penuh takes the note and the draw buttons along, so the Owner can draw a boundary full screen (Cak Ed, 30 Nov 2026).
  const frame = h('div', { class: 'ce-region-map-frame' }, mapNote, drawBar, canvas);
  const paging = pager(() => 'region-map:' + tab, () => { void loadList(); });

  const alive = () => host.isConnected;
  const stopPolling = () => { window.clearTimeout(pollTimer); pollTimer = 0; };

  async function loadSummary(): Promise<Summary> {
    const { data } = await get<Summary>('admin/region-map/summary');
    renderResearch(data.research);
    mount(statHost,
      stat('Total Region', String(data.regions)), stat('Sudah Dipetakan', String(data.mapped), data.regions ? Math.round((data.mapped / data.regions) * 100) + ' Persen'  : ''),
      stat('Menunggu Konfirmasi', String(data.pending)), stat('Belum Dipetakan', String(data.not_found)));
    return data;
  }

  function renderJob(job: Job): void {
    const summary = job.summary;
    const running = job.status === 'running';
    const fileInput = h('input', { type: 'file', accept: '.geojson,.json,application/geo+json,application/json', hidden: true, id: 'region-file' });
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0]; fileInput.value = '';
      if (!file) return;
      void (async () => {
        try {
          toast('Membaca Berkas Dan Mencocokkan Region. Mohon Tunggu.', 'info');
          const parsed: unknown = JSON.parse(await file.text());
          const { data } = await post<ImportSummary & { overlaps?: OverlapSummary }>('admin/region-map/import-file', parsed, { timeoutMs: 240_000 });
          toast('Selesai: ' + (data.exact + data.auto_fuzzy) + ' Region Otomatis Terpetakan, ' + data.pending + ' Menunggu Konfirmasi.' + (data.overlaps ? ' ' + overlapText(data.overlaps) : ''), 'success');
          await refreshAll();
        } catch (error) { toast(error instanceof SyntaxError ? 'Berkas Bukan GeoJSON Yang Valid.' : friendlyError(error as never), 'error'); }
      })();
    });
    // Carry the finished result from staging to production in one file instead of running the slow import twice.
    const carryInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true, id: 'region-carry-file' });
    carryInput.addEventListener('change', () => {
      const file = carryInput.files?.[0]; carryInput.value = '';
      if (!file) return;
      void (async () => {
        try {
          toast('Membaca Berkas Hasil Staging. Mohon Tunggu.', 'info');
          const parsed: unknown = JSON.parse(await file.text());
          const { data } = await post<CarrySummary & { overlaps?: OverlapSummary }>('admin/region-map/import-export', parsed, { timeoutMs: 240_000 });
          toast('Selesai: ' + data.applied + ' Batas Masuk (' + data.reviewed + ' Sudah Diputuskan), ' + data.kept + ' Dibiarkan, ' + data.unknown + ' Region Tidak Ada Di Sini.' + (data.overlaps ? ' ' + overlapText(data.overlaps) : ''), 'success');
          await refreshAll();
        } catch (error) { toast(error instanceof SyntaxError ? 'Berkas Bukan Hasil Ekspor Yang Valid.' : friendlyError(error as never), 'error'); }
      })();
    });
    mount(jobHost, card('Impor Batas Desa', h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Batas Desa Diambil Dari Data Publik Terbuka (OpenStreetMap) Lalu Dicocokkan Otomatis Ke Region Master Ongkir Lewat Nama Desa, Kecamatan, Dan Kabupaten. Anda Hanya Mengecek Yang Ragu-Ragu Dan Menggambar Yang Tidak Ketemu.'),
      canWrite ? h('div', { class: 'ce-actions' },
        button(running ? 'Impor Berjalan…' : 'Impor Dari OpenStreetMap', { variant: 'primary', icon: 'download', onClick: (_e, target) => { void withBusy(target, async () => { await post('admin/region-map/import', {}); toast('Impor Dimulai. Kecamatan Yang Sudah Ada Dilewati, Hasil Langsung Tersimpan.', 'info'); void poll(); }, (error) => toast(friendlyError(error), 'error')); } }),
        running ? null : button('Impor Ulang Dari Awal', { icon: 'refresh', onClick: (_e, target) => { void withBusy(target, async () => { if (!(await confirmDialog('Impor Ulang Dari Awal', 'Semua kecamatan diambil lagi dari OpenStreetMap. Keputusan dan gambar Anda tetap aman.', 'Mulai Ulang'))) return; await post('admin/region-map/import', { restart: true }); toast('Impor Ulang Dimulai.', 'info'); void poll(); }, (error) => toast(friendlyError(error), 'error')); } }),
        button('Unggah Berkas GeoJSON', { icon: 'upload', onClick: () => fileInput.click() }), fileInput,
        button('Ekspor Hasil', { icon: 'download', onClick: (_e, target) => { void withBusy(target, async () => { await downloadFile('admin/region-map/export', 'peta-region-' + new Date().toISOString().slice(0, 10) + '.json'); }, (error) => toast(friendlyError(error), 'error')); } }),
        button('Impor Hasil Staging', { icon: 'upload', onClick: () => carryInput.click() }), carryInput) : null,
      canWrite ? h('p', { class: 'ce-hint ce-desc-hide' }, 'Ekspor Hasil Mengunduh Semua Batas Beserta Keputusan Anda. Unggah Berkas Itu Lewat Impor Hasil Staging Di Produksi Agar Tidak Perlu Impor Ulang.') : null,
      h('p', { class: 'ce-hint ce-keep', role: 'status' }, job.status === 'idle' ? 'Belum Pernah Dijalankan.' : (job.status === 'failed' ? 'Gagal: ' : '') + job.message),
      progressView(job),
      summary ? h('div', { class: 'ce-actions' },
        badge(summary.exact + ' Nama Persis', 'success'), badge(summary.auto_fuzzy + ' Ejaan Mirip Otomatis', 'success'), badge(summary.pending + ' Menunggu Konfirmasi', 'warning'), badge(summary.not_found + ' Tidak Ketemu', 'danger'),
        summary.kept ? badge(summary.kept + ' Sudah Anda Putuskan', 'neutral') : null) : null)));
  }

  /** Regions that lost a twin village are looked up again in their own kecamatan; shown until the Owner leaves the screen. */
  function renderResearch(state: Research | undefined): void {
    window.clearTimeout(researchTimer);
    if (!state || state.items.length === 0) { mount(researchHost); return; }
    mount(researchHost, card('Pencarian Ulang Desa Kembar', h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-hint ce-keep', role: 'status' }, state.status === 'running' ? 'Region Yang Tidak Terpilih Sedang Dicari Di Data Publik Kecamatannya Sendiri.' : 'Pencarian Ulang Selesai.'),
      dataTable([{ label: 'Region', title: true }, { label: 'Hasil' }, { label: 'Catatan' }], state.items.map((item) => [item.region_name, badge(RESEARCH_STATE[item.state][0], RESEARCH_STATE[item.state][1]), item.note ?? '-'])))));
    if (state.status === 'running' && alive()) researchTimer = window.setTimeout(() => { void (async () => { try { const before = state.items.filter((item) => item.state !== 'waiting' && item.state !== 'running').length; const data = await loadSummary(); if ((data.research?.items.filter((item) => item.state !== 'waiting' && item.state !== 'running').length ?? 0) !== before) { await loadList(); void loadBoundaries(); } } catch { /* retried on the next refresh */ } })(); }, 4000);
  }

  /** Desa kembar: the Owner picks which region owns this public village; the other regions are looked up again automatically. */
  async function chooseOwner(item: Item): Promise<void> {
    let owners: Owners;
    try { owners = (await get<Owners>('admin/region-map/boundaries/' + item.id + '/owners')).data; } catch (error) { toast(friendlyError(error as never), 'error'); return; }
    flyTo(owners.bbox);
    const village = 'Desa ' + owners.desa + (owners.kecamatan ? ', Kec. ' + owners.kecamatan : '');
    const choose = async (target: HTMLButtonElement, body: unknown, label: string) => {
      await withBusy(target, async () => {
        const { data } = await post<{ owner: string | null; research: string[] }>('admin/region-map/boundaries/' + owners.id + '/owner', body);
        dialog.close();
        toast(label + (data.research.length ? ' ' + data.research.length + ' Region Lain Dicari Ulang Di Data Publik.' : ''), 'success');
        await refreshAll();
      }, (error) => toast(friendlyError(error), 'error'));
    };
    const dialog = openDialog({
      title: 'Pilih Pemilik Peta Desa ' + owners.desa,
      body: h('div', { class: 'ce-stack' },
        h('p', null, 'Peta Ini Adalah ' + village + ' Dari Data Publik. Pilih Region Yang Memiliki Peta Ini. Region Lain Yang Tidak Terpilih Otomatis Dicari Ulang Di Data Publik Kecamatannya Sendiri.'),
        // One card per region, wrapping instead of a wide table, so the popup never needs sideways scrolling (Cak Ed, 23 Nov 2026).
        h('div', { class: 'ce-owner-list' }, owners.candidates.map((candidate) => h('div', { class: 'ce-owner-row' },
          h('div', { class: 'ce-owner-name' }, h('strong', null, candidate.region_name),
            h('div', { class: 'ce-actions' }, badge(CANDIDATE_STATE[candidate.status][0], CANDIDATE_STATE[candidate.status][1]),
              candidate.uses_this ? h('span', { class: 'ce-hint' }, 'Sekarang Memakai Peta Ini') : candidate.reviewed ? h('span', { class: 'ce-hint' }, 'Batasnya Sudah Anda Putuskan, Akan Diganti Bila Dipilih') : null)),
          button('Jadikan Pemilik', { size: 'sm', variant: 'primary', icon: 'check', onClick: (_e, target) => { void choose(target, { area_id: candidate.area_id, region_key: candidate.region_key }, 'Peta ' + owners.desa + ' Milik ' + candidate.region_name + '.'); } }))))),
      footer: [
        button('Batal', { onClick: () => dialog.close() }),
        button('Bukan Milik Region Mana Pun', { variant: 'danger', onClick: (_e, target) => { void choose(target, { none: true }, 'Peta ' + owners.desa + ' Dilepas.'); } }),
      ],
    });
    dialog.root.classList.add('ce-owner-dialog'); // wide enough that the button stays beside the region name
  }

  async function poll(): Promise<void> {
    stopPolling();
    if (!alive()) return;
    try {
      const { data } = await get<Job>('admin/region-map/import');
      renderJob(data);
      if (data.status === 'running') {
        // Each finished kecamatan is stored right away, so the numbers and the list move while the import runs.
        if (++pollCount % 5 === 0) { void loadSummary(); void loadList(); }
        pollTimer = window.setTimeout(() => { void poll(); }, 3000);
      }
      else if (data.status === 'done') await refreshAll();
    } catch { /* a missed poll is retried by the next one */ pollTimer = window.setTimeout(() => { void poll(); }, 6000); }
  }

  async function refreshAll(): Promise<void> {
    const data = await loadSummary();
    renderJob(data.job);
    await loadList();
    void loadBoundaries();
  }

  // ---- Map ----------------------------------------------------------------------------------------

  const flyTo = (bbox: [number, number, number, number]) => map?.fitBounds([[bbox[0], bbox[1]], [bbox[2], bbox[3]]], { padding: 48, maxZoom: 16, duration: 600 });

  async function loadBoundaries(): Promise<void> {
    if (!map || !alive()) return;
    if (map.getZoom() < 9.5) { mapNote.textContent = 'Perbesar Peta Untuk Melihat Batas Region.'; map.getSource('boundaries')?.setData(EMPTY); return; }
    const bounds = map.getBounds();
    try {
      const { data } = await get<unknown>('admin/region-map/boundaries?min_lng=' + bounds.getWest() + '&min_lat=' + bounds.getSouth() + '&max_lng=' + bounds.getEast() + '&max_lat=' + bounds.getNorth());
      map.getSource('boundaries')?.setData(data);
    } catch { /* the map keeps what it has */ }
  }

  function updateDraft(): void {
    const points = draw?.points ?? [];
    const closed = points.length >= 3 ? [...points, points[0]!] : points;
    map?.getSource('draft')?.setData(points.length < 2 ? EMPTY : { type: 'FeatureCollection', features: [points.length >= 3 ? { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [closed] } } : { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points } }] });
    mount(drawBar,
      h('span', { class: 'ce-hint' }, draw ? 'Menggambar ' + draw.item.region_name + ': ' + points.length + ' Titik. Ketuk Peta Untuk Menambah Titik.' : ''),
      button('Hapus Titik Terakhir', { size: 'sm', onClick: () => { draw?.points.pop(); updateDraft(); } }),
      button('Batal', { size: 'sm', variant: 'ghost', onClick: () => stopDrawing() }),
      button('Simpan Batas', { size: 'sm', variant: 'primary', icon: 'check', onClick: (_e, target) => { void saveDrawing(target); } }));
    drawBar.hidden = !draw;
  }
  function stopDrawing(): void { draw = null; map?.getCanvas().style.setProperty('cursor', ''); updateDraft(); }
  async function saveDrawing(target: HTMLButtonElement): Promise<void> {
    if (!draw) return;
    if (draw.points.length < 3) { toast('Minimal 3 Titik Untuk Membentuk Batas.', 'error'); return; }
    const current = draw;
    await withBusy(target, async () => {
      const { data } = await put<{ cut?: string[]; removed?: string[] }>('admin/region-map/manual', { area_id: current.item.area_id, region_key: current.item.region_key, geometry: { type: 'Polygon', coordinates: [[...current.points, current.points[0]!]] } });
      const taken = [...(data.cut ?? []), ...(data.removed ?? [])];
      toast('Batas ' + current.item.region_name + ' Disimpan.' + (taken.length ? ' Area Yang Digambar Diambil Dari ' + taken.slice(0, 3).join(', ') + (taken.length > 3 ? ' Dan ' + (taken.length - 3) + ' Lainnya' : '') + '.' : ''), 'success');
      stopDrawing(); await refreshAll();
    }, (error) => toast(friendlyError(error), 'error'));
  }
  function startDrawing(item: Item): void {
    if (!map) { toast('Peta Belum Siap.', 'error'); return; }
    draw = { item, points: [] }; map.getCanvas().style.setProperty('cursor', 'crosshair'); updateDraft();
    canvas.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  async function onMapClick(event: ClickEvent): Promise<void> {
    if (draw) { draw.points.push([event.lngLat.lng, event.lngLat.lat]); updateDraft(); return; }
    if (!lib || !map) return;
    marker?.remove(); marker = new lib.Marker({ color: '#6834a6' }).setLngLat([event.lngLat.lng, event.lngLat.lat]).addTo(map as never);
    try {
      const { data } = await get<Located>('admin/region-map/locate?lat=' + event.lngLat.lat + '&lng=' + event.lngLat.lng);
      mapNote.textContent = data.match === 'INSIDE' ? 'Titik Ini Masuk Region: ' + data.regions[0]!.region_name
        : data.match === 'OVERLAP' ? 'Titik Ini Masuk Lebih Dari Satu Batas: ' + data.regions.map((region) => region.region_name).join(' / ') + '. Tekan Rapikan Tumpang Tindih.'
        : 'Titik Ini Belum Masuk Batas Region Mana Pun.';
    } catch (error) { mapNote.textContent = friendlyError(error as never); }
  }

  async function startMap(config: MapConfig | null): Promise<void> {
    if (!config) { mount(canvas, emptyState('pin', 'Server Peta Belum Diatur', 'Admin Perlu Mengatur Server Peta Dulu. Daftar Region Di Bawah Tetap Bisa Dipakai.')); return; }
    try {
      lib = await loadLibrary();
      const instance = new lib.Map({ container: canvas, style: config.style_url, center: FALLBACK_CENTER, zoom: 11, attributionControl: { compact: true }, cooperativeGestures: true }) as unknown as MapApi;
      map = instance;
      instance.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right');
      instance.addControl(new lib.FullscreenControl({ container: frame }), 'top-right');
      instance.on('load', () => {
        instance.addSource('boundaries', { type: 'geojson', data: EMPTY });
        instance.addLayer({ id: 'boundaries-fill', type: 'fill', source: 'boundaries', paint: { 'fill-color': ['case', ['==', ['get', 'status'], 'PENDING'], '#f59b46', '#6834a6'], 'fill-opacity': 0.18 } });
        instance.addLayer({ id: 'boundaries-line', type: 'line', source: 'boundaries', paint: { 'line-color': ['case', ['==', ['get', 'status'], 'PENDING'], '#f59b46', '#6834a6'], 'line-width': 1.6 } });
        instance.addLayer({ id: 'boundaries-label', type: 'symbol', source: 'boundaries', minzoom: 12, layout: { 'text-field': ['get', 'name'], 'text-size': 11 }, paint: { 'text-color': '#262237', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 } });
        instance.addSource('draft', { type: 'geojson', data: EMPTY });
        instance.addLayer({ id: 'draft-fill', type: 'fill', source: 'draft', filter: ['==', '$type', 'Polygon'], paint: { 'fill-color': '#ad3344', 'fill-opacity': 0.2 } });
        instance.addLayer({ id: 'draft-line', type: 'line', source: 'draft', paint: { 'line-color': '#ad3344', 'line-width': 2.5, 'line-dasharray': [2, 1] } });
        void loadBoundaries();
      });
      instance.on('moveend', () => { window.clearTimeout(loadTimer); loadTimer = window.setTimeout(() => { void loadBoundaries(); }, 350); });
      instance.on('click', (event) => { void onMapClick(event); });
    } catch { mount(canvas, emptyState('pin', 'Peta Tidak Bisa Dimuat', 'Periksa Koneksi Atau Mode Hemat Daya Perangkat. Daftar Region Di Bawah Tetap Bisa Dipakai.')); }
  }

  // ---- List ---------------------------------------------------------------------------------------

  const rowActions = (item: Item): HTMLElement => {
    const view = item.bbox ? button('Lihat', { size: 'sm', icon: 'eye', onClick: () => { if (item.bbox) flyTo(item.bbox); canvas.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }) : null;
    if (!canWrite) return h('div', { class: 'ce-actions' }, view);
    const owner = item.choose_owner && item.id ? button('Pilih Pemilik', { size: 'sm', icon: 'pin', onClick: () => { void chooseOwner(item); } }) : null;
    if (item.status === 'PENDING') return h('div', { class: 'ce-actions' }, view, owner,
      button('Terima', { size: 'sm', variant: 'primary', icon: 'check', onClick: (_e, target) => { void withBusy(target, async () => { await post('admin/region-map/boundaries/' + item.id + '/accept'); toast(item.region_name + ' Diterima.', 'success'); await refreshAll(); }, (error) => toast(friendlyError(error), 'error')); } }),
      button('Tolak', { size: 'sm', variant: 'danger', onClick: (_e, target) => { void withBusy(target, async () => { await post('admin/region-map/boundaries/' + item.id + '/reject'); toast('Kecocokan Ditolak. Gambar Batasnya Di Tab Belum Dipetakan.', 'success'); await refreshAll(); }, (error) => toast(friendlyError(error), 'error')); } }));
    if (item.status === 'NOT_FOUND') return h('div', { class: 'ce-actions' }, button('Gambar Batas', { size: 'sm', icon: 'pin', onClick: () => startDrawing(item) }));
    return h('div', { class: 'ce-actions' }, view, owner,
      button('Gambar Ulang', { size: 'sm', onClick: () => startDrawing(item) }),
      button('Hapus', { size: 'sm', variant: 'danger', onClick: () => { void (async () => { if (!item.id || !(await confirmDialog('Hapus Batas Region', 'Batas ' + item.region_name + ' Dihapus Dan Region Kembali Belum Dipetakan.', 'Hapus', true))) return; try { await del('admin/region-map/boundaries/' + item.id); toast('Batas Dihapus.', 'success'); await refreshAll(); } catch (error) { toast(friendlyError(error as never), 'error'); } })(); } }));
  };

  async function loadList(): Promise<void> {
    if (!alive()) return;
    try {
      const { data } = await get<{ items: Item[]; total: number }>('admin/region-map/regions?status=' + tab + '&q=' + encodeURIComponent(search) + '&limit=' + PAGE_SIZE + '&offset=' + (paging.page() - 1) * PAGE_SIZE);
      paging.set({ has_more: false, total: data.total, limit: PAGE_SIZE });
      const columns = tab === 'not_found' ? [{ label: 'Region', title: true }, { label: 'Aksi', action: true }]
        : [{ label: 'Region', title: true }, { label: 'Data Publik' }, { label: 'Keyakinan' }, { label: 'Catatan' }, { label: 'Aksi', action: true }];
      const rows = data.items.map((item) => tab === 'not_found' ? [item.region_name, rowActions(item)]
        : [item.region_name, item.source_name ? item.source_name + (item.source_kecamatan ? ' (Kec. ' + item.source_kecamatan + ')' : '') : 'Digambar Owner', badge(item.confidence + '%', confidenceTone(item.confidence)), item.note ?? '-', rowActions(item)]);
      mount(listHost, rows.length ? h('div', { class: 'ce-stack' }, dataTable(columns, rows), paging.root)
        : emptyState('check', tab === 'pending' ? 'Tidak Ada Yang Perlu Dikonfirmasi' : tab === 'not_found' ? 'Semua Region Sudah Dipetakan' : 'Belum Ada Region Yang Dipetakan', search ? 'Tidak Ada Region Yang Cocok Dengan Pencarian.' : 'Jalankan Impor Untuk Mengisi Peta Region.'));
    } catch (error) { mount(listHost, errorState(friendlyError(error as never), () => { void loadList(); })); }
  }

  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Daftar Region' });
  const drawTabs = () => mount(tabs, ...(['pending', 'not_found', 'active'] as const).map((key) => h('button', {
    type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === key),
    onClick: () => { tab = key; paging.reset(); drawTabs(); void loadList(); },
  }, TAB_LABEL[key])));
  drawTabs();
  const searchBox = field({ name: 'region_search', label: 'Cari Region', placeholder: 'Ketik Nama Desa', maxlength: 80 });
  let searchTimer = 0;
  searchBox.input.addEventListener('input', () => { window.clearTimeout(searchTimer); searchTimer = window.setTimeout(() => { search = searchBox.value().trim(); paging.reset(); void loadList(); }, 300); });
  const acceptAll = canWrite ? button('Terima Semua Yang Yakin (85% Ke Atas)', { icon: 'check', onClick: (_e, target) => {
    void (async () => {
      if (!(await confirmDialog('Terima Semua Yang Yakin', 'Semua kecocokan dengan keyakinan 85% ke atas diterima sekaligus. Yang di bawah itu tetap menunggu Anda.', 'Terima Semua'))) return;
      await withBusy(target, async () => { const { data } = await post<{ accepted: number; overlaps?: OverlapSummary }>('admin/region-map/boundaries/accept-all', { min_confidence: 85 }, { timeoutMs: 240_000 }); toast(data.accepted + ' Region Diterima.' + (data.overlaps && data.overlaps.cut + data.overlaps.removed > 0 ? ' ' + overlapText(data.overlaps) : ''), 'success'); await refreshAll(); }, (error) => toast(friendlyError(error), 'error'));
    })();
  } }) : null;

  // Rapikan Tumpang Tindih: a point in two boundaries goes to the drawn one, then the reviewed one, then the smaller one.
  const tidy = canWrite ? button('Rapikan Tumpang Tindih', { icon: 'check', onClick: (_e, target) => {
    void (async () => {
      if (!(await confirmDialog('Rapikan Tumpang Tindih', 'Bagian yang tertutup dua batas diberikan ke satu region saja: yang Anda gambar, lalu yang sudah Anda terima, lalu yang lebih kecil. Di luar bagian itu batas tetap seperti sekarang.', 'Rapikan'))) return;
      await withBusy(target, async () => { const { data } = await post<OverlapSummary>('admin/region-map/resolve-overlaps', {}, { timeoutMs: 240_000 }); toast(overlapText(data), 'success'); await refreshAll(); }, (error) => toast(friendlyError(error), 'error'));
    })();
  } }) : null;

  let config: MapConfig | null = null;
  try { config = (await get<MapConfig | null>('public/map-config')).data; } catch { config = null; }

  mount(host,
    statHost, jobHost, researchHost,
    card('Peta Batas Region', h('div', { class: 'ce-stack' }, canWrite ? h('div', { class: 'ce-actions' }, tidy) : null, frame), { className: 'ce-region-map-card' }),
    card('Daftar Region', h('div', { class: 'ce-stack' }, h('div', { class: 'ce-actions' }, tabs, canWrite ? acceptAll : null), searchBox.root, listHost)));
  void startMap(config);
  try { await refreshAll(); } catch (error) { mount(host, errorState(friendlyError(error as never), () => { void renderRegionMap(host, canWrite); })); return; }
  const status = (await get<Summary>('admin/region-map/summary')).data.job.status;
  if (status === 'running') void poll();
}
