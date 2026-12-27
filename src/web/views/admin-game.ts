import type { AppContext } from '../session.js';
import { get, post, put } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, field, formDialog, keyValues, pageHead, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';

type Config = { prizes: [number, number, number]; points_per_order: number; bonus_every: number; bonus_points: number; starter_points: number; upgrade_costs: [number, number, number]; skin_cost: number; claim_days: number };
type Summary = {
  month: string; month_label: string; config: Config;
  totals: { players_all_time: number; players_month: number; runs_month: number; flagged_month: number; disqualified_month: number; best_score: number; total_distance: number };
  ranking: { rank: number; customer_id: string; name: string; score: number; run_id: string; prize: number | null }[];
  prizes: Prize[];
};
type Prize = { id: string; rank: number; name: string; whatsapp: string; score: number; amount: number; status: string; cancel_reason: string | null; voucher_status: string | null; expires_at: string | null };
type Run = { id: string; name: string; whatsapp: string; score: number; distance: number; coins: number; level: number; duration_ms: number; status: string; flagged: boolean; flags: { code: string; label: string }[]; finished_at: string | null; disqualify_reason: string | null };
type Tab = 'ringkasan' | 'skor' | 'hadiah' | 'pengaturan';
const TABS: { key: Tab; label: string }[] = [{ key: 'ringkasan', label: 'Ringkasan' }, { key: 'skor', label: 'Skor Pemain' }, { key: 'hadiah', label: 'Hadiah' }, { key: 'pengaturan', label: 'Pengaturan' }];
const VOUCHER: Record<string, string> = { AVAILABLE: 'Belum Diklaim', CLAIMED: 'Sudah Diklaim', REDEEMED: 'Sudah Dipakai', USED: 'Sudah Dipakai', EXPIRED: 'Hangus', CANCELLED: 'Dibatalkan' };

function months(): { value: string; label: string }[] {
  const names = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const wib = new Date(Date.now() + 7 * 3_600_000);
  let year = wib.getUTCFullYear(); let month = wib.getUTCMonth();
  const out: { value: string; label: string }[] = [];
  for (let index = 0; index < 12; index += 1) { out.push({ value: year + '-' + String(month + 1).padStart(2, '0'), label: names[month] + ' ' + year + (index === 0 ? ' (Berjalan)' : '') }); month -= 1; if (month < 0) { month = 11; year -= 1; } }
  return out;
}
const num = (value: number): string => value.toLocaleString('id-ID');

