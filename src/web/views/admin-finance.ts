import type { AppContext } from '../session.js';
import { createListLoader, type LoadMode } from '../ui/list-loader.js';
import { liveRefresh } from '../ui/realtime.js';
import { get, post, put, type PageInfo } from '../ui/api.js';
import { badge, button, card, confirmDialog, countLabel, dataTable, emptyState, errorState, field, formDialog, friendlyError, keyValues, openDialog, hubHead, sectionHead, skeleton, tabCount, toast, withBusy, type Field, type Tone } from '../ui/components.js';
import { h, mount, type Child } from '../ui/dom.js';
import { routeQuery } from '../ui/router.js';
import { authImage } from '../ui/files.js';
import type { IconName } from '../ui/icons.js';
import { dateOnly, dateTime, periodDays, rupiah } from '../ui/format.js';
import { rangePicker } from '../ui/range-picker.js';
import { CLAIM_STATUS, type Claim } from './driver-claims.js';
import { DEPOSIT_STATUS, ENTRY_LABEL, entryRow, signed } from './driver-wallet.js';
import { photoField } from './register.js';
import { pageSize } from '../ui/paging.js';
import { renderAdminAccounts } from './admin-accounts.js';
import { renderAdminExpenses } from './admin-expenses.js';
import { renderAdminIncomes } from './admin-incomes.js';
import { renderHub, type HubSection } from './admin-hub.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';
import { financeMiniStats, financeSummary } from './admin-finance-summary.js';
import { pageParam, pager, type Pager } from '../ui/pager.js';
import { periodFilter, presetRange, type DateRange } from '../ui/period-filter.js';
import { miniTiles } from '../ui/layout-rows.js';

type DepositRow = {
  id: string; deposit_number: string; amount: number; requested_amount: number | null; unique_code: number | null; proof_amount: number | null; proof_check: 'MATCH' | 'DIFFERENT' | 'UNREAD' | null; status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED'; note: string | null; review_note: string | null; proof_file_id: string | null;
  submitted_at: string; reviewed_at: string | null; driver_id: string; driver_code: string; full_name: string;
  channel: 'QRIS' | 'TRANSFER' | null; settled_at: string | null; settled_by?: string | null;
  /** Who decided it, e.g. "Rina (HP Cak Ed)"; null while it waits. */
  reviewed_by: string | null;
};
type BalanceRow = { id: string; driver_code: string; full_name: string; balance: number; bid_status: string };
type LedgerPage = { driver: { id: string; driver_code: string; full_name: string; balance: number }; entries: Parameters<typeof entryRow>[0][] };
type Fee = { code: string; name: string; amount: number; min_orders: number | null; min_delivery_total: number | null; monthly_cap: number | null; status: 'ACTIVE' | 'INACTIVE' };
type Level = { id: string; name: string; min_orders: number; min_delivery_total: number; reward_percent: number; status: 'ACTIVE' | 'INACTIVE' };
type Run = { business_date: string; status: string; trigger: string; summary: { drivers_processed?: number; dues?: number; penalties?: number; bpjstk?: number; rewards?: number; drivers_off_bid?: number; forced_off_active_orders?: number }; finished_at: string | null };
type WeeklyRun = { week_start: string; status: string; trigger: string; summary: { drivers_processed?: number; drivers_fined?: number; penalty_total?: number }; finished_at: string | null };
type MerchantBalanceRow = { id: string; name: string; balance_amount: number };
type MerchantSettlementEntry = { id: string; kind: 'AUTO' | 'MANUAL_ADJUSTMENT'; period_start: string | null; period_end: string | null; order_count: number; gross_sales: number; admin_fee_total: number; net_amount: number; balance_before: number; balance_after: number; note: string | null; created_at: string };
const SETTLEMENT_KIND_LABEL = { AUTO: 'Tagihan Mingguan Otomatis', MANUAL_ADJUSTMENT: 'Koreksi Manual' } as const;

const STATUS_OPTIONS = [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }] as const;
const numberField = (name: string, label: string, value: number, hint?: string): Field => field({ name, label, type: 'number', required: true, inputmode: 'numeric', min: 0, value: String(value), ...(hint ? { hint } : {}) });
const statusField = (name: string, value: string): Field => { const item = field({ name, label: 'Status', required: true, options: STATUS_OPTIONS }); item.input.value = value; return item; };
const asNumber = (item: Field): number => Number(item.value() || 0);
/** Add and edit forms open as a drawer so the list stays the main thing on the page. */
const drawerForm = (options: Parameters<typeof formDialog>[0]) => formDialog({ ...options, variant: 'drawer' });
/** Shared "load more" button for the paged tables in this module. */
const loadMore = (key: string, load: (append: boolean) => Promise<void>): Pager => pager('admin-finance:' + key, () => { void load(true); });
const statusTabButtons = <T extends string>(values: readonly T[], labels: Record<T, string>, current: () => T, choose: (value: T) => void, redraw: () => void, counts: Record<string, number> = {}): HTMLElement[] =>
  values.map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(current() === value), onClick: () => { choose(value); redraw(); } }, countLabel(labels[value], tabCount(counts, value))));

// Approving a top-up, claim or refund and correcting a balance need the PIN. It is asked on top of the open drawer when the button is pressed
// (`askStepUp`), and the approval then carries on, so nothing on these screens warns about it beforehand (Cak Ed, 22 Des 2026).

/** A WhatsApp notice links straight to one submission (?tab=…&open=<id>): fetch that row, whatever its status, open its review drawer once, then drop the parameter. */
function openLinked<T>(endpoint: string, open: (row: T) => void): void {
  const id = routeQuery('open');
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
  const hash = window.location.hash.split('?')[0] || '#/';
  window.history.replaceState(null, '', hash + '?tab=' + encodeURIComponent(routeQuery('tab') ?? ''));
  void get<T[]>(endpoint + '?id=' + id + '&limit=1').then(({ data }) => { if (data[0]) open(data[0]); else toast('Pengajuan Tidak Ditemukan.', 'error'); }).catch(() => toast('Pengajuan Tidak Dapat Dibuka.', 'error'));
}

// ---- Top-up verification --------------------------------------------------------------------

const reviewerLabel = (status: DepositRow['status']): string => status === 'REJECTED' ? 'Ditolak Oleh' : 'Diverifikasi Oleh';

/** What the driver's phone read on the proof. It only points the admin to what to compare; the bank mutation decides. */
const proofBadge = (row: DepositRow): HTMLElement | null => row.proof_check === 'MATCH' ? badge('Nominal Cocok', 'success') : row.proof_check ? badge('Perlu Dicek', 'danger') : null;
const amountBox = (label: string, value: string, tone = ''): HTMLElement => h('div', { class: tone }, h('small', null, label), h('strong', null, value));

