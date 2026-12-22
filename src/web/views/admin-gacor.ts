import type { AppContext } from '../session.js';
import { del, get, post } from '../ui/api.js';
import { badge, button, confirmDialog, countLabel, dataTable, emptyState, errorState, field, openDialog, pageHead, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { gacorBadge } from '../ui/gacor-badge.js';

type Stat = { completed_30d: number; fee_30d: number; cancelled_30d: number; rating_average: number | null; rating_count: number };
type Person = Stat & { driver_id: string; driver_code: string; name: string; full_name: string; status: string; bid_status: string };
type Board = {
  window_days: number; suggest_top: number; big_fee: number; min_rating: number;
  gacor: (Person & { since: string })[];
  suggestions: (Person & { reasons: string[] })[];
  performance: (Person & { since: string; verdict: 'BAIK' | 'EVALUASI'; flags: { code: string; label: string }[] })[];
  regular: { driver_id: string; driver_code: string; name: string; completed_30d: number }[];
};
type Tab = 'daftar' | 'rekomendasi' | 'performa';

const TABS: { key: Tab; label: string }[] = [{ key: 'daftar', label: 'Daftar' }, { key: 'rekomendasi', label: 'Rekomendasi' }, { key: 'performa', label: 'Performa' }];
const ratingText = (row: Stat): string => (row.rating_average === null ? 'Belum Ada' : row.rating_average.toFixed(1).replace('.', ',') + ' (' + row.rating_count + ')');
const nameCell = (row: Person): HTMLElement => h('div', null, h('strong', null, row.name), h('small', { class: 'ce-hint ce-block' }, row.driver_code + (row.name !== row.full_name ? ' · ' + row.full_name : '')));

/** Driver > Gacor: the chosen drivers, last month's recommendations, and how the Gacor drivers are doing. Offers go to Gacor drivers first. */
export function renderAdminGacor(host: HTMLElement, app: AppContext): void {
  const canManage = app.identity.permissions.includes('drivers.manage');
  let tab: Tab = 'daftar';
  let data: Board | null = null;
  const pills = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Bagian Gacor' });
  const content = h('div', { class: 'ce-stack' });
  const note = h('p', { class: 'ce-muted ce-desc-hide' });

  async function change(run: () => Promise<unknown>, success: string): Promise<boolean> {
    try { await run(); toast(success, 'success'); await load(); return true; } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Menyimpan.', 'error'); return false; }
  }

  async function addDriver(driverId: string, label: string): Promise<void> {
    await change(() => post('admin/gacor', { driver_id: driverId }), label + ' Sekarang Driver Gacor.');
  }

  function openAdd(): void {
    if (!data) return;
    const rows = data.regular;
    const search = field({ name: 'q', label: 'Cari Nama Atau Kode Driver', type: 'search', placeholder: 'Ketik Kata Kunci…' });
    const list = h('div', { class: 'ce-stack' });
    const dialog = openDialog({ title: 'Tambah Driver Gacor', body: h('div', { class: 'ce-stack' }, search.root, list), footer: [button('Tutup', { onClick: () => dialog.close() })] });
    const draw = () => {
      const needle = search.value().trim().toLowerCase();
      const found = rows.filter((row) => !needle || row.name.toLowerCase().includes(needle) || row.driver_code.toLowerCase().includes(needle)).slice(0, 40);
      mount(list, found.length ? found.map((row) => h('div', { class: 'ce-row ce-row-between' },
        h('div', null, h('strong', null, row.name), h('small', { class: 'ce-hint ce-block' }, row.driver_code + ' · ' + row.completed_30d + ' Order ' + (data?.window_days ?? 30) + ' Hari')),
        button('Jadikan Gacor', { size: 'sm', variant: 'primary', onClick: (_event, target) => { void withBusy(target, async () => { if (await change(() => post('admin/gacor', { driver_id: row.driver_id }), row.name + ' Sekarang Driver Gacor.')) dialog.close(); }); } })))
        : emptyState('users', 'Tidak Ada Driver', 'Coba Kata Kunci Lain.'));
    };
    search.input.addEventListener('input', draw);
    draw();
  }

  async function removeDriver(row: Person): Promise<void> {
    if (!(await confirmDialog('Hapus Dari Gacor?', row.name + ' Kembali Menjadi Driver Reguler. Badge Hilang Dan Tidak Lagi Mendapat Penawaran Prioritas.', 'Hapus Dari Gacor', true))) return;
    await change(() => del('admin/gacor/' + row.driver_id), row.name + ' Kembali Menjadi Driver Reguler.');
  }

  function drawDaftar(board: Board): HTMLElement {
    if (!board.gacor.length) return emptyState('star', 'Belum Ada Driver Gacor', canManage ? 'Tambahkan Driver Pilihan Dengan Tombol Tambah, Atau Lihat Tab Rekomendasi.' : 'Admin Operasional Dapat Menambahkan Driver Gacor.');
    return dataTable([{ label: 'Driver', title: true }, { label: 'Order ' + board.window_days + ' Hari', num: true }, { label: 'Omset Ongkir', num: true }, { label: 'Rating' }, { label: 'Sejak' }, ...(canManage ? [{ label: 'Aksi', action: true }] : [])],
      board.gacor.map((row) => [nameCell(row), String(row.completed_30d), rupiah(row.fee_30d), ratingText(row), dateTime(row.since),
        ...(canManage ? [button('Hapus', { size: 'sm', icon: 'minus', onClick: () => { void removeDriver(row); } })] : [])]));
  }

  function drawRekomendasi(board: Board): HTMLElement {
    const wrap = h('div', { class: 'ce-stack' }, h('p', { class: 'ce-muted ce-desc-hide' }, 'Driver reguler yang masuk ' + board.suggest_top + ' besar jumlah order atau omset ongkir dalam ' + board.window_days + ' hari terakhir. Admin boleh mengabaikan atau menerima.'));
    if (!board.suggestions.length) { wrap.append(emptyState('check', 'Belum Ada Rekomendasi', 'Belum Ada Driver Reguler Dengan Order Selesai Bulan Ini, Atau Semua Rekomendasi Sudah Diabaikan.')); return wrap; }
    wrap.append(dataTable([{ label: 'Driver', title: true }, { label: 'Alasan' }, { label: 'Order ' + board.window_days + ' Hari', num: true }, { label: 'Omset Ongkir', num: true }, { label: 'Rating' }, ...(canManage ? [{ label: 'Aksi', action: true }] : [])],
      board.suggestions.map((row) => [nameCell(row), h('div', { class: 'ce-badges' }, row.reasons.map((reason) => badge(reason, 'info'))), String(row.completed_30d), rupiah(row.fee_30d), ratingText(row),
        ...(canManage ? [h('div', { class: 'ce-row' },
          button('Abaikan', { size: 'sm', onClick: () => { void change(() => post('admin/gacor/' + row.driver_id + '/dismiss', {}), 'Rekomendasi ' + row.name + ' Diabaikan Selama 30 Hari.'); } }),
          button('Terima', { size: 'sm', variant: 'primary', icon: 'check', onClick: () => { void addDriver(row.driver_id, row.name); } }))] : [])])));
    return wrap;
  }

  function drawPerforma(board: Board): HTMLElement {
    if (!board.performance.length) return emptyState('star', 'Belum Ada Driver Gacor', 'Performa Muncul Setelah Ada Driver Gacor.');
    const tone = (verdict: 'BAIK' | 'EVALUASI'): Tone => (verdict === 'BAIK' ? 'success' : 'warning');
    return h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Gacor yang kurang baik bisa diturunkan menjadi reguler, dan driver reguler yang unggul bisa naik lewat tab Rekomendasi. Penurunan selalu keputusan admin.'),
      dataTable([{ label: 'Driver', title: true }, { label: 'Penilaian' }, { label: 'Catatan' }, { label: 'Order ' + board.window_days + ' Hari', num: true }, { label: 'Rating' }, { label: 'Batal', num: true }, ...(canManage ? [{ label: 'Aksi', action: true }] : [])],
        board.performance.map((row) => [nameCell(row), badge(row.verdict === 'BAIK' ? 'Baik' : 'Perlu Evaluasi', tone(row.verdict)),
          row.flags.length ? h('div', { class: 'ce-badges' }, row.flags.map((flag) => badge(flag.label, 'warning'))) : h('span', { class: 'ce-muted' }, 'Tidak Ada'),
          String(row.completed_30d), ratingText(row), String(row.cancelled_30d),
          ...(canManage ? [button('Turunkan', { size: 'sm', icon: 'minus', onClick: () => { void removeDriver(row); } })] : [])])));
  }

  function draw(): void {
    if (!data) return;
    const board = data;
    const counts: Record<Tab, number> = { daftar: board.gacor.length, rekomendasi: board.suggestions.length, performa: board.performance.filter((row) => row.verdict === 'EVALUASI').length };
    mount(pills, TABS.map((item) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === item.key), onClick: () => { tab = item.key; draw(); } }, countLabel(item.label, counts[item.key]))));
    mount(content, tab === 'daftar' ? drawDaftar(board) : tab === 'rekomendasi' ? drawRekomendasi(board) : drawPerforma(board));
    note.textContent = 'Driver Gacor ditawari order lebih dulu (ongkir di atas ' + rupiah(board.big_fee) + ' dan order ringan: Ojek dan Ed Send), boleh menolak tanpa sanksi antrean, dan tidak harus STAY. Angka dihitung dari ' + board.window_days + ' hari terakhir.';
  }

  async function load(): Promise<void> {
    if (!data) mount(content, skeleton(4));
    try { data = (await get<Board>('admin/gacor')).data; draw(); } catch (error) { mount(content, errorState(error instanceof Error ? error.message : 'Data Gacor Tidak Dapat Dimuat.', () => { void load(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    pageHead('Driver Gacor', 'Driver Pilihan Dengan Performa Bagus Dan Konsisten.', canManage ? button('Tambah Driver', { icon: 'plus', variant: 'primary', onClick: openAdd }) : undefined),
    h('div', { class: 'ce-gacor-intro' }, gacorBadge(64), note), h('div', { class: 'ce-toolbar' }, pills), content));
  void load();
}