/** Owner > Game Balap: monthly ranking, every score (suspicious ones flagged, disqualify/restore), the vouchers won and the game settings. */
export function renderAdminGame(host: HTMLElement, app: AppContext): void {
  /** Admin OPS sees the settings; the prizes and points are set by the Owner or HRD (Cak Ed, 27 Des 2026). */
  const canConfigure = app.identity.permissions.includes('game.config.manage');
  let tab: Tab = 'ringkasan';
  let month = months()[0]!.value;
  let flaggedOnly = false;
  let search = '';
  const pills = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Bagian Game Balap' });
  const content = h('div', { class: 'ce-stack' });

  const picker = () => {
    const monthField = field({ name: 'month', label: 'Bulan', options: months(), value: month });
    monthField.input.addEventListener('change', () => { month = monthField.value(); void draw(); });
    return monthField.root;
  };
  async function change(run: () => Promise<unknown>, success: string): Promise<void> {
    try { await run(); toast(success, 'success'); await draw(); } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Menyimpan.', 'error'); }
  }

  async function drawRingkasan(): Promise<void> {
    const { data } = await get<Summary>('admin/game/summary?month=' + month);
    const t = data.totals;
    mount(content, h('div', { class: 'ce-stack' }, picker(),
      keyValues([['Pemain Bulan Ini', num(t.players_month) + ' orang'], ['Total Permainan', num(t.runs_month) + ' kali'], ['Skor Tertinggi', num(t.best_score)], ['Total Jarak Ditempuh', num(t.total_distance) + ' m'],
        ['Skor Dicurigai', num(t.flagged_month)], ['Skor Didiskualifikasi', num(t.disqualified_month)], ['Pelanggan Pernah Main', num(t.players_all_time) + ' orang']]),
      card('Peringkat ' + data.month_label + ' (Skor Terbaik Tiap Pelanggan)', data.ranking.length
        ? dataTable([{ label: '#', num: true }, { label: 'Pemain', title: true }, { label: 'Skor', num: true }, { label: 'Hadiah', num: true }],
          data.ranking.map((row) => [String(row.rank), row.name, num(row.score), row.prize ? rupiah(row.prize) : '—']))
        : emptyState('chart', 'Belum Ada Skor', 'Skor muncul setelah pelanggan bermain saat menunggu driver.')),
      h('p', { class: 'ce-hint ce-desc-hide' }, 'Ranking dihitung dari skor terbaik tiap pelanggan dalam satu bulan. Tiga teratas mendapat voucher potongan ongkir otomatis tiap tanggal 1 pukul 00.05 WIB.')));
  }

  function reasonDialog(run: Run, disqualify: boolean): void {
    const reason = field({ name: 'reason', label: 'Alasan', multiline: true, maxlength: 300, required: true, placeholder: disqualify ? 'Contoh: Skor tidak masuk akal, terindikasi curang.' : 'Contoh: Sudah dicek, permainan wajar.' });
    formDialog({
      title: (disqualify ? 'Diskualifikasi Skor ' : 'Pulihkan Skor ') + run.name, intro: disqualify ? 'Skor ' + num(run.score) + ' tidak dihitung lagi di ranking. Bisa dipulihkan kembali.' : 'Skor ' + num(run.score) + ' dihitung lagi di ranking.',
      fields: [reason], submitLabel: disqualify ? 'Diskualifikasi' : 'Pulihkan', successMessage: disqualify ? 'Skor Didiskualifikasi.' : 'Skor Dipulihkan.',
      onSubmit: async () => { await post('admin/game/runs/' + run.id + (disqualify ? '/disqualify' : '/restore'), { reason: reason.value().trim() }); await draw(); },
    });
  }

  async function drawSkor(): Promise<void> {
    const { data } = await get<{ items: Run[]; has_more: boolean }>('admin/game/runs?month=' + month + '&limit=50' + (flaggedOnly ? '&flagged=true' : '') + (search ? '&q=' + encodeURIComponent(search) : ''));
    const flagged = field({ name: 'flagged', label: 'Tampilkan', options: [{ value: 'all', label: 'Semua Skor' }, { value: 'flagged', label: 'Hanya Yang Dicurigai' }], value: flaggedOnly ? 'flagged' : 'all' });
    flagged.input.addEventListener('change', () => { flaggedOnly = flagged.value() === 'flagged'; void draw(); });
    const q = field({ name: 'q', label: 'Cari Nama Pelanggan', value: search, maxlength: 80 });
    q.input.addEventListener('change', () => { search = q.value().trim(); void draw(); });
    mount(content, h('div', { class: 'ce-stack' }, h('div', { class: 'ce-row' }, picker(), flagged.root, q.root),
      data.items.length ? dataTable([{ label: 'Pemain', title: true }, { label: 'Skor', num: true }, { label: 'Jarak / Koin / Level' }, { label: 'Waktu' }, { label: 'Status' }, { label: 'Aksi', action: true }],
        data.items.map((run) => [h('div', null, h('strong', null, run.name), h('small', { class: 'ce-hint ce-block' }, run.whatsapp)), num(run.score), num(run.distance) + ' m / ' + num(run.coins) + ' / Lv ' + run.level, run.finished_at ? dateTime(run.finished_at) : '—',
          h('div', null, run.status === 'DISQUALIFIED' ? badge('Didiskualifikasi', 'danger') : run.flagged ? badge('Dicurigai', 'warning') : badge('Wajar', 'success'), run.flags.map((flag) => h('small', { class: 'ce-hint ce-block' }, flag.label)), run.disqualify_reason ? h('small', { class: 'ce-hint ce-block' }, run.disqualify_reason) : null),
          run.status === 'DISQUALIFIED' ? button('Pulihkan', { size: 'sm', onClick: () => reasonDialog(run, false) }) : button('Diskualifikasi', { size: 'sm', onClick: () => reasonDialog(run, true) })]))
        : emptyState('chart', 'Belum Ada Skor', flaggedOnly ? 'Tidak ada skor yang dicurigai.' : 'Belum ada permainan selesai pada bulan ini.'),
      data.has_more ? h('p', { class: 'ce-hint ce-desc-hide' }, 'Menampilkan 50 skor terbaru. Gunakan pencarian nama untuk mempersempit.') : null,
      h('p', { class: 'ce-hint ce-desc-hide' }, 'Skor selalu dihitung ulang server dari jarak dan koin. Yang janggal hanya ditandai, keputusan diskualifikasi ada di Owner dan Admin OPS.')));
  }

  function cancelDialog(prize: Prize): void {
    const reason = field({ name: 'reason', label: 'Alasan Pembatalan', multiline: true, maxlength: 300, required: true });
    formDialog({ title: 'Batalkan Hadiah ' + prize.name, intro: 'Voucher ' + rupiah(prize.amount) + ' dibatalkan dan tidak bisa dipakai pelanggan.', fields: [reason], submitLabel: 'Batalkan Hadiah', successMessage: 'Hadiah Dibatalkan.', onSubmit: async () => { await post('admin/game/prizes/' + prize.id + '/cancel', { reason: reason.value().trim() }); await draw(); } });
  }

  async function drawHadiah(): Promise<void> {
    const { data } = await get<Prize[]>('admin/game/prizes?month=' + month);
    mount(content, h('div', { class: 'ce-stack' }, picker(),
      data.length ? dataTable([{ label: 'Juara', title: true }, { label: 'Pemenang' }, { label: 'Skor', num: true }, { label: 'Voucher', num: true }, { label: 'Status' }, { label: 'Aksi', action: true }],
        data.map((prize) => [String(prize.rank), h('div', null, h('strong', null, prize.name), h('small', { class: 'ce-hint ce-block' }, prize.whatsapp)), num(prize.score), rupiah(prize.amount),
          h('div', null, prize.status === 'CANCELLED' ? badge('Dibatalkan', 'danger') : badge(VOUCHER[prize.voucher_status ?? ''] ?? 'Aktif', prize.voucher_status === 'EXPIRED' ? 'warning' : 'success'), prize.expires_at ? h('small', { class: 'ce-hint ce-block' }, 'Batas klaim ' + dateTime(prize.expires_at)) : null, prize.cancel_reason ? h('small', { class: 'ce-hint ce-block' }, prize.cancel_reason) : null),
          prize.status === 'AWARDED' && prize.voucher_status !== 'REDEEMED' && prize.voucher_status !== 'USED' ? button('Batalkan', { size: 'sm', onClick: () => cancelDialog(prize) }) : '']))
        : emptyState('star', 'Belum Ada Pemenang', 'Pemenang ditetapkan otomatis tiap tanggal 1 pukul 00.05 WIB. Hadiah ditanggung perusahaan.'),
      h('p', { class: 'ce-hint ce-desc-hide' }, 'Voucher memotong ongkir pesanan berikutnya. Pelanggan mengklaimnya di Profil, masa klaim mengikuti Pengaturan.')));
  }

  async function drawPengaturan(): Promise<void> {
    const { data: config } = await get<Config>('admin/game/config');
    const nf = (name: string, label: string, value: number, hint?: string) => field({ name, label, type: 'number', inputmode: 'numeric', min: 0, value: String(value), ...(hint ? { hint } : {}) });
    const p1 = nf('p1', 'Hadiah Juara 1 (Rp)', config.prizes[0]); const p2 = nf('p2', 'Hadiah Juara 2 (Rp)', config.prizes[1]); const p3 = nf('p3', 'Hadiah Juara 3 (Rp)', config.prizes[2]);
    const claim = nf('claim', 'Batas Klaim Voucher (Hari)', config.claim_days);
    const perOrder = nf('per_order', 'Poin Tiap Order Selesai', config.points_per_order); const everyN = nf('every', 'Bonus Tiap Berapa Order Per Bulan', config.bonus_every); const bonus = nf('bonus', 'Poin Bonus', config.bonus_points); const starter = nf('starter', 'Poin Awal Pelanggan Baru', config.starter_points);
    const u1 = nf('u1', 'Biaya Upgrade Level 1 (Poin)', config.upgrade_costs[0]); const u2 = nf('u2', 'Biaya Upgrade Level 2 (Poin)', config.upgrade_costs[1]); const u3 = nf('u3', 'Biaya Upgrade Level 3 (Poin)', config.upgrade_costs[2]); const skin = nf('skin', 'Biaya Warna Motor (Poin)', config.skin_cost);
    if (!canConfigure) for (const item of [p1, p2, p3, claim, perOrder, everyN, bonus, starter, u1, u2, u3, skin]) item.input.setAttribute('disabled', '');
    const v = (item: { value: () => string }) => Math.max(0, Math.round(Number(item.value()) || 0));
    const save = button('Simpan Pengaturan', { variant: 'primary', icon: 'check', onClick: (_event, target) => { void withBusy(target, async () => {
      await change(() => put('admin/game/config', { prizes: [v(p1), v(p2), v(p3)], claim_days: Math.max(1, v(claim)), points_per_order: v(perOrder), bonus_every: Math.max(1, v(everyN)), bonus_points: v(bonus), starter_points: v(starter), upgrade_costs: [v(u1), v(u2), v(u3)], skin_cost: v(skin) }), 'Pengaturan Game Disimpan.');
    }); } });
    mount(content, h('div', { class: 'ce-stack' },
      card('Hadiah Bulanan', h('div', { class: 'ce-form' }, p1.root, p2.root, p3.root, claim.root, h('p', { class: 'ce-hint ce-desc-hide' }, 'Berlaku untuk bulan yang ditutup berikutnya. Hadiah ditanggung perusahaan dan berupa voucher potongan ongkir.'))),
      card('Poin Garasi', h('div', { class: 'ce-form' }, perOrder.root, everyN.root, bonus.root, starter.root, u1.root, u2.root, u3.root, skin.root, h('p', { class: 'ce-hint ce-desc-hide' }, 'Poin pelanggan dihitung dari order selesai ditambah poin awal, dikurangi belanja di Garasi. Perubahan biaya tidak mengubah upgrade yang sudah dibeli.'))),
      canConfigure ? save : h('p', { class: 'ce-inline-notice' }, 'Anda Dapat Melihat Pengaturan. Perubahan Hanya Oleh Owner Atau HRD.')));
  }

  async function draw(): Promise<void> {
    const drawPills = () => mount(pills, TABS.map((item) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === item.key), onClick: () => { tab = item.key; void draw(); } }, item.label)));
    drawPills();
    mount(content, skeleton(4));
    try { await (tab === 'ringkasan' ? drawRingkasan() : tab === 'skor' ? drawSkor() : tab === 'hadiah' ? drawHadiah() : drawPengaturan()); } catch (error) { mount(content, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void draw(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' }, pageHead('Game Balap', 'Game saat pelanggan menunggu driver: ranking, skor, hadiah, dan pengaturan.'), h('div', { class: 'ce-toolbar' }, pills), content));
  void draw();
}