function openDeposit(row: DepositRow, canVerify: boolean, onDecided: () => void): void {
  const status = DEPOSIT_STATUS[row.status]!;
  const note = field({ name: 'note', label: 'Catatan', multiline: true, maxlength: 300, hint: 'Wajib Diisi Saat Menolak.', capitalize: true });
  // Verified for what really came in: a driver may pay without the unique code (Cak Ed, 29 Des 2026).
  const received = field({ name: 'received_amount', label: 'Uang Masuk (Rp)', type: 'number', required: true, inputmode: 'numeric', min: 1, max: 60000000, value: String(row.amount), stepper: false, hint: 'Ubah Hanya Bila Mutasi QRIS Berbeda.', hintKeep: true });
  const approve = button('Verifikasi ' + rupiah(row.amount), { variant: 'primary', icon: 'check', onClick: (event, target) => decide('APPROVE')(event, target) });
  const different = h('div', { class: 'ce-inline-notice', hidden: true });
  received.input.addEventListener('input', () => {
    received.setError(null);
    const value = Number(received.value());
    const valid = Number.isInteger(value) && value > 0;
    approve.lastChild!.textContent = valid ? 'Verifikasi ' + rupiah(value) : 'Verifikasi Top-up';
    different.hidden = !valid || value === row.amount;
    if (!different.hidden) different.textContent = 'Berbeda Dari Yang Diminta (' + rupiah(row.amount) + '). Saldo Driver Bertambah ' + rupiah(value) + '.';
  });
  const useRead = row.proof_check === 'DIFFERENT' && row.proof_amount !== null
    ? button('Isi Sesuai Bukti: ' + rupiah(row.proof_amount), { size: 'sm', onClick: () => { received.input.value = String(row.proof_amount); received.input.dispatchEvent(new Event('input', { bubbles: true })); } }) : null;
  const decide = (decision: 'APPROVE' | 'REJECT') => (_event: MouseEvent, target: HTMLButtonElement) => {
    note.setError(null); received.setError(null);
    if (decision === 'REJECT' && note.value().length < 3) { note.setError('Tulis Alasan Penolakan (Minimal 3 Karakter).'); note.input.focus(); return; }
    const value = Number(received.value());
    if (decision === 'APPROVE' && (!Number.isInteger(value) || value < 1 || value > 60000000)) { received.setError('Isi Uang Yang Masuk Sesuai Mutasi.'); received.input.focus(); return; }
    void (async () => {
      const ok = await confirmDialog(decision === 'APPROVE' ? 'Verifikasi Top-up' : 'Tolak Top-up',
        decision === 'APPROVE' ? 'Saldo ' + row.full_name + ' bertambah ' + rupiah(value) + (value === row.amount ? '' : ', bukan ' + rupiah(row.amount) + ' seperti yang diminta') + '. Pastikan pembayaran QRIS berhasil.' : 'Top-up Ditolak Dan Saldo Tidak Berubah.', decision === 'APPROVE' ? 'Verifikasi' : 'Tolak', decision === 'REJECT');
      if (!ok) return;
      await withBusy(target, async () => {
        await post('admin/finance/deposits/' + row.id + '/review', { decision, ...(decision === 'APPROVE' && value !== row.amount ? { received_amount: value } : {}), ...(note.value() ? { note: note.value() } : {}) });
        toast(decision === 'APPROVE' ? 'Top-up Terverifikasi. Saldo Driver Bertambah.' : 'Top-up Ditolak.', 'success');
        dialog.close();
        onDecided();
      });
    })();
  };
  const dialog = openDialog({
    title: row.deposit_number, variant: 'drawer',
    body: h('div', { class: 'ce-stack' },
      h('div', { class: 'ce-topup-badges' }, badge(status.label, status.tone), row.status === 'PENDING_REVIEW' ? proofBadge(row) : null),
      row.proof_check ? h('div', { class: 'ce-topup-compare' }, amountBox('Diminta', rupiah(row.requested_amount ?? row.amount)),
        amountBox('Terbaca Di Bukti', row.proof_amount === null ? 'Tidak Terbaca' : rupiah(row.proof_amount), row.proof_check === 'MATCH' ? 'is-ok' : 'is-warn'), amountBox('Kode Unik', row.unique_code ? String(row.unique_code).padStart(3, '0') : '—')) : null,
      card('Rincian', keyValues([['Driver', row.driver_code + ' · ' + row.full_name], ...(row.status === 'APPROVED' && row.requested_amount && row.requested_amount !== row.amount ? [['Diminta', rupiah(row.requested_amount)] as const, ['Uang Masuk', rupiah(row.amount)] as const] : [['Nominal', rupiah(row.amount)] as const]), ...(row.unique_code ? [['Kode Unik', String(row.unique_code).padStart(3, '0') + ' (Ikut Jadi Saldo)'] as const] : []), ['Diajukan', dateTime(row.submitted_at)], ['Catatan Driver', row.note ?? '—'], ...(row.status === 'PENDING_REVIEW' ? [] : [['Diproses', dateTime(row.reviewed_at)] as const, [reviewerLabel(row.status), row.reviewed_by ?? '—'] as const, ['Catatan Verifikasi', row.review_note ?? '—'] as const, ...(row.channel === 'QRIS' ? [['QRIS', row.settled_at ? 'Cair ' + dateTime(row.settled_at) + (row.settled_by ? ' oleh ' + row.settled_by : '') : 'Belum Cair'] as const] : [])])])),
      card('Bukti Transfer', row.proof_file_id ? authImage(row.proof_file_id, 'Bukti Transfer ' + row.deposit_number) : h('p', { class: 'ce-muted ce-keep' }, 'Tidak Ada Bukti.')),
      row.status === 'PENDING_REVIEW' && canVerify ? card('Keputusan', h('div', { class: 'ce-form' }, received.root, useRead, different, note.root, approve, button('Tolak', { variant: 'danger', icon: 'cross', onClick: decide('REJECT') }))) : null),
  });
}

/** Also the Top-up page of HP Cak Ed (shell/duty-phone.ts). */
export function depositsTab(host: HTMLElement, canVerify: boolean, withPeriod = false): void {
  let status: DepositRow['status'] = 'PENDING_REVIEW';
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter Top-up' });
  const list = h('div', { class: 'ce-stack' });
  const more = loadMore('1', () => load('page'));
  let counts: Record<string, number> = {};
  // Mulai dari "Semua" supaya top-up lama yang masih menunggu tidak tersembunyi.
  let range: DateRange | null = null;
  const period = periodFilter(['all', 'today', 'week', 'month'], 'all', (picked) => { range = picked; more.reset(); void load(); });
  const drawTabs = () => mount(tabs, statusTabButtons(['PENDING_REVIEW', 'APPROVED', 'REJECTED'] as const, Object.fromEntries((['PENDING_REVIEW', 'APPROVED', 'REJECTED'] as const).map((value) => [value, DEPOSIT_STATUS[value]!.label])) as Record<DepositRow['status'], string>, () => status, (value) => { status = value; more.reset(); void load(); }, drawTabs, counts));

  const load: (mode?: LoadMode) => Promise<void> = createListLoader({
    read: async () => { const { data, page } = await get<DepositRow[]>('admin/finance/deposits?status=' + status + '&limit=' + pageSize(15) + (range ? '&date_from=' + range.from + '&date_to=' + range.to : '') + pageParam(more.page())); return { rows: data, page }; },
    wait: () => { mount(list, skeleton(3)); },
    draw: ({ rows, page }) => {
      if (page?.counts) { counts = page.counts; drawTabs(); }
      if (!rows.length) {
        mount(list, emptyState('wallet', 'Tidak Ada Top-up', range ? 'Tidak Ada Top-up Pada Periode Ini.' : status === 'PENDING_REVIEW' ? 'Semua Top-up Sudah Diverifikasi.' : 'Belum Ada Data Pada Status Ini.'));
      } else {
        const decided = status !== 'PENDING_REVIEW';
        mount(list, dataTable([{ label: 'Driver', title: true }, ...(decided ? [{ label: reviewerLabel(status) }] : []), { label: 'No. Top-up' }, { label: 'Diajukan' }, { label: 'Nominal', num: true }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            decided || !row.proof_check || row.proof_check === 'MATCH' ? h('strong', null, row.full_name) : h('span', { class: 'ce-topup-badges' }, h('strong', null, row.full_name), proofBadge(row)), ...(decided ? [row.reviewed_by ?? '—'] : []), row.deposit_number, dateTime(row.submitted_at), rupiah(row.amount),
            button(row.status === 'PENDING_REVIEW' && canVerify ? 'Tinjau' : 'Lihat', { variant: row.status === 'PENDING_REVIEW' && canVerify ? 'primary' : 'secondary', size: 'sm', icon: 'eye', onClick: () => openDeposit(row, canVerify, () => { void load('page'); }) }),
          ])));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    },
    fail: (error) => { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); },
  });
  mount(host, hubHead('Top-up Driver Yang Menunggu Bukti Transfer Dicek.'), withPeriod ? period : null, h('div', { class: 'ce-toolbar' }, tabs), list, more.root);
  drawTabs();
  void load();
  openLinked<DepositRow>('admin/finance/deposits', (row) => openDeposit(row, canVerify, () => { void load('page'); }));
  // A driver's top-up request shows here the moment it is sent; the 20 s timer only matters while the stream is down.
  liveRefresh(host, ['finance'], () => load('quiet'), 20_000);
}

// ---- Transfer claims (Klaim TF) -------------------------------------------------------------

type ClaimRow = Omit<Claim, 'items'> & { items: (Claim['items'][number] & { proof_asset_id: string | null })[]; driver_id: string; driver_code: string; full_name: string; bank_name: string | null; bank_account_number: string | null };

/** Customer paid Cak Ed by transfer; Finance pays the driver and attaches the transfer proof. */
function openClaim(row: ClaimRow, canVerify: boolean, onDecided: () => void): void {
  const status = CLAIM_STATUS[row.status]!;
  const proof = photoField('proof', 'Bukti Pembayaran Ke Driver', { required: true, hint: 'Foto Atau Tangkapan Layar Bukti Transfer Ke Rekening Driver.' });
  const note = field({ name: 'note', label: 'Catatan', multiline: true, maxlength: 300, hint: 'Wajib Diisi Saat Menolak.', capitalize: true });
  const account = field({ name: 'account_id', label: 'Rekening Penerima Transfer Pelanggan', required: true, options: [], placeholder: 'Memuat Rekening…', hint: 'Pilih Rekening Mana Yang Benar-benar Menerima Transfer Pelanggan Ini, Sesuai Mutasi Bank.' });
  const accountPlaceholder = account.input.querySelector('option[value=""]');
  void get<{ id: string; name: string; type: string; status: string; account_holder: string | null }[]>('admin/accounts').then(({ data }) => {
    const options = data.filter((a) => a.type === 'PASS_THROUGH' && a.status === 'ACTIVE');
    for (const item of options) account.input.append(h('option', { value: item.id }, item.name + (item.account_holder ? ' a.n. ' + item.account_holder : '')));
    if (!options.length) {
      // Empty is a real, reachable state (no rekening Klaim TF created yet) — "Memuat rekening…" left as-is here would
      // read as stuck loading forever, which is exactly what the Owner reported (7 Okt 2026).
      if (accountPlaceholder) accountPlaceholder.textContent = 'Belum Ada Rekening Klaim TF Aktif';
      (account.input as HTMLSelectElement).disabled = true;
      account.setError('Tambahkan Rekening Bertipe "Klaim TF (Pass-through)" Dulu Di Keuangan → Rekening.');
    }
  }, (error: unknown) => {
    if (accountPlaceholder) accountPlaceholder.textContent = 'Rekening Gagal Dimuat';
    account.setError(error instanceof Error ? error.message : 'Rekening Tidak Dapat Dimuat. Tutup Dan Buka Lagi Klaim Ini.');
  });
  const decide = (decision: 'PAY' | 'REJECT') => (_event: MouseEvent, target: HTMLButtonElement) => {
    proof.setError(null); note.setError(null); account.setError(null);
    if (decision === 'PAY' && !proof.value()) { proof.setError('Unggah Bukti Pembayaran.'); return; }
    if (decision === 'PAY' && !account.value()) { account.setError('Pilih Rekening Penerima.'); return; }
    if (decision === 'REJECT' && note.value().length < 3) { note.setError('Tulis Alasan Penolakan (Minimal 3 Karakter).'); note.input.focus(); return; }
    void (async () => {
      const ok = await confirmDialog(decision === 'PAY' ? 'Tandai Sudah Dibayar' : 'Tolak Klaim', decision === 'PAY' ? rupiah(row.total_amount) + ' Dibayarkan Ke ' + row.full_name + '. Pastikan transfer sudah dilakukan.' : 'Order Dikembalikan Ke Driver Dan Dapat Diklaim Ulang.', decision === 'PAY' ? 'Sudah Dibayar' : 'Tolak', decision === 'REJECT');
      if (!ok) return;
      await withBusy(target, async () => {
        await post('admin/finance/claims/' + row.id + '/review', { decision, ...(decision === 'PAY' ? { proof: proof.value(), account_id: account.value() } : {}), ...(note.value() ? { note: note.value() } : {}) }, { timeoutMs: 45_000, stepUp: 'first' });
        toast(decision === 'PAY' ? 'Klaim Ditandai Sudah Dibayar.' : 'Klaim Ditolak.', 'success');
        dialog.close();
        onDecided();
      });
    })();
  };
  const dialog = openDialog({
    title: row.claim_number, variant: 'drawer',
    body: h('div', { class: 'ce-stack' },
      h('div', null, badge(status.label, status.tone)),
      row.bank_account_number ? null : h('div', { class: 'ce-inline-notice', role: 'status' }, 'Rekening Driver Belum Diisi. Minta Driver Melengkapinya Lewat Ajukan Perubahan Data Di Profil.'),
      card('Tujuan Pembayaran', keyValues([['Driver', row.driver_code + ' · ' + row.full_name], ['Bank', row.bank_name ?? '—'], ['Nomor Rekening', row.bank_account_number ?? '—'], ['Total Dibayar', rupiah(row.total_amount)], ['Diajukan', dateTime(row.submitted_at)]])),
      card('Order (' + row.items.length + ')', dataTable([{ label: 'Kode Order', title: true }, { label: 'Nominal', num: true }], row.items.map((item) => [h('strong', null, item.order_code), rupiah(item.amount)]))),
      // The customer's own transfer proof, one per order — this is what Finance checks against the mutasi bank
      // before paying; it was missing entirely until now (Owner, 11 Okt 2026).
      card('Bukti Transfer Pelanggan', h('div', { class: 'ce-doc-grid' }, row.items.map((item) =>
        item.proof_asset_id ? authImage(item.proof_asset_id, 'Bukti Transfer ' + item.order_code) : h('p', { class: 'ce-muted ce-keep' }, item.order_code + ': Bukti Transfer Tidak Ditemukan.')))),
      row.pay_proof_file_id ? card('Bukti Pembayaran Ke Driver', authImage(row.pay_proof_file_id, 'Bukti Pembayaran ' + row.claim_number)) : null,
      row.status !== 'SUBMITTED' ? card('Hasil', keyValues([['Diproses', dateTime(row.reviewed_at)], ['Catatan', row.review_note ?? '—']])) : null,
      row.status === 'SUBMITTED' && canVerify ? card('Pembayaran', h('div', { class: 'ce-form' }, account.root, proof.root, note.root, button('Tandai Sudah Dibayar', { variant: 'primary', icon: 'check', onClick: decide('PAY') }), button('Tolak Klaim', { variant: 'danger', icon: 'cross', onClick: decide('REJECT') }))) : null),
  });
}

function claimsTab(host: HTMLElement, canVerify: boolean): void {
  let status: ClaimRow['status'] = 'SUBMITTED';
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter Klaim' });
  const list = h('div', { class: 'ce-stack' });
  const more = loadMore('2', () => load('page'));
  let counts: Record<string, number> = {};
  const drawTabs = () => mount(tabs, statusTabButtons(['SUBMITTED', 'PAID_OUT', 'REJECTED'] as const, { SUBMITTED: CLAIM_STATUS.SUBMITTED!.label, PAID_OUT: CLAIM_STATUS.PAID_OUT!.label, REJECTED: CLAIM_STATUS.REJECTED!.label }, () => status, (value) => { status = value; more.reset(); void load(); }, drawTabs, counts));

  const load: (mode?: LoadMode) => Promise<void> = createListLoader({
    read: async () => { const { data, page } = await get<ClaimRow[]>('admin/finance/claims?status=' + status + '&limit=' + pageSize(15) + pageParam(more.page())); return { rows: data, page }; },
    wait: () => { mount(list, skeleton(3)); },
    draw: ({ rows, page }) => {
      if (page?.counts) { counts = page.counts; drawTabs(); }
      if (!rows.length) {
        mount(list, emptyState('file', 'Tidak Ada Klaim', status === 'SUBMITTED' ? 'Semua Klaim Transfer Sudah Diproses.' : 'Belum Ada Data Pada Status Ini.'));
      } else {
        mount(list, dataTable([{ label: 'Driver', title: true }, { label: 'No. Klaim' }, { label: 'Order', num: true }, { label: 'Diajukan' }, { label: 'Total', num: true }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('strong', null, row.full_name), row.claim_number, String(row.items.length), dateTime(row.submitted_at), rupiah(row.total_amount),
            button(row.status === 'SUBMITTED' && canVerify ? 'Proses' : 'Lihat', { variant: row.status === 'SUBMITTED' && canVerify ? 'primary' : 'secondary', size: 'sm', icon: 'eye', onClick: () => openClaim(row, canVerify, () => { void load('page'); }) }),
          ])));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    },
    fail: (error) => { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); },
  });
  mount(host, hubHead('Pembayaran Pelanggan Lewat Transfer Yang Akan Diteruskan Ke Driver.'), h('div', { class: 'ce-toolbar' }, tabs), list, more.root);
  drawTabs();
  void load();
  openLinked<ClaimRow>('admin/finance/claims', (row) => openClaim(row, canVerify, () => { void load('page'); }));
  liveRefresh(host, ['finance'], () => load('quiet'), 20_000);
}

// ---- Refund resign driver (Owner, 12 Okt 2026) -------------------------------------------------

type RefundOutstanding = Record<'unclaimed' | 'claims' | 'deposits', { count: number; amount: number }>;
type RefundRow = { id: string; request_number: string; status: 'SUBMITTED' | 'CANCELLED' | 'APPROVED' | 'REJECTED'; amount: number; reason: string | null; submitted_at: string; reviewed_at: string | null; review_note: string | null; pay_proof_file_id: string | null; paid_amount: number | null; driver_id: string; driver_code: string; full_name: string; bank_name: string | null; bank_account_number: string | null; outstanding: RefundOutstanding | null };
const OUTSTANDING_LABEL: Record<keyof RefundOutstanding, string> = { unclaimed: 'Transfer Belum Diklaim', claims: 'Klaim TF Menunggu', deposits: 'Top-up Menunggu' };
const REFUND_STATUS: Record<RefundRow['status'], { label: string; tone: Tone }> = { SUBMITTED: { label: 'Menunggu Diproses', tone: 'warning' }, CANCELLED: { label: 'Dibatalkan Driver', tone: 'neutral' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };

/** Driver resigning asks for their saldo back; approving pays it out AND deactivates the account (Owner, 12 Okt 2026). */
function openRefund(row: RefundRow, canVerify: boolean, onDecided: () => void): void {
  const status = REFUND_STATUS[row.status];
  const outstanding = row.outstanding ? (Object.keys(OUTSTANDING_LABEL) as (keyof RefundOutstanding)[]).filter((key) => row.outstanding![key].count > 0).map((key) => [OUTSTANDING_LABEL[key], row.outstanding![key]] as const) : [];
  const proof = photoField('proof', 'Bukti Transfer Ke Rekening Driver', { required: true, hint: 'Foto Atau Tangkapan Layar Bukti Transfer Saldo Ke Rekening Driver.' });
  const note = field({ name: 'note', label: 'Catatan', multiline: true, maxlength: 300, hint: 'Wajib Diisi Saat Menolak.', capitalize: true });
  const decide = (decision: 'APPROVE' | 'REJECT') => (_event: MouseEvent, target: HTMLButtonElement) => {
    proof.setError(null); note.setError(null);
    if (decision === 'APPROVE' && !proof.value()) { proof.setError('Unggah Bukti Transfer.'); return; }
    if (decision === 'REJECT' && note.value().length < 3) { note.setError('Tulis Alasan Penolakan (Minimal 3 Karakter).'); note.input.focus(); return; }
    void (async () => {
      const ok = await confirmDialog(decision === 'APPROVE' ? 'Setujui Refund Dan Nonaktifkan Akun' : 'Tolak Pengajuan',
        decision === 'APPROVE' ? (outstanding.length ? 'Masih Ada ' + outstanding.map(([label, item]) => label + ' ' + rupiah(item.amount)).join(', ') + '. Uang Ini Tidak Bisa Diklaim Lagi Setelah Akun Nonaktif. ' : '') + 'Saldo ' + row.full_name + ' Dicairkan Dan Akunnya Langsung Nonaktif. Pastikan Transfer Sudah Dilakukan.' : 'Driver Tetap Aktif Dan Bisa ON BID Lagi Seperti Biasa.',
        decision === 'APPROVE' ? (outstanding.length ? 'Tetap Setujui' : 'Setujui') : 'Tolak', decision === 'REJECT' || outstanding.length > 0);
      if (!ok) return;
      await withBusy(target, async () => {
        await post('admin/finance/refund-requests/' + row.id + '/review', { decision, ...(decision === 'APPROVE' ? { proof: proof.value(), ...(outstanding.length ? { confirm_outstanding: true } : {}) } : {}), ...(note.value() ? { note: note.value() } : {}) }, { timeoutMs: 45_000, stepUp: 'first' });
        toast(decision === 'APPROVE' ? 'Refund Disetujui, Akun Driver Dinonaktifkan.' : 'Pengajuan Ditolak.', 'success');
        dialog.close();
        onDecided();
      }, (error) => {
        // Something came in after this drawer was opened: show it, and let Finance decide again with it in view.
        const found = (error.details as { outstanding?: RefundOutstanding } | undefined)?.outstanding;
        if (error.code === 'REFUND_OUTSTANDING' && found) { toast(error.message, 'error'); dialog.close(); openRefund({ ...row, outstanding: found }, canVerify, onDecided); return; }
        toast(friendlyError(error), 'error');
      });
    })();
  };
  const dialog = openDialog({
    title: row.request_number, variant: 'drawer',
    body: h('div', { class: 'ce-stack' },
      h('div', null, badge(status.label, status.tone)),
      row.bank_account_number ? null : h('div', { class: 'ce-inline-notice', role: 'status' }, 'Rekening Driver Belum Diisi. Minta Driver Melengkapinya Lewat Ajukan Perubahan Data Di Profil.'),
      outstanding.length ? h('div', { class: 'ce-inline-notice ce-inline-notice-warning ce-notice-list', role: 'alert' }, h('strong', null, 'Selesaikan Dulu Sebelum Akun Dinonaktifkan'), keyValues(outstanding.map(([label, item]) => [label + ' (' + item.count + ')', rupiah(item.amount)]))) : null,
      card('Driver', keyValues([['Nama', row.driver_code + ' · ' + row.full_name], ['Bank', row.bank_name ?? '—'], ['Nomor Rekening', row.bank_account_number ?? '—'], ['Saldo Saat Diajukan', rupiah(row.amount)], ['Alasan', row.reason ?? '—'], ['Diajukan', dateTime(row.submitted_at)]])),
      row.pay_proof_file_id ? card('Bukti Transfer Ke Driver', [authImage(row.pay_proof_file_id, 'Bukti Transfer ' + row.request_number), row.paid_amount !== null ? h('p', null, 'Dibayarkan: ', h('strong', null, rupiah(row.paid_amount))) : null]) : null,
      row.status !== 'SUBMITTED' ? card('Hasil', keyValues([['Diproses', dateTime(row.reviewed_at)], ['Catatan', row.review_note ?? '—']])) : null,
      row.status === 'SUBMITTED' && canVerify ? card('Verifikasi', h('div', { class: 'ce-form' }, proof.root, note.root, button('Setujui Dan Nonaktifkan Akun', { variant: 'primary', icon: 'check', onClick: decide('APPROVE') }), button('Tolak', { variant: 'danger', icon: 'cross', onClick: decide('REJECT') }))) : null),
  });
}

function refundsTab(host: HTMLElement, canVerify: boolean): void {
  let status: RefundRow['status'] = 'SUBMITTED';
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter Refund Resign' });
  const list = h('div', { class: 'ce-stack' });
  const more = loadMore('3', () => load('page'));
  let counts: Record<string, number> = {};
  const drawTabs = () => mount(tabs, statusTabButtons(['SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED'] as const, Object.fromEntries((['SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED'] as const).map((value) => [value, REFUND_STATUS[value].label])) as Record<RefundRow['status'], string>, () => status, (value) => { status = value; more.reset(); void load(); }, drawTabs, counts));

  const load: (mode?: LoadMode) => Promise<void> = createListLoader({
    read: async () => { const { data, page } = await get<RefundRow[]>('admin/finance/refund-requests?status=' + status + '&limit=' + pageSize(15) + pageParam(more.page())); return { rows: data, page }; },
    wait: () => { mount(list, skeleton(3)); },
    draw: ({ rows, page }) => {
      if (page?.counts) { counts = page.counts; drawTabs(); }
      if (!rows.length) {
        mount(list, emptyState('wallet', 'Tidak Ada Pengajuan', status === 'SUBMITTED' ? 'Semua Pengajuan Refund Resign Sudah Diproses.' : 'Belum Ada Data Pada Status Ini.'));
      } else {
        mount(list, dataTable([{ label: 'Driver', title: true }, { label: 'No. Pengajuan' }, { label: 'Diajukan' }, { label: 'Saldo', num: true }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('strong', null, row.full_name), row.request_number, dateTime(row.submitted_at), rupiah(row.amount),
            button(row.status === 'SUBMITTED' && canVerify ? 'Proses' : 'Lihat', { variant: row.status === 'SUBMITTED' && canVerify ? 'primary' : 'secondary', size: 'sm', icon: 'eye', onClick: () => openRefund(row, canVerify, () => { void load('page'); }) }),
          ])));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    },
    fail: (error) => { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); },
  });
  mount(host, hubHead('Driver Yang Resign Mengajukan Pencairan Saldo. Menyetujui Langsung Menonaktifkan Akunnya.'), h('div', { class: 'ce-toolbar' }, tabs), list, more.root);
  drawTabs();
  void load();
  openLinked<RefundRow>('admin/finance/refund-requests', (row) => openRefund(row, canVerify, () => { void load('page'); }));
  liveRefresh(host, ['finance'], () => load('quiet'), 20_000);
}

// ---- Balances ---------------------------------------------------------------------------------

function openLedger(row: BalanceRow, canAdjust: boolean, onChanged: () => void): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(4));
  openDialog({ title: row.driver_code + ' · ' + row.full_name, body, variant: 'drawer' });
  const load = async () => {
    try {
      const { data } = await get<LedgerPage>('admin/finance/drivers/' + row.id + '/ledger?limit=50');
      mount(body,
        card('Saldo Saat Ini', [h('strong', { class: 'ce-balance-value ce-balance-plain' }, rupiah(data.driver.balance)), canAdjust ? button('Penyesuaian Saldo', { icon: 'sliders', onClick: () => openAdjustment(row, () => { void load(); onChanged(); }) }) : null]),
        canAdjust ? card('Status Driver', [h('p', { class: 'ce-muted ce-desc-hide' }, 'Driver Berhenti Atau Tidak Ada Kabar? Selesaikan Di Sini: Akun Dinonaktifkan, OFF BID, Potongan Berhenti.'), h('div', { class: 'ce-actions' }, button('Resign', { variant: 'secondary', icon: 'user', onClick: () => openCloseOut(row, 'RESIGN', () => { void load(); onChanged(); }) }), button('Tidak Ada Kabar / Kabur', { variant: 'danger', icon: 'alert', onClick: () => openCloseOut(row, 'ABSENT', () => { void load(); onChanged(); }) }))]) : null,
        h('div', { class: 'ce-list' }, data.entries.length ? data.entries.map((entry) => entryRow(entry)) : emptyState('wallet', 'Belum Ada Mutasi', 'Belum Ada Transaksi Saldo.')));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.')); }
  };
  void load();
}

function openAdjustment(row: BalanceRow, onDone: () => void): void {
  // Wajib berjenis (audit B1): the kind decides whether Laba Rugi counts it as revenue, expense, or neither.
  const kind = field({ name: 'kind', label: 'Jenis Penyesuaian', required: true, options: [
    { value: 'KOREKSI_POTONGAN', label: 'Koreksi Potongan (Kembalikan Potongan Yang Salah)' },
    { value: 'DENDA', label: 'Denda Manual (Mengurangi Saldo, Jadi Pendapatan)' },
    { value: 'BONUS', label: 'Bonus / Kompensasi (Menambah Saldo, Jadi Biaya)' },
    { value: 'SALAH_CATAT', label: 'Salah Catat (Bukan Pendapatan Atau Biaya)' },
  ] });
  const amount = field({ name: 'amount', label: 'Nominal (Rp)', type: 'number', required: true, inputmode: 'numeric', hint: 'Positif Menambah Saldo, Negatif Mengurangi.' });
  const reason = field({ name: 'reason', label: 'Alasan Penyesuaian', required: true, multiline: true, maxlength: 300, minlength: 5, capitalize: true });
  const key = crypto.randomUUID();
  drawerForm({
    title: 'Penyesuaian Saldo · ' + row.driver_code, fields: [kind, amount, reason], submitLabel: 'Simpan Penyesuaian', successMessage: 'Penyesuaian Saldo Tercatat.',
    intro: 'Koreksi Dicatat Sebagai Mutasi Baru Dan Tidak Dapat Dihapus. Membutuhkan Verifikasi Tambahan.',
    onSubmit: async () => { await post('admin/finance/drivers/' + row.id + '/adjustments', { amount: Number(amount.value()), kind: kind.value(), reason: reason.value() }, { idempotencyKey: key }); onDone(); },
  });
}

function openCloseOut(row: BalanceRow, outcome: 'RESIGN' | 'ABSENT', onDone: () => void): void {
  const note = field({ name: 'note', label: outcome === 'RESIGN' ? 'Catatan Resign' : 'Catatan (Terakhir Dihubungi, Upaya Penagihan)', required: true, multiline: true, maxlength: 300, minlength: 5, capitalize: true });
  const key = crypto.randomUUID();
  drawerForm({
    title: (outcome === 'RESIGN' ? 'Resign · ' : 'Tidak Ada Kabar / Kabur · ') + row.driver_code, fields: [note], submitLabel: outcome === 'RESIGN' ? 'Resign Driver' : 'Hapus Tunggakan Dan Blacklist', successMessage: 'Status Driver Diperbarui.',
    intro: outcome === 'RESIGN'
      ? 'Driver Dinonaktifkan Dan OFF BID. Saldo Harus Tidak Minus (Lunasi Lewat Top-up Dulu); Saldo Positif Tetap Untuk Refund. Membutuhkan Verifikasi Tambahan.'
      : 'Tunggakan (Saldo Minus) Dihapus Lewat Penyesuaian Bertanda Hapus, Driver Berstatus Blacklist Dan OFF BID, Potongan Berhenti. Tidak Dapat Dibatalkan. Membutuhkan Verifikasi Tambahan.',
    onSubmit: async () => { await post('admin/finance/drivers/' + row.id + '/close-out', { outcome, note: note.value() }, { idempotencyKey: key }); onDone(); },
  });
}

function balancesTab(host: HTMLElement, canAdjust: boolean): void {
  let negativeOnly = false;
  let rows: BalanceRow[] = [];
  const search = field({ name: 'q', label: 'Cari Nama Atau Kode Driver', type: 'search', placeholder: 'Ketik Kata Kunci…' });
  const toggle = h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': 'false', onClick: () => { negativeOnly = !negativeOnly; toggle.setAttribute('aria-pressed', String(negativeOnly)); void load(false); } }, 'Saldo Minus Saja');
  const list = h('div', { class: 'ce-stack' });
  const more = loadMore('4', (append) => load(append));
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { more.reset(); void load(false); }, 300); });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const q = search.value();
      const { data, page } = await get<BalanceRow[]>('admin/finance/balances?limit=' + pageSize(15) + (q ? '&q=' + encodeURIComponent(q) : '') + (negativeOnly ? '&negative_only=true' : '') + pageParam(more.page()));
      rows = data;
      if (!rows.length) {
        mount(list, emptyState('users', 'Driver Tidak Ditemukan', negativeOnly ? 'Tidak Ada Driver Dengan Saldo Minus.' : 'Belum Ada Driver Terverifikasi.'));
      } else {
        mount(list, dataTable([{ label: 'Driver', title: true }, { label: 'Kode' }, { label: 'Saldo', num: true }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('div', null, h('strong', null, row.full_name), row.balance < 0 ? h('div', { class: 'ce-badges' }, badge('Saldo Minus', 'danger', 'alert')) : null),
            row.driver_code,
            h('strong', { class: row.balance < 0 ? 'ce-money-out' : 'ce-money' }, rupiah(row.balance)),
            button('Mutasi', { size: 'sm', icon: 'history', onClick: () => openLedger(row, canAdjust, () => { void load(false); }) }),
          ])));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }
  // Pembuktian Titipan Driver (audit alokasi dana, 21 Des 2026): total daftar saldo harus sama dengan Utang Saldo Driver di Neraca.
  const proof = h('div', { class: 'ce-stack' });
  type Proof = { positive_total: number; positive_count: number; negative_total: number; negative_count: number; list_net: number; journal_balance: number; difference: number; matches: boolean };
  void get<Proof>('admin/accounts/driver-balance-proof').then(({ data }) => {
    mount(proof, kpiGrid([
      kpiCard('purple', 'wallet', 'Titipan Driver (Saldo Plus)', rupiah(data.positive_total), data.positive_count + ' Driver, Harus Dikembalikan'),
      kpiCard('orange', 'alert', 'Piutang Dari Driver (Saldo Minus)', rupiah(data.negative_total), data.negative_count + ' Driver, Harus Dilunasi'),
      kpiCard(data.matches ? 'mint' : 'skin', data.matches ? 'shield' : 'alert', data.matches ? 'Cocok Dengan Neraca' : 'Selisih Dengan Neraca', data.matches ? rupiah(data.list_net) : rupiah(Math.abs(data.difference)), data.matches ? 'Saldo Bersih Semua Driver = Utang Saldo Driver Di Jurnal' : 'Saldo Bersih Daftar ' + rupiah(data.list_net) + ', Jurnal ' + rupiah(data.journal_balance))]));
  }, () => { proof.hidden = true; });
  mount(host, hubHead('Saldo Prabayar Tiap Driver. Saldo Minim Menahan Driver Dari ON BID.'), proof,
    h('div', { class: 'ce-toolbar' }, h('div', { class: 'ce-toolbar-search' }, search.root), h('div', { class: 'ce-tabs ce-seg' }, toggle)), list, more.root);
  void load(false);
}

// ---- Riwayat saldo semua driver (Owner, 11 Okt 2026): sebelumnya cuma bisa dilihat satu driver per satu, lewat
// Mutasi di tab Saldo Driver di atas. Ini gabungan semua driver dalam satu feed, dengan filter tanggal. --------
type BalanceEntryRow = { id: string; type: string; amount: number; balance_after: number; business_date: string; description: string; created_at: string; driver_id: string; driver_code: string; full_name: string };

function allEntriesTab(host: HTMLElement): void {
  let rows: BalanceEntryRow[] = [];
  const range = rangePicker({ label: 'Rentang Tanggal', placeholder: 'Semua Tanggal', clearable: true, onChange: () => { more.reset(); void load(false); } });
  const list = h('div', { class: 'ce-stack' });
  const more = loadMore('5', (append) => load(append));

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const picked = range.value();
      const q = picked ? '&date_from=' + picked.from + '&date_to=' + picked.to : '';
      const { data, page } = await get<BalanceEntryRow[]>('admin/finance/balance-entries?limit=' + pageSize(20) + q + pageParam(more.page()));
      rows = data;
      if (!rows.length) {
        mount(list, emptyState('wallet', 'Tidak Ada Mutasi', 'Tidak Ada Transaksi Saldo Driver Pada Periode Ini.'));
      } else {
        mount(list, dataTable([{ label: 'Driver', title: true }, { label: 'Jenis' }, { label: 'Tanggal' }, { label: 'Nominal', num: true }, { label: 'Saldo Setelah', num: true }],
          rows.map((row) => [
            h('div', null, h('strong', null, row.full_name), h('small', { class: 'ce-muted' }, ' ' + row.driver_code)),
            h('span', { title: row.description }, ENTRY_LABEL[row.type] ?? row.type),
            dateOnly(row.business_date),
            h('strong', { class: row.amount >= 0 ? 'ce-money-in' : 'ce-money-out' }, signed(row.amount)),
            rupiah(row.balance_after),
          ])));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }
  mount(host, hubHead('Setiap Transaksi Saldo Semua Driver Dalam Satu Tempat — Top-up, Komisi, Iuran, Denda, Reward, Penyesuaian, Dan Klaim Transfer.'),
    h('div', { class: 'ce-toolbar ce-toolbar-tight' }, range.root), list, more.root);
  void load(false);
}

// ---- Merchant balances and weekly settlement (Owner decision, 27 Sep 2026) -----------------------

function openMerchantAdjustment(row: MerchantBalanceRow, onDone: () => void): void {
  const amount = field({ name: 'amount', label: 'Nominal (Rp)', type: 'number', required: true, inputmode: 'numeric', hint: 'Positif Menambah Saldo, Negatif Mengurangi. Saldo Tidak Boleh Minus Lebih Dari Rp50.000.' });
  const note = field({ name: 'note', label: 'Alasan Koreksi', required: true, multiline: true, maxlength: 300, minlength: 5, capitalize: true });
  const key = crypto.randomUUID();
  drawerForm({
    title: 'Koreksi Saldo · ' + row.name, fields: [amount, note], submitLabel: 'Simpan Koreksi', successMessage: 'Koreksi Saldo Tercatat.',
    intro: 'Koreksi Dicatat Sebagai Riwayat Baru Dan Tidak Dapat Dihapus. Membutuhkan Verifikasi Tambahan.',
    onSubmit: async () => { await post('admin/finance/merchants/' + row.id + '/adjustments', { amount: Number(amount.value()), note: note.value() }, { idempotencyKey: key }); onDone(); },
  });
}

function openMerchantLedger(row: MerchantBalanceRow, canAdjust: boolean, onChanged: () => void): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(4));
  openDialog({ title: row.name, body, variant: 'drawer' });
  const load = async () => {
    try {
      const { data } = await get<MerchantSettlementEntry[]>('admin/finance/merchants/' + row.id + '/settlements?limit=50');
      mount(body,
        card('Saldo Saat Ini', [h('strong', { class: 'ce-balance-value ce-balance-plain' }, rupiah(row.balance_amount)), canAdjust ? button('Koreksi Saldo', { icon: 'sliders', onClick: () => openMerchantAdjustment(row, () => { void load(); onChanged(); }) }) : null]),
        h('div', { class: 'ce-list' }, data.length ? data.map((entry) => h('article', { class: 'ce-list-item' },
          h('div', null, h('strong', null, SETTLEMENT_KIND_LABEL[entry.kind]), h('small', null, entry.period_start && entry.period_end ? periodDays(entry.period_start, entry.period_end) : (entry.note ?? '—')), h('small', null, dateTime(entry.created_at))),
          h('strong', { class: entry.net_amount < 0 ? 'ce-money-out' : 'ce-money' }, (entry.net_amount >= 0 ? '+ ' : '− ') + rupiah(Math.abs(entry.net_amount))))) : emptyState('wallet', 'Belum Ada Riwayat', 'Belum Ada Tagihan Atau Koreksi Untuk Merchant Ini.')));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.')); }
  };
  void load();
}

function merchantBalancesTab(host: HTMLElement, canAdjust: boolean): void {
  let rows: MerchantBalanceRow[] = [];
  const search = field({ name: 'q', label: 'Cari Nama Usaha', type: 'search', placeholder: 'Ketik Kata Kunci…' });
  const list = h('div', { class: 'ce-stack' });
  const more = loadMore('6', (append) => load(append));
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { more.reset(); void load(false); }, 300); });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const q = search.value();
      const { data, page } = await get<MerchantBalanceRow[]>('admin/finance/merchants?limit=' + pageSize(15) + (q ? '&q=' + encodeURIComponent(q) : '') + pageParam(more.page()));
      rows = data;
      if (!rows.length) {
        mount(list, emptyState('users', 'Merchant Tidak Ditemukan', 'Belum Ada Merchant Dengan Tagihan.'));
      } else {
        mount(list, dataTable([{ label: 'Merchant', title: true }, { label: 'Saldo', num: true }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('div', null, h('strong', null, row.name), row.balance_amount < 0 ? h('div', { class: 'ce-badges' }, badge('Saldo Minus', 'danger', 'alert')) : null),
            h('strong', { class: row.balance_amount < 0 ? 'ce-money-out' : 'ce-money' }, rupiah(row.balance_amount)),
            button('Riwayat', { size: 'sm', icon: 'history', onClick: () => openMerchantLedger(row, canAdjust, () => { void load(false); }) }),
          ])));
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }

  const runNow = button('Jalankan Tagihan Minggu Lalu Sekarang', { icon: 'refresh', onClick: (_event, target) => {
    void (async () => {
      if (!(await confirmDialog('Jalankan Tagihan Mingguan', 'Tagihan Minggu Yang Baru Saja Berakhir Diposting Sekarang Untuk Setiap Merchant Dengan Order Selesai Pada Minggu Itu. Sudah Berjalan Otomatis Setiap Minggu — Ini Hanya Untuk Memicu Lebih Awal Atau Menyusulkan Yang Terlewat.', 'Jalankan'))) return;
      await withBusy(target, async () => {
        const { data } = await post<{ merchants_processed: number }>('admin/finance/merchant-settlement', {});
        toast(data.merchants_processed + ' Merchant Diproses.', 'success');
        await load(false);
      }, (error) => toast(friendlyError(error), 'error'));
    })();
  } });
  mount(host,
    hubHead('Saldo Dan Tagihan Mingguan Tiap Merchant.', canAdjust ? runNow : null),
    canAdjust ? card('Tagihan Mingguan', h('p', { class: 'ce-muted' }, 'Berjalan Otomatis Setiap Minggu (Senin Dini Hari), Menjumlahkan Penjualan Minggu Sebelumnya Dikurangi Biaya Admin, Lalu Menambah Saldo Merchant.'), { className: 'ce-desc-hide' }) : null,
    h('div', { class: 'ce-toolbar' }, h('div', { class: 'ce-toolbar-search' }, search.root)), list, more.root);
  void load(false);
}

// ---- Rules --------------------------------------------------------------------------------------

function openLevel(level: Level | null, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama Level', required: true, maxlength: 60, value: level?.name ?? '', capitalize: true });
  const orders = numberField('min_orders', 'Minimal Order Per Hari', level?.min_orders ?? 0, 'Isi 0 Jika Tidak Dipakai.');
  const total = numberField('min_delivery_total', 'Minimal Omset Per Hari (Rp)', level?.min_delivery_total ?? 0, 'Cukup Salah Satu Target Tercapai (Order ATAU Omset).');
  const percent = field({ name: 'reward_percent', label: 'Persen Reward Dari Omset', type: 'number', required: true, inputmode: 'decimal', min: 0, max: 100, value: String(level?.reward_percent ?? 0) });
  const status = statusField('status', level?.status ?? 'ACTIVE');
  drawerForm({
    title: level ? 'Ubah Level Reward' : 'Tambah Level Reward', fields: [name, orders, total, percent, status], submitLabel: 'Simpan', successMessage: 'Level Reward Disimpan.',
    about: 'Reward Masuk Otomatis Ke Saldo Driver Pukul 23:59 WIB Jika Targetnya Tercapai. Level Dengan Reward Tertinggi Yang Dipakai.',
    onSubmit: async () => {
      const body = { name: name.value(), min_orders: asNumber(orders), min_delivery_total: asNumber(total), reward_percent: Number(percent.value()), status: status.value() };
      if (level) await put('admin/finance/rules/reward-levels/' + level.id, body); else await post('admin/finance/rules/reward-levels', body);
      onSaved();
    },
  });
}

type FeeCode = 'DAILY_DUES' | 'DAILY_PENALTY' | 'BPJSTK_DAILY' | 'WEEKLY_ABSENCE_PENALTY';
type FeeBody = {
  DAILY_DUES: { amount: number; status: string };
  DAILY_PENALTY: { amount: number; status: string; min_orders: number; min_delivery_total: number };
  BPJSTK_DAILY: { amount: number; status: string; monthly_cap: number };
  WEEKLY_ABSENCE_PENALTY: { amount: number; status: string };
};
const FEE_ROWS: { code: FeeCode; label: string; summary: (fee: Fee) => string }[] = [
  { code: 'DAILY_DUES', label: 'Iuran Operasional', summary: (fee) => rupiah(fee.amount) + ' Per Hari' },
  { code: 'DAILY_PENALTY', label: 'Denda Target Harian', summary: (fee) => rupiah(fee.amount) + '. Order 6+: Bebas; Order 4-5: Bebas Bila Ongkir+Charge Minimal Rp50.000; Order 1-3: Bebas Bila Minimal Rp150.000' },
  { code: 'BPJSTK_DAILY', label: 'BPJS Ketenagakerjaan', summary: (fee) => rupiah(fee.amount) + ' Per Hari, Maksimal ' + rupiah(fee.monthly_cap ?? 28400) + ' Per Bulan' },
  { code: 'WEEKLY_ABSENCE_PENALTY', label: 'Denda Bolos (Absensi Mingguan)', summary: (fee) => rupiah(fee.amount) + ' Per Minggu' },
];

/** The four deduction rules are saved together, so one row's edit is sent with the other three unchanged. */
function feeBody(fees: Fee[]): FeeBody {
  const fee = (code: FeeCode) => fees.find((row) => row.code === code)!;
  return {
    DAILY_DUES: { amount: fee('DAILY_DUES').amount, status: fee('DAILY_DUES').status },
    DAILY_PENALTY: { amount: fee('DAILY_PENALTY').amount, status: fee('DAILY_PENALTY').status, min_orders: fee('DAILY_PENALTY').min_orders ?? 0, min_delivery_total: fee('DAILY_PENALTY').min_delivery_total ?? 0 },
    BPJSTK_DAILY: { amount: fee('BPJSTK_DAILY').amount, status: fee('BPJSTK_DAILY').status, monthly_cap: fee('BPJSTK_DAILY').monthly_cap ?? 28400 },
    WEEKLY_ABSENCE_PENALTY: { amount: fee('WEEKLY_ABSENCE_PENALTY').amount, status: fee('WEEKLY_ABSENCE_PENALTY').status },
  };
}

function openFee(code: FeeCode, fees: Fee[], onSaved: () => void): void {
  const current = fees.find((row) => row.code === code)!;
  const label = FEE_ROWS.find((row) => row.code === code)!.label;
  const status = statusField('status', current.status);
  let fields: Field[]; let apply: (body: FeeBody) => void;
  if (code === 'DAILY_DUES') {
    const amount = numberField('amount', 'Iuran Operasional Per Hari (Rp)', current.amount);
    fields = [amount, status]; apply = (body) => { body.DAILY_DUES = { amount: asNumber(amount), status: status.value() }; };
  } else if (code === 'DAILY_PENALTY') {
    // Target tiers are fixed (Cak Ed, 22 Nov 2026): order 1-3 bebas bila ongkir+charge Rp150.000, 4-5 bila Rp50.000, 6+ bebas.
    const amount = numberField('amount', 'Nominal Denda (Rp)', current.amount, 'Order 6+: Bebas. Order 4-5: Bebas Bila Ongkir+Charge Minimal Rp50.000. Order 1-3: Bebas Bila Ongkir+Charge Minimal Rp150.000.');
    fields = [amount, status]; apply = (body) => { body.DAILY_PENALTY = { amount: asNumber(amount), status: status.value(), min_orders: current.min_orders ?? 0, min_delivery_total: current.min_delivery_total ?? 0 }; };
  } else if (code === 'BPJSTK_DAILY') {
    const amount = numberField('amount', 'Iuran BPJS Ketenagakerjaan Per Hari (Rp)', current.amount, 'Hanya Untuk Driver Yang Terdaftar BPJSTK.');
    const cap = numberField('monthly_cap', 'Target BPJSTK Per Bulan (Rp)', current.monthly_cap ?? 28400, 'Setelah Total Potongan Bulan Ini Mencapai Target, Potongan Berhenti Mulai Hari Berikutnya Sampai Bulan Depan. Potongan Terakhir Hanya Sebesar Sisa Tagihan, Jadi Tidak Ada Kelebihan.');
    fields = [amount, cap, status]; apply = (body) => { body.BPJSTK_DAILY = { amount: asNumber(amount), status: status.value(), monthly_cap: asNumber(cap) }; };
  } else {
    const amount = numberField('amount', 'Nominal Denda Bolos (Rp)', current.amount, 'Driver Dapat 1x OFF BID Gratis Per Minggu (Senin-Sabtu Bebas Syarat; Minggu Boleh Asal Senin-Sabtu Lain ON BID + Minimal 1 Order Selesai). OFF BID Lebih Dari 1x Dalam Seminggu Kena Denda Ini, Flat Per Minggu. Dipotong Otomatis Minggu 23:59 WIB.');
    fields = [amount, status]; apply = (body) => { body.WEEKLY_ABSENCE_PENALTY = { amount: asNumber(amount), status: status.value() }; };
  }
  drawerForm({
    title: 'Ubah ' + label.toLowerCase(), fields, submitLabel: 'Simpan', successMessage: 'Aturan ' + label.toLowerCase() + ' disimpan.',
    onSubmit: async () => { const body = feeBody(fees); apply(body); await put('admin/finance/rules/fees', body); onSaved(); },
  });
}

function rulesTab(host: HTMLElement, canManage: boolean): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(4));
  mount(host, body);

  async function load(): Promise<void> {
    try {
      const { data } = await get<{ fees: Fee[]; reward_levels: Level[] }>('admin/finance/rules');
      const statusBadge = (value: string) => (value === 'ACTIVE' ? badge('Aktif', 'success') : badge('Nonaktif', 'neutral'));
      mount(body,
        card('Potongan Harian (Pukul 23:59 WIB)', h('div', { class: 'ce-stack' },
          h('p', { class: 'ce-muted ce-desc-hide' }, 'Dipotong Dari Saldo Hanya Untuk Driver Yang ON BID Hari Itu. Komisi Order Dipotong Saat Order Selesai Sesuai Persentase Tiap Layanan.'),
          dataTable([{ label: 'Aturan', title: true }, { label: 'Nilai' }, { label: 'Status' }, ...(canManage ? [{ label: 'Aksi', action: true }] : [])],
            FEE_ROWS.map((row) => {
              const fee = data.fees.find((item) => item.code === row.code)!;
              return [h('strong', null, row.label), row.summary(fee), statusBadge(fee.status),
                ...(canManage ? [button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => openFee(row.code, data.fees, () => { void load(); }) })] : [])];
            })))),
        card('Level Reward Harian', data.reward_levels.length
          ? dataTable([{ label: 'Level', title: true }, { label: 'Syarat' }, { label: 'Reward', num: true }, { label: 'Status' }, ...(canManage ? [{ label: 'Aksi', action: true }] : [])],
            data.reward_levels.map((level) => [
              h('strong', null, level.name),
              [level.min_orders ? level.min_orders + ' order' : '', level.min_delivery_total ? rupiah(level.min_delivery_total) : ''].filter(Boolean).join(' atau '),
              level.reward_percent + '% Dari Omset',
              statusBadge(level.status),
              ...(canManage ? [button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => openLevel(level, () => { void load(); }) })] : []),
            ]))
          : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Level Reward.'),
        { action: canManage ? button('Tambah Level', { variant: 'primary', size: 'sm', icon: 'plus', onClick: () => openLevel(null, () => { void load(); }) }) : null }),
        canManage ? null : h('p', { class: 'ce-hint' }, 'Perubahan Aturan Hanya Untuk Admin Keuangan Dan Owner.'));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Aturan Tidak Dapat Dimuat.', () => { void load(); })); }
  }
  void load();
}

// ---- Daily close --------------------------------------------------------------------------------

function closeTab(host: HTMLElement, canRun: boolean): void {
  const list = h('div', { class: 'ce-stack' });
  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const { data } = await get<Run[]>('admin/finance/daily-close');
      if (!data.length) { mount(list, emptyState('history', 'Belum Ada Penutupan', 'Penutupan Berjalan Otomatis Setiap Pukul 23:59 WIB.')); return; }
      mount(list, dataTable([{ label: 'Tanggal', title: true }, { label: 'Pemicu' }, { label: 'Driver', num: true }, { label: 'Iuran', num: true }, { label: 'Denda', num: true }, { label: 'BPJSTK', num: true }, { label: 'Reward', num: true }, { label: 'Status' }],
        data.map((run) => {
          const s = run.summary;
          return [
            h('strong', null, run.business_date),
            run.trigger === 'SCHEDULE' ? 'Otomatis' : 'Manual',
            String(s.drivers_processed ?? 0),
            rupiah(s.dues ?? 0), rupiah(s.penalties ?? 0), rupiah(s.bpjstk ?? 0), rupiah(s.rewards ?? 0),
            run.status === 'COMPLETED' ? badge('Selesai', 'success') : run.status === 'FAILED' ? badge('Gagal', 'danger') : badge('Berjalan', 'info'),
          ] as Child[];
        })));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); }
  }
  const run = button('Jalankan Penutupan Hari Ini Sekarang', { icon: 'refresh', onClick: (_event, target) => {
    void (async () => {
      if (!(await confirmDialog('Jalankan Penutupan Hari Ini', 'Potongan Harian Dan Reward Hari Ini Diposting Sekarang, Lalu Semua Driver ON BID Diubah Menjadi OFF BID. Penutupan Otomatis Pukul 23:59 Tidak Berjalan Lagi Untuk Hari Ini.', 'Jalankan'))) return;
      await withBusy(target, async () => {
        const { data } = await post<{ drivers_processed: number; already_done: boolean }>('admin/finance/daily-close', {});
        toast(data.already_done ? 'Penutupan Hari Ini Sudah Pernah Dijalankan.' : 'Penutupan Selesai Untuk ' + data.drivers_processed + ' driver.', 'success');
        await load();
      }, (error) => toast(friendlyError(error), 'error'));
    })();
  } });

  const weeklyList = h('div', { class: 'ce-stack' });
  async function loadWeekly(): Promise<void> {
    mount(weeklyList, skeleton(3));
    try {
      const { data } = await get<WeeklyRun[]>('admin/finance/weekly-attendance-close');
      if (!data.length) { mount(weeklyList, emptyState('history', 'Belum Ada Penutupan Mingguan', 'Berjalan Otomatis Setiap Minggu Pukul 23:59 WIB.')); return; }
      mount(weeklyList, dataTable([{ label: 'Minggu Mulai', title: true }, { label: 'Pemicu' }, { label: 'Driver Diproses', num: true }, { label: 'Driver Kena Denda', num: true }, { label: 'Total Denda', num: true }, { label: 'Status' }],
        data.map((run) => {
          const s = run.summary;
          return [
            h('strong', null, run.week_start),
            run.trigger === 'SCHEDULE' ? 'Otomatis' : 'Manual',
            String(s.drivers_processed ?? 0), String(s.drivers_fined ?? 0), rupiah(s.penalty_total ?? 0),
            run.status === 'COMPLETED' ? badge('Selesai', 'success') : run.status === 'FAILED' ? badge('Gagal', 'danger') : badge('Berjalan', 'info'),
          ] as Child[];
        })));
    } catch (error) { mount(weeklyList, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void loadWeekly(); })); }
  }
  const runWeekly = button('Jalankan Penutupan Minggu Lalu Sekarang', { icon: 'refresh', onClick: (_event, target) => {
    void (async () => {
      if (!(await confirmDialog('Jalankan Penutupan Mingguan', 'Denda Bolos Untuk Minggu Senin-Minggu Yang Baru Selesai Diposting Sekarang.', 'Jalankan'))) return;
      await withBusy(target, async () => {
        const { data } = await post<{ drivers_fined: number; already_done: boolean }>('admin/finance/weekly-attendance-close', {});
        toast(data.already_done ? 'Penutupan Minggu Ini Sudah Pernah Dijalankan.' : 'Penutupan Selesai, ' + data.drivers_fined + ' Driver Kena Denda Bolos.', 'success');
        await loadWeekly();
      }, (error) => toast(friendlyError(error), 'error'));
    })();
  } });

  mount(host, hubHead('Setiap Pukul 23:59 WIB Sistem Memotong Iuran, Denda, Dan BPJSTK, Menambah Reward, Lalu Mengubah Driver ON BID Menjadi OFF BID.', canRun ? run : null), list,
    sectionHead('Denda Bolos Mingguan', 'Setiap Minggu Pukul 23:59 WIB: Driver Dapat 1x OFF BID Gratis Per Minggu (Senin-Sabtu Bebas Syarat, Minggu Boleh Asal Senin-Sabtu Lain ON BID + Minimal 1 Order Selesai). OFF BID Lebih Dari 1x Kena Denda Flat Per Minggu.', canRun ? runWeekly : null), weeklyList);
  void loadWeekly();
  void load();
}

// ---- Screen -------------------------------------------------------------------------------------

/** The sections of Keuangan as sidebar submenus (ids and labels match the sections below; the smoke test checks that). */
export function financeSectionLinks(app: AppContext): { id: string; label: string; icon: IconName; permission: string }[] {
  const adjust = app.identity.permissions.includes('settlements.adjust');
  return [
    { id: 'summary', label: 'Ringkasan Keuangan', icon: 'gauge', permission: 'settlements.read.all' },
    { id: 'deposits', label: 'Top-up Saldo', icon: 'upload', permission: 'settlements.read.all' }, { id: 'claims', label: 'Klaim Transfer', icon: 'file', permission: 'settlements.read.all' },
    { id: 'refunds', label: 'Refund Resign Driver', icon: 'wallet', permission: 'settlements.read.all' }, { id: 'balances', label: 'Saldo Driver', icon: 'bike', permission: 'settlements.read.all' },
    { id: 'all-entries', label: 'Riwayat Saldo Driver', icon: 'history', permission: 'settlements.read.all' }, { id: 'merchants', label: 'Saldo Merchant', icon: 'shop', permission: 'settlements.read.all' },
    ...(adjust ? [{ id: 'transactions', label: 'Transaksi', icon: 'chart' as IconName, permission: 'settlements.adjust' }] : []),
    { id: 'accounts', label: 'Rekening', icon: 'wallet', permission: 'settlements.read.all' }, { id: 'rules', label: 'Aturan Iuran Dan Reward', icon: 'sliders', permission: 'settlements.read.all' },
    { id: 'close', label: 'Tutup Hari', icon: 'history', permission: 'settlements.read.all' },
  ];
}

/** Transaksi (Owner, 15 Nov 2026): Pengeluaran and Pemasukan are one menu with a switch; an old link to either opens its side. */
let transactionSide: 'expenses' | 'incomes' = 'expenses';
function transactionsTab(panel: HTMLElement, app: AppContext): void {
  let side = transactionSide;
  transactionSide = 'expenses';
  let range: DateRange | null = presetRange('month');
  const stats = h('div', null);
  const switcher = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Jenis Transaksi' });
  const content = h('div', { class: 'ce-stack' });
  let token = 0;
  /** Tiga angka mengikuti periode yang dipilih, sama dengan daftar di bawahnya. */
  const drawStats = async (): Promise<void> => {
    const mine = ++token;
    const query = '?limit=200' + (range ? '&since=' + range.from + '&until=' + range.to : '');
    type Row = { amount: number; voided: boolean };
    const [expenses, incomes] = await Promise.all([get<Row[]>('admin/expenses' + query).then((res) => res.data), get<Row[]>('admin/incomes' + query).then((res) => res.data)]);
    if (mine !== token) return;
    const sum = (rows: Row[]): number => rows.reduce((total, row) => total + (row.voided ? 0 : row.amount), 0);
    const diff = sum(incomes) - sum(expenses);
    mount(stats, miniTiles([{ label: 'Pemasukan', value: rupiah(sum(incomes)) }, { label: 'Pengeluaran', value: rupiah(sum(expenses)) }, { label: 'Selisih', value: (diff < 0 ? '−' : '') + rupiah(Math.abs(diff)), hot: diff < 0 }]),
      expenses.length === 200 || incomes.length === 200 ? h('p', { class: 'ce-hint ce-keep' }, 'Hanya 200 Catatan Terbaru Yang Dihitung. Persempit Rentang Tanggalnya.') : null);
  };
  const refreshStats = (): void => { void drawStats().catch(() => { mount(stats); }); };
  const draw = (): void => {
    mount(switcher, ([['expenses', 'Pengeluaran'], ['incomes', 'Pemasukan']] as const).map(([value, label]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(side === value), onClick: () => { side = value; draw(); } }, label)));
    // Wadah baru tiap kali, supaya jawaban lambat dari periode sebelumnya tidak menimpa daftar yang sekarang.
    const view = h('div', { class: 'ce-stack' });
    mount(content, view);
    const options = { period: range, onChange: refreshStats };
    if (side === 'expenses') renderAdminExpenses(view, app, true, options); else renderAdminIncomes(view, options);
  };
  const period = periodFilter(['today', 'week', 'month'], 'month', (picked) => { range = picked; refreshStats(); draw(); });
  mount(panel, h('div', { class: 'ce-stack' }, period, stats, switcher, content));
  refreshStats();
  draw();
}

export function renderAdminFinance(host: HTMLElement, app: AppContext, initial?: string): void {
  // The hub rewrites an old ?tab=incomes to ?tab=transactions, so remember which side the old link meant.
  if ((routeQuery('tab') ?? initial) === 'incomes') transactionSide = 'incomes';
  const can = (permission: string) => app.identity.permissions.includes(permission);
  const pending = { deposits: 0, claims: 0, low: 0, refunds: 0 };
  /** Kartu mini 3 angka di atas tabel tiap submenu (Cak Ed, 21 Des 2026); tabelnya sendiri tetap dimuat apa adanya di bawahnya. */
  const withStats = (id: string, draw: (panel: HTMLElement) => void | Promise<void>) => async (panel: HTMLElement): Promise<void> => {
    const body = h('div', { class: 'ce-stack' });
    mount(panel, financeMiniStats(id), body);
    await draw(body);
  };
  const sections: HubSection[] = [
    { id: 'summary', label: 'Ringkasan Keuangan', group: 'Ringkasan', icon: 'gauge', render: (panel) => { financeSummary(panel, (id) => { hub?.select(id); }); } },
    { id: 'deposits', label: 'Top-up Saldo', group: 'Verifikasi', icon: 'upload', badge: () => pending.deposits, render: withStats('deposits', (panel) => { depositsTab(panel, can('settlements.verify'), true); }) },
    { id: 'claims', label: 'Klaim Transfer', group: 'Verifikasi', icon: 'file', badge: () => pending.claims, render: withStats('claims', (panel) => { claimsTab(panel, can('settlements.verify')); }) },
    { id: 'refunds', label: 'Refund Resign Driver', group: 'Verifikasi', icon: 'wallet', badge: () => pending.refunds, render: withStats('refunds', (panel) => { refundsTab(panel, can('settlements.verify')); }) },
    { id: 'balances', label: 'Saldo Driver', group: 'Saldo', icon: 'bike', badge: () => pending.low, render: (panel) => { balancesTab(panel, can('settlements.adjust')); } },
    { id: 'all-entries', label: 'Riwayat Saldo Driver', group: 'Saldo', icon: 'history', render: (panel) => { allEntriesTab(panel); } },
    { id: 'merchants', label: 'Saldo Merchant', group: 'Saldo', icon: 'shop', render: withStats('merchants', (panel) => { merchantBalancesTab(panel, can('settlements.adjust')); }) },
    ...(can('settlements.adjust') ? [{ id: 'transactions', label: 'Transaksi', group: 'Transaksi', icon: 'chart' as const, aliases: ['expenses', 'incomes'], render: (panel: HTMLElement) => { transactionsTab(panel, app); } }] : []),
    { id: 'accounts', label: 'Rekening', group: 'Pengelolaan', icon: 'wallet', render: (panel) => { renderAdminAccounts(panel, app, true); } },
    { id: 'rules', label: 'Aturan Iuran Dan Reward', group: 'Pengelolaan', icon: 'sliders', render: (panel) => { rulesTab(panel, can('finance.rules.manage')); } },
    { id: 'close', label: 'Tutup Hari', group: 'Pengelolaan', icon: 'history', render: withStats('close', (panel) => { closeTab(panel, can('settlements.adjust')); }) },
  ];
  let hub: { select: (id: string) => void; refresh: () => void } | null = null;
  const kpis = async (): Promise<HTMLElement | null> => {
    const [{ data }, accounts] = await Promise.all([
      get<{ today?: { omset: number; commission?: number; completed: number }; queues: Record<string, number> }>('admin/dashboard?days=1'),
      get<{ type: 'SALDO' | 'PASS_THROUGH'; balance: number }[]>('admin/accounts').then((res) => res.data).catch(() => []),
    ]);
    pending.deposits = data.queues.deposits ?? 0; pending.claims = data.queues.claims ?? 0; pending.low = data.queues.low_balances ?? 0; pending.refunds = data.queues.refunds ?? 0;
    const saldoKas = accounts.find((account) => account.type === 'SALDO')?.balance ?? null;
    return kpiGrid([
      kpiCard('orange', 'upload', 'Top-up Menunggu', String(pending.deposits), pending.deposits > 0 ? 'Perlu Diverifikasi' : 'Semua Sudah Diverifikasi', () => hub?.select('deposits')),
      kpiCard('purple', 'file', 'Klaim Transfer Menunggu', String(pending.claims), pending.claims > 0 ? 'Perlu Dibayarkan Ke Driver' : 'Tidak Ada Klaim Menunggu', () => hub?.select('claims')),
      kpiCard('skin', 'wallet', 'Refund Resign Menunggu', String(pending.refunds), pending.refunds > 0 ? 'Perlu Diverifikasi' : 'Tidak Ada Pengajuan Menunggu', () => hub?.select('refunds')),
      kpiCard('mint', 'wallet', 'Driver Saldo Minim', String(pending.low), 'Saldo Di Bawah Batas Minimal ON BID', () => hub?.select('balances')),
      kpiCard('skin', 'chart', 'Omset Hari Ini', rupiah(data.today?.omset ?? 0), data.today?.commission === undefined ? (data.today?.completed ?? 0) + ' Order Selesai' : 'Komisi ' + rupiah(data.today.commission), () => { window.location.hash = '/laporan'; }),
      kpiCard('purple', 'wallet', 'Saldo Kas Rekening', saldoKas === null ? '—' : rupiah(saldoKas), 'Realtime Dari Rekening Saldo · Crosscheck Di Rekening', () => hub?.select('accounts')),
    ]);
  };
  hub = renderHub(host, { title: 'Keuangan', titleFollowsSection: true, subtitle: 'Verifikasi Top-up Dan Klaim, Saldo Driver Dan Merchant, Serta Pengelolaan Rekening, Biaya, Dan Penutupan Harian.', sections, ...(initial ? { initial } : {}), kpis, kpiHiddenOn: ['deposits', 'claims', 'refunds', 'balances', 'all-entries', 'merchants', 'transactions', 'accounts', 'rules', 'close'], centered: true, phoneMenu: true, inSidebar: true, liveKpis: ['finance'] });
  host.querySelector('.ce-hub')?.classList.add('ce-hub-six');
}
