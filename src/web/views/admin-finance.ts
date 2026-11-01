import type { AppContext } from '../session.js';
import { get, post, put, type ApiError, type PageInfo } from '../ui/api.js';
import { badge, button, card, confirmDialog, dataTable, emptyState, errorState, field, formDialog, friendlyError, keyValues, openDialog, pageHead, skeleton, toast, withBusy, type Field, type Tone } from '../ui/components.js';
import { h, mount, type Child } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { icon, type IconName } from '../ui/icons.js';
import { dateOnly, dateTime, rupiah } from '../ui/format.js';
import { CLAIM_STATUS, type Claim } from './driver-claims.js';
import { DEPOSIT_STATUS, ENTRY_LABEL, entryRow, signed } from './driver-wallet.js';
import { photoField } from './register.js';
import { pageSize } from '../ui/paging.js';
import { inlineStepUp, isElevated, openStepUpPopup } from './account.js';
import { renderAdminAccounts } from './admin-accounts.js';
import { renderAdminExpenses } from './admin-expenses.js';
import { renderAdminIncomes } from './admin-incomes.js';
import { renderHub, type HubSection } from './admin-hub.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';

type DepositRow = {
  id: string; deposit_number: string; amount: number; status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED'; note: string | null; review_note: string | null; proof_file_id: string | null;
  submitted_at: string; reviewed_at: string | null; driver_id: string; driver_code: string; full_name: string;
};
type BalanceRow = { id: string; driver_code: string; full_name: string; balance: number; bid_status: string };
type LedgerPage = { driver: { id: string; driver_code: string; full_name: string; balance: number }; entries: Parameters<typeof entryRow>[0][] };
type Fee = { code: string; name: string; amount: number; min_orders: number | null; min_delivery_total: number | null; monthly_cap: number | null; status: 'ACTIVE' | 'INACTIVE' };
type Level = { id: string; name: string; min_orders: number; min_delivery_total: number; reward_percent: number; status: 'ACTIVE' | 'INACTIVE' };
type Run = { business_date: string; status: string; trigger: string; summary: { drivers_processed?: number; dues?: number; penalties?: number; bpjstk?: number; rewards?: number; drivers_off_bid?: number; forced_off_active_orders?: number }; finished_at: string | null };
type WeeklyRun = { week_start: string; status: string; trigger: string; summary: { drivers_processed?: number; drivers_fined?: number; penalty_total?: number }; finished_at: string | null };
type MerchantBalanceRow = { id: string; name: string; balance_amount: number };
type MerchantSettlementEntry = { id: string; kind: 'AUTO' | 'MANUAL_ADJUSTMENT'; period_start: string | null; period_end: string | null; order_count: number; gross_sales: number; admin_fee_total: number; net_amount: number; balance_before: number; balance_after: number; note: string | null; created_at: string };
const SETTLEMENT_KIND_LABEL = { AUTO: 'Tagihan mingguan otomatis', MANUAL_ADJUSTMENT: 'Koreksi manual' } as const;

const STATUS_OPTIONS = [{ value: 'ACTIVE', label: 'Aktif' }, { value: 'INACTIVE', label: 'Nonaktif' }] as const;
const numberField = (name: string, label: string, value: number, hint?: string): Field => field({ name, label, type: 'number', required: true, inputmode: 'numeric', min: 0, value: String(value), ...(hint ? { hint } : {}) });
const statusField = (name: string, value: string): Field => { const item = field({ name, label: 'Status', required: true, options: STATUS_OPTIONS }); item.input.value = value; return item; };
const asNumber = (item: Field): number => Number(item.value() || 0);
/** Add and edit forms open as a drawer so the list stays the main thing on the page. */
const drawerForm = (options: Parameters<typeof formDialog>[0]) => formDialog({ ...options, variant: 'drawer' });
/** Shared "load more" button for the paged tables in this module. */
const loadMore = (load: (append: boolean) => Promise<void>): HTMLButtonElement => {
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  return more;
};
const statusTabButtons = <T extends string>(values: readonly T[], labels: Record<T, string>, current: () => T, choose: (value: T) => void, redraw: () => void): HTMLElement[] =>
  values.map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(current() === value), onClick: () => { choose(value); redraw(); } }, labels[value]));

/** Owner, 22 Okt 2026 (poin 6): the verification replaces the approval drawer in place; once it succeeds the same drawer opens again, so the Admin never leaves the screen. */
function verifyThenReopen(reopen: () => void): void {
  document.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach((dialog) => { dialog.close(); });
  if (!appRef) return;
  const verification = openDialog({
    title: 'Verifikasi tambahan', variant: 'drawer',
    body: card('Verifikasi tambahan', inlineStepUp(appRef, () => { verification.close(); reopen(); })),
  });
}

let appRef: AppContext | null = null;
/** The page banner sits behind a drawer, so the drawer itself warns when this approval will be refused for lack of a fresh verification. */
function elevationNotice(reopen: () => void): HTMLElement | null {
  if (!appRef || isElevated(appRef)) return null;
  return h('div', { class: 'ce-inline-notice ce-inline-notice-warning', role: 'status' }, icon('alert', { size: 18 }),
    h('span', null, 'Verifikasi tambahan belum aktif. Verifikasi dulu di sini, lalu Anda kembali ke layar ini untuk menyetujui.'),
    button('Verifikasi sekarang', { icon: 'key', onClick: () => verifyThenReopen(reopen) }));
}

/** A finance approval needs a fresh verification: a toast alone vanishes unseen, so offer the verification right there and return to the same drawer afterwards. */
function reviewFailed(_reopen: () => void): (error: ApiError) => void {
  return (error) => {
    // The shell already opened the verification popup for ELEVATION_REQUIRED; the drawer stays put so the approval can simply be repeated.
    if (error.code === 'ELEVATION_REQUIRED') return;
    toast(friendlyError(error), 'error');
  };
}

// ---- Top-up verification --------------------------------------------------------------------

function openDeposit(row: DepositRow, canVerify: boolean, onDecided: () => void): void {
  const status = DEPOSIT_STATUS[row.status]!;
  const note = field({ name: 'note', label: 'Catatan', multiline: true, maxlength: 300, hint: 'Wajib diisi saat menolak.', capitalize: true });
  const decide = (decision: 'APPROVE' | 'REJECT') => (_event: MouseEvent, target: HTMLButtonElement) => {
    note.setError(null);
    if (decision === 'REJECT' && note.value().length < 3) { note.setError('Tulis alasan penolakan (minimal 3 karakter).'); note.input.focus(); return; }
    void (async () => {
      const ok = await confirmDialog(decision === 'APPROVE' ? 'Verifikasi top-up' : 'Tolak top-up',
        decision === 'APPROVE' ? 'Saldo ' + row.full_name + ' bertambah ' + rupiah(row.amount) + '. Pastikan dana sudah masuk ke rekening.' : 'Top-up ditolak dan saldo tidak berubah.', decision === 'APPROVE' ? 'Verifikasi' : 'Tolak', decision === 'REJECT');
      if (!ok) return;
      await withBusy(target, async () => {
        await post('admin/finance/deposits/' + row.id + '/review', { decision, ...(note.value() ? { note: note.value() } : {}) });
        toast(decision === 'APPROVE' ? 'Top-up terverifikasi. Saldo driver bertambah.' : 'Top-up ditolak.', 'success');
        dialog.close();
        onDecided();
      }, reviewFailed(() => openDeposit(row, canVerify, onDecided)));
    })();
  };
  const dialog = openDialog({
    title: row.deposit_number, variant: 'drawer',
    body: h('div', { class: 'ce-stack' },
      h('div', null, badge(status.label, status.tone)),
      card('Rincian', keyValues([['Driver', row.driver_code + ' · ' + row.full_name], ['Nominal', rupiah(row.amount)], ['Diajukan', dateTime(row.submitted_at)], ['Catatan driver', row.note ?? '—'], ...(row.status === 'PENDING_REVIEW' ? [] : [['Diproses', dateTime(row.reviewed_at)] as const, ['Catatan verifikasi', row.review_note ?? '—'] as const])])),
      card('Bukti transfer', row.proof_file_id ? authImage(row.proof_file_id, 'Bukti transfer ' + row.deposit_number) : h('p', { class: 'ce-muted' }, 'Tidak ada bukti.')),
      row.status === 'PENDING_REVIEW' && canVerify ? card('Keputusan', h('div', { class: 'ce-form' }, elevationNotice(() => openDeposit(row, canVerify, onDecided)), note.root, button('Verifikasi top-up', { variant: 'primary', icon: 'check', onClick: decide('APPROVE') }), button('Tolak', { variant: 'danger', icon: 'cross', onClick: decide('REJECT') }))) : null),
  });
}

function depositsTab(host: HTMLElement, canVerify: boolean): void {
  let status: DepositRow['status'] = 'PENDING_REVIEW';
  let cursor: string | null = null;
  let rows: DepositRow[] = [];
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter top-up' });
  const list = h('div', { class: 'ce-stack' });
  const more = loadMore((append) => load(append));
  const drawTabs = () => mount(tabs, statusTabButtons(['PENDING_REVIEW', 'APPROVED', 'REJECTED'] as const, Object.fromEntries((['PENDING_REVIEW', 'APPROVED', 'REJECTED'] as const).map((value) => [value, DEPOSIT_STATUS[value]!.label])) as Record<DepositRow['status'], string>, () => status, (value) => { status = value; void load(false); }, drawTabs));

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const { data, page } = await get<DepositRow[]>('admin/finance/deposits?status=' + status + '&limit=' + pageSize(15) + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      if (!rows.length) {
        mount(list, emptyState('wallet', 'Tidak ada top-up', status === 'PENDING_REVIEW' ? 'Semua top-up sudah diverifikasi.' : 'Belum ada data pada status ini.'));
      } else {
        mount(list, dataTable([{ label: 'Driver', title: true }, { label: 'No. top-up' }, { label: 'Diajukan' }, { label: 'Nominal', num: true }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('strong', null, row.full_name), row.deposit_number, dateTime(row.submitted_at), rupiah(row.amount),
            button(row.status === 'PENDING_REVIEW' && canVerify ? 'Tinjau' : 'Lihat', { variant: row.status === 'PENDING_REVIEW' && canVerify ? 'primary' : 'secondary', size: 'sm', icon: 'eye', onClick: () => openDeposit(row, canVerify, () => { void load(false); }) }),
          ])));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }
  mount(host, pageHead('Top-up saldo', 'Top-up driver yang menunggu bukti transfer dicek.'), h('div', { class: 'ce-toolbar' }, tabs), list, more);
  drawTabs();
  void load(false);
}

// ---- Transfer claims (Klaim TF) -------------------------------------------------------------

type ClaimRow = Omit<Claim, 'items'> & { items: (Claim['items'][number] & { proof_asset_id: string | null })[]; driver_id: string; driver_code: string; full_name: string; bank_name: string | null; bank_account_number: string | null };

/** Customer paid Cak Ed by transfer; Finance pays the driver and attaches the transfer proof. */
function openClaim(row: ClaimRow, canVerify: boolean, onDecided: () => void): void {
  const status = CLAIM_STATUS[row.status]!;
  const proof = photoField('proof', 'Bukti pembayaran ke driver', { required: true, hint: 'Foto atau tangkapan layar bukti transfer ke rekening driver.' });
  const note = field({ name: 'note', label: 'Catatan', multiline: true, maxlength: 300, hint: 'Wajib diisi saat menolak.', capitalize: true });
  const account = field({ name: 'account_id', label: 'Rekening penerima transfer pelanggan', required: true, options: [], placeholder: 'Memuat rekening…', hint: 'Pilih rekening mana yang benar-benar menerima transfer pelanggan ini, sesuai mutasi bank.' });
  const accountPlaceholder = account.input.querySelector('option[value=""]');
  void get<{ id: string; name: string; type: string; status: string }[]>('admin/accounts').then(({ data }) => {
    const options = data.filter((a) => a.type === 'PASS_THROUGH' && a.status === 'ACTIVE');
    for (const item of options) account.input.append(h('option', { value: item.id }, item.name));
    if (!options.length) {
      // Empty is a real, reachable state (no rekening Klaim TF created yet) — "Memuat rekening…" left as-is here would
      // read as stuck loading forever, which is exactly what the Owner reported (7 Okt 2026).
      if (accountPlaceholder) accountPlaceholder.textContent = 'Belum ada rekening Klaim TF aktif';
      (account.input as HTMLSelectElement).disabled = true;
      account.setError('Tambahkan rekening bertipe "Klaim TF (pass-through)" dulu di Keuangan → Rekening.');
    }
  }, (error: unknown) => {
    if (accountPlaceholder) accountPlaceholder.textContent = 'Rekening gagal dimuat';
    account.setError(error instanceof Error ? error.message : 'Rekening tidak dapat dimuat. Tutup dan buka lagi klaim ini.');
  });
  const decide = (decision: 'PAY' | 'REJECT') => (_event: MouseEvent, target: HTMLButtonElement) => {
    proof.setError(null); note.setError(null); account.setError(null);
    if (decision === 'PAY' && !proof.value()) { proof.setError('Unggah bukti pembayaran.'); return; }
    if (decision === 'PAY' && !account.value()) { account.setError('Pilih rekening penerima.'); return; }
    if (decision === 'REJECT' && note.value().length < 3) { note.setError('Tulis alasan penolakan (minimal 3 karakter).'); note.input.focus(); return; }
    void (async () => {
      const ok = await confirmDialog(decision === 'PAY' ? 'Tandai sudah dibayar' : 'Tolak klaim', decision === 'PAY' ? rupiah(row.total_amount) + ' dibayarkan ke ' + row.full_name + '. Pastikan transfer sudah dilakukan.' : 'Order dikembalikan ke driver dan dapat diklaim ulang.', decision === 'PAY' ? 'Sudah dibayar' : 'Tolak', decision === 'REJECT');
      if (!ok) return;
      await withBusy(target, async () => {
        await post('admin/finance/claims/' + row.id + '/review', { decision, ...(decision === 'PAY' ? { proof: proof.value(), account_id: account.value() } : {}), ...(note.value() ? { note: note.value() } : {}) }, { timeoutMs: 45_000 });
        toast(decision === 'PAY' ? 'Klaim ditandai sudah dibayar.' : 'Klaim ditolak.', 'success');
        dialog.close();
        onDecided();
      }, reviewFailed(() => openClaim(row, canVerify, onDecided)));
    })();
  };
  const dialog = openDialog({
    title: row.claim_number, variant: 'drawer',
    body: h('div', { class: 'ce-stack' },
      h('div', null, badge(status.label, status.tone)),
      row.bank_account_number ? null : h('div', { class: 'ce-inline-notice', role: 'status' }, 'Rekening driver belum diisi. Minta driver melengkapinya lewat Ajukan perubahan data di profil.'),
      card('Tujuan pembayaran', keyValues([['Driver', row.driver_code + ' · ' + row.full_name], ['Bank', row.bank_name ?? '—'], ['Nomor rekening', row.bank_account_number ?? '—'], ['Total dibayar', rupiah(row.total_amount)], ['Diajukan', dateTime(row.submitted_at)]])),
      card('Order (' + row.items.length + ')', dataTable([{ label: 'Kode order', title: true }, { label: 'Nominal', num: true }], row.items.map((item) => [h('strong', null, item.order_code), rupiah(item.amount)]))),
      // The customer's own transfer proof, one per order — this is what Finance checks against the mutasi bank
      // before paying; it was missing entirely until now (Owner, 11 Okt 2026).
      card('Bukti transfer pelanggan', h('div', { class: 'ce-doc-grid' }, row.items.map((item) =>
        item.proof_asset_id ? authImage(item.proof_asset_id, 'Bukti transfer ' + item.order_code) : h('p', { class: 'ce-muted' }, item.order_code + ': bukti transfer tidak ditemukan.')))),
      row.pay_proof_file_id ? card('Bukti pembayaran ke driver', authImage(row.pay_proof_file_id, 'Bukti pembayaran ' + row.claim_number)) : null,
      row.status !== 'SUBMITTED' ? card('Hasil', keyValues([['Diproses', dateTime(row.reviewed_at)], ['Catatan', row.review_note ?? '—']])) : null,
      row.status === 'SUBMITTED' && canVerify ? card('Pembayaran', h('div', { class: 'ce-form' }, elevationNotice(() => openClaim(row, canVerify, onDecided)), account.root, proof.root, note.root, button('Tandai sudah dibayar', { variant: 'primary', icon: 'check', onClick: decide('PAY') }), button('Tolak klaim', { variant: 'danger', icon: 'cross', onClick: decide('REJECT') }))) : null),
  });
}

function claimsTab(host: HTMLElement, canVerify: boolean): void {
  let status: ClaimRow['status'] = 'SUBMITTED';
  let cursor: string | null = null;
  let rows: ClaimRow[] = [];
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter klaim' });
  const list = h('div', { class: 'ce-stack' });
  const more = loadMore((append) => load(append));
  const drawTabs = () => mount(tabs, statusTabButtons(['SUBMITTED', 'PAID_OUT', 'REJECTED'] as const, { SUBMITTED: CLAIM_STATUS.SUBMITTED!.label, PAID_OUT: CLAIM_STATUS.PAID_OUT!.label, REJECTED: CLAIM_STATUS.REJECTED!.label }, () => status, (value) => { status = value; void load(false); }, drawTabs));

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const { data, page } = await get<ClaimRow[]>('admin/finance/claims?status=' + status + '&limit=' + pageSize(15) + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      if (!rows.length) {
        mount(list, emptyState('file', 'Tidak ada klaim', status === 'SUBMITTED' ? 'Semua klaim transfer sudah diproses.' : 'Belum ada data pada status ini.'));
      } else {
        mount(list, dataTable([{ label: 'Driver', title: true }, { label: 'No. klaim' }, { label: 'Order', num: true }, { label: 'Diajukan' }, { label: 'Total', num: true }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('strong', null, row.full_name), row.claim_number, String(row.items.length), dateTime(row.submitted_at), rupiah(row.total_amount),
            button(row.status === 'SUBMITTED' && canVerify ? 'Proses' : 'Lihat', { variant: row.status === 'SUBMITTED' && canVerify ? 'primary' : 'secondary', size: 'sm', icon: 'eye', onClick: () => openClaim(row, canVerify, () => { void load(false); }) }),
          ])));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }
  mount(host, pageHead('Klaim transfer', 'Pembayaran pelanggan lewat transfer yang akan diteruskan ke driver.'), h('div', { class: 'ce-toolbar' }, tabs), list, more);
  drawTabs();
  void load(false);
}

// ---- Refund resign driver (Owner, 12 Okt 2026) -------------------------------------------------

type RefundRow = { id: string; request_number: string; status: 'SUBMITTED' | 'CANCELLED' | 'APPROVED' | 'REJECTED'; amount: number; reason: string | null; submitted_at: string; reviewed_at: string | null; review_note: string | null; pay_proof_file_id: string | null; paid_amount: number | null; driver_id: string; driver_code: string; full_name: string; bank_name: string | null; bank_account_number: string | null };
const REFUND_STATUS: Record<RefundRow['status'], { label: string; tone: Tone }> = { SUBMITTED: { label: 'Menunggu diproses', tone: 'warning' }, CANCELLED: { label: 'Dibatalkan driver', tone: 'neutral' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };

/** Driver resigning asks for their saldo back; approving pays it out AND deactivates the account (Owner, 12 Okt 2026). */
function openRefund(row: RefundRow, canVerify: boolean, onDecided: () => void): void {
  const status = REFUND_STATUS[row.status];
  const proof = photoField('proof', 'Bukti transfer ke rekening driver', { required: true, hint: 'Foto atau tangkapan layar bukti transfer saldo ke rekening driver.' });
  const note = field({ name: 'note', label: 'Catatan', multiline: true, maxlength: 300, hint: 'Wajib diisi saat menolak.', capitalize: true });
  const decide = (decision: 'APPROVE' | 'REJECT') => (_event: MouseEvent, target: HTMLButtonElement) => {
    proof.setError(null); note.setError(null);
    if (decision === 'APPROVE' && !proof.value()) { proof.setError('Unggah bukti transfer.'); return; }
    if (decision === 'REJECT' && note.value().length < 3) { note.setError('Tulis alasan penolakan (minimal 3 karakter).'); note.input.focus(); return; }
    void (async () => {
      const ok = await confirmDialog(decision === 'APPROVE' ? 'Setujui refund dan nonaktifkan akun' : 'Tolak pengajuan',
        decision === 'APPROVE' ? 'Saldo ' + row.full_name + ' dicairkan dan akunnya langsung nonaktif. Pastikan transfer sudah dilakukan.' : 'Driver tetap aktif dan bisa ON BID lagi seperti biasa.',
        decision === 'APPROVE' ? 'Setujui' : 'Tolak', decision === 'REJECT');
      if (!ok) return;
      await withBusy(target, async () => {
        await post('admin/finance/refund-requests/' + row.id + '/review', { decision, ...(decision === 'APPROVE' ? { proof: proof.value() } : {}), ...(note.value() ? { note: note.value() } : {}) }, { timeoutMs: 45_000 });
        toast(decision === 'APPROVE' ? 'Refund disetujui, akun driver dinonaktifkan.' : 'Pengajuan ditolak.', 'success');
        dialog.close();
        onDecided();
      }, reviewFailed(() => openRefund(row, canVerify, onDecided)));
    })();
  };
  const dialog = openDialog({
    title: row.request_number, variant: 'drawer',
    body: h('div', { class: 'ce-stack' },
      h('div', null, badge(status.label, status.tone)),
      row.bank_account_number ? null : h('div', { class: 'ce-inline-notice', role: 'status' }, 'Rekening driver belum diisi. Minta driver melengkapinya lewat Ajukan perubahan data di profil.'),
      card('Driver', keyValues([['Nama', row.driver_code + ' · ' + row.full_name], ['Bank', row.bank_name ?? '—'], ['Nomor rekening', row.bank_account_number ?? '—'], ['Saldo saat diajukan', rupiah(row.amount)], ['Alasan', row.reason ?? '—'], ['Diajukan', dateTime(row.submitted_at)]])),
      row.pay_proof_file_id ? card('Bukti transfer ke driver', [authImage(row.pay_proof_file_id, 'Bukti transfer ' + row.request_number), row.paid_amount !== null ? h('p', null, 'Dibayarkan: ', h('strong', null, rupiah(row.paid_amount))) : null]) : null,
      row.status !== 'SUBMITTED' ? card('Hasil', keyValues([['Diproses', dateTime(row.reviewed_at)], ['Catatan', row.review_note ?? '—']])) : null,
      row.status === 'SUBMITTED' && canVerify ? card('Verifikasi', h('div', { class: 'ce-form' }, elevationNotice(() => openRefund(row, canVerify, onDecided)), proof.root, note.root, button('Setujui dan nonaktifkan akun', { variant: 'primary', icon: 'check', onClick: decide('APPROVE') }), button('Tolak', { variant: 'danger', icon: 'cross', onClick: decide('REJECT') }))) : null),
  });
}

function refundsTab(host: HTMLElement, canVerify: boolean): void {
  let status: RefundRow['status'] = 'SUBMITTED';
  let cursor: string | null = null;
  let rows: RefundRow[] = [];
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter refund resign' });
  const list = h('div', { class: 'ce-stack' });
  const more = loadMore((append) => load(append));
  const drawTabs = () => mount(tabs, statusTabButtons(['SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED'] as const, Object.fromEntries((['SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED'] as const).map((value) => [value, REFUND_STATUS[value].label])) as Record<RefundRow['status'], string>, () => status, (value) => { status = value; void load(false); }, drawTabs));

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const { data, page } = await get<RefundRow[]>('admin/finance/refund-requests?status=' + status + '&limit=' + pageSize(15) + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      if (!rows.length) {
        mount(list, emptyState('wallet', 'Tidak ada pengajuan', status === 'SUBMITTED' ? 'Semua pengajuan refund resign sudah diproses.' : 'Belum ada data pada status ini.'));
      } else {
        mount(list, dataTable([{ label: 'Driver', title: true }, { label: 'No. pengajuan' }, { label: 'Diajukan' }, { label: 'Saldo', num: true }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('strong', null, row.full_name), row.request_number, dateTime(row.submitted_at), rupiah(row.amount),
            button(row.status === 'SUBMITTED' && canVerify ? 'Proses' : 'Lihat', { variant: row.status === 'SUBMITTED' && canVerify ? 'primary' : 'secondary', size: 'sm', icon: 'eye', onClick: () => openRefund(row, canVerify, () => { void load(false); }) }),
          ])));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }
  mount(host, pageHead('Refund resign driver', 'Driver yang resign mengajukan pencairan saldo. Menyetujui langsung menonaktifkan akunnya.'), h('div', { class: 'ce-toolbar' }, tabs), list, more);
  drawTabs();
  void load(false);
}

// ---- Balances ---------------------------------------------------------------------------------

function openLedger(row: BalanceRow, canAdjust: boolean, onChanged: () => void): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(4));
  openDialog({ title: row.driver_code + ' · ' + row.full_name, body, variant: 'drawer' });
  const load = async () => {
    try {
      const { data } = await get<LedgerPage>('admin/finance/drivers/' + row.id + '/ledger?limit=50');
      mount(body,
        card('Saldo saat ini', [h('strong', { class: 'ce-balance-value ce-balance-plain' }, rupiah(data.driver.balance)), canAdjust ? button('Penyesuaian saldo', { icon: 'sliders', onClick: () => openAdjustment(row, () => { void load(); onChanged(); }) }) : null]),
        h('div', { class: 'ce-list' }, data.entries.length ? data.entries.map((entry) => entryRow(entry)) : emptyState('wallet', 'Belum ada mutasi', 'Belum ada transaksi saldo.')));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.')); }
  };
  void load();
}

function openAdjustment(row: BalanceRow, onDone: () => void): void {
  const amount = field({ name: 'amount', label: 'Nominal (Rp)', type: 'number', required: true, inputmode: 'numeric', hint: 'Positif menambah saldo, negatif mengurangi.' });
  const reason = field({ name: 'reason', label: 'Alasan penyesuaian', required: true, multiline: true, maxlength: 300, minlength: 5, capitalize: true });
  const key = crypto.randomUUID();
  drawerForm({
    title: 'Penyesuaian saldo · ' + row.driver_code, fields: [amount, reason], submitLabel: 'Simpan penyesuaian', successMessage: 'Penyesuaian saldo tercatat.',
    intro: 'Koreksi dicatat sebagai mutasi baru dan tidak dapat dihapus. Membutuhkan verifikasi tambahan.',
    onSubmit: async () => { await post('admin/finance/drivers/' + row.id + '/adjustments', { amount: Number(amount.value()), reason: reason.value() }, { idempotencyKey: key }); onDone(); },
  });
}

function balancesTab(host: HTMLElement, canAdjust: boolean): void {
  let cursor: string | null = null;
  let negativeOnly = false;
  let rows: BalanceRow[] = [];
  const search = field({ name: 'q', label: 'Cari nama atau kode driver', type: 'search', placeholder: 'Ketik kata kunci…' });
  const toggle = h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': 'false', onClick: () => { negativeOnly = !negativeOnly; toggle.setAttribute('aria-pressed', String(negativeOnly)); void load(false); } }, 'Saldo minus saja');
  const list = h('div', { class: 'ce-stack' });
  const more = loadMore((append) => load(append));
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void load(false); }, 300); });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const q = search.value();
      const { data, page } = await get<BalanceRow[]>('admin/finance/balances?limit=' + pageSize(15) + (q ? '&q=' + encodeURIComponent(q) : '') + (negativeOnly ? '&negative_only=true' : '') + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      if (!rows.length) {
        mount(list, emptyState('users', 'Driver tidak ditemukan', negativeOnly ? 'Tidak ada driver dengan saldo minus.' : 'Belum ada driver terverifikasi.'));
      } else {
        mount(list, dataTable([{ label: 'Driver', title: true }, { label: 'Kode' }, { label: 'Saldo', num: true }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('div', null, h('strong', null, row.full_name), row.balance < 0 ? h('div', { class: 'ce-badges' }, badge('Saldo minus', 'danger', 'alert')) : null),
            row.driver_code,
            h('strong', { class: row.balance < 0 ? 'ce-money-out' : 'ce-money' }, rupiah(row.balance)),
            button('Mutasi', { size: 'sm', icon: 'history', onClick: () => openLedger(row, canAdjust, () => { void load(false); }) }),
          ])));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }
  mount(host, pageHead('Saldo Driver', 'Saldo prabayar tiap driver. Saldo minim menahan driver dari ON BID.'),
    h('div', { class: 'ce-toolbar' }, h('div', { class: 'ce-toolbar-search' }, search.root), h('div', { class: 'ce-tabs ce-seg' }, toggle)), list, more);
  void load(false);
}

// ---- Riwayat saldo semua driver (Owner, 11 Okt 2026): sebelumnya cuma bisa dilihat satu driver per satu, lewat
// Mutasi di tab Saldo Driver di atas. Ini gabungan semua driver dalam satu feed, dengan filter tanggal. --------
type BalanceEntryRow = { id: string; type: string; amount: number; balance_after: number; business_date: string; description: string; created_at: string; driver_id: string; driver_code: string; full_name: string };

function allEntriesTab(host: HTMLElement): void {
  let cursor: string | null = null;
  let rows: BalanceEntryRow[] = [];
  const from = field({ name: 'date_from', label: 'Dari tanggal', type: 'date' });
  const to = field({ name: 'date_to', label: 'Sampai tanggal', type: 'date' });
  const list = h('div', { class: 'ce-stack' });
  const more = loadMore((append) => load(append));

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; cursor = null; mount(list, skeleton(3)); }
    try {
      const q = (from.value() ? '&date_from=' + from.value() : '') + (to.value() ? '&date_to=' + to.value() : '');
      const { data, page } = await get<BalanceEntryRow[]>('admin/finance/balance-entries?limit=' + pageSize(20) + q + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      if (!rows.length) {
        mount(list, emptyState('wallet', 'Tidak ada mutasi', 'Tidak ada transaksi saldo driver pada periode ini.'));
      } else {
        mount(list, dataTable([{ label: 'Driver', title: true }, { label: 'Jenis' }, { label: 'Tanggal' }, { label: 'Nominal', num: true }, { label: 'Saldo setelah', num: true }],
          rows.map((row) => [
            h('div', null, h('strong', null, row.full_name), h('small', { class: 'ce-muted' }, ' ' + row.driver_code)),
            h('span', { title: row.description }, ENTRY_LABEL[row.type] ?? row.type),
            dateOnly(row.business_date),
            h('strong', { class: row.amount >= 0 ? 'ce-money-in' : 'ce-money-out' }, signed(row.amount)),
            rupiah(row.balance_after),
          ])));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }
  mount(host, pageHead('Riwayat Saldo Driver', 'Setiap transaksi saldo semua driver dalam satu tempat — top-up, komisi, iuran, denda, reward, penyesuaian, dan klaim transfer.'),
    h('div', { class: 'ce-toolbar' }, h('div', { class: 'ce-two' }, from.root, to.root),
      button('Terapkan', { variant: 'primary', icon: 'check', onClick: () => void load(false) }),
      button('Hapus filter', { variant: 'ghost', onClick: () => { from.input.value = ''; to.input.value = ''; void load(false); } })),
    list, more);
  void load(false);
}

// ---- Merchant balances and weekly settlement (Owner decision, 27 Sep 2026) -----------------------

function openMerchantAdjustment(row: MerchantBalanceRow, onDone: () => void): void {
  const amount = field({ name: 'amount', label: 'Nominal (Rp)', type: 'number', required: true, inputmode: 'numeric', hint: 'Positif menambah saldo, negatif mengurangi. Saldo tidak boleh minus lebih dari Rp50.000.' });
  const note = field({ name: 'note', label: 'Alasan koreksi', required: true, multiline: true, maxlength: 300, minlength: 5, capitalize: true });
  const key = crypto.randomUUID();
  drawerForm({
    title: 'Koreksi saldo · ' + row.name, fields: [amount, note], submitLabel: 'Simpan koreksi', successMessage: 'Koreksi saldo tercatat.',
    intro: 'Koreksi dicatat sebagai riwayat baru dan tidak dapat dihapus. Membutuhkan verifikasi tambahan.',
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
        card('Saldo saat ini', [h('strong', { class: 'ce-balance-value ce-balance-plain' }, rupiah(row.balance_amount)), canAdjust ? button('Koreksi saldo', { icon: 'sliders', onClick: () => openMerchantAdjustment(row, () => { void load(); onChanged(); }) }) : null]),
        h('div', { class: 'ce-list' }, data.length ? data.map((entry) => h('article', { class: 'ce-list-item' },
          h('div', null, h('strong', null, SETTLEMENT_KIND_LABEL[entry.kind]), h('small', null, entry.period_start && entry.period_end ? dateTime(entry.period_start) + ' – ' + dateTime(entry.period_end) : (entry.note ?? '—')), h('small', null, dateTime(entry.created_at))),
          h('strong', { class: entry.net_amount < 0 ? 'ce-money-out' : 'ce-money' }, (entry.net_amount >= 0 ? '+ ' : '− ') + rupiah(Math.abs(entry.net_amount))))) : emptyState('wallet', 'Belum ada riwayat', 'Belum ada tagihan atau koreksi untuk Merchant ini.')));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.')); }
  };
  void load();
}

function merchantBalancesTab(host: HTMLElement, canAdjust: boolean): void {
  let cursor: string | null = null;
  let rows: MerchantBalanceRow[] = [];
  const search = field({ name: 'q', label: 'Cari nama usaha', type: 'search', placeholder: 'Ketik kata kunci…' });
  const list = h('div', { class: 'ce-stack' });
  const more = loadMore((append) => load(append));
  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void load(false); }, 300); });

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const q = search.value();
      const { data, page } = await get<MerchantBalanceRow[]>('admin/finance/merchants?limit=' + pageSize(15) + (q ? '&q=' + encodeURIComponent(q) : '') + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      if (!rows.length) {
        mount(list, emptyState('users', 'Merchant tidak ditemukan', 'Belum ada Merchant dengan tagihan.'));
      } else {
        mount(list, dataTable([{ label: 'Merchant', title: true }, { label: 'Saldo', num: true }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('div', null, h('strong', null, row.name), row.balance_amount < 0 ? h('div', { class: 'ce-badges' }, badge('Saldo minus', 'danger', 'alert')) : null),
            h('strong', { class: row.balance_amount < 0 ? 'ce-money-out' : 'ce-money' }, rupiah(row.balance_amount)),
            button('Riwayat', { size: 'sm', icon: 'history', onClick: () => openMerchantLedger(row, canAdjust, () => { void load(false); }) }),
          ])));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }

  const runNow = button('Jalankan tagihan minggu lalu sekarang', { icon: 'refresh', onClick: (_event, target) => {
    void (async () => {
      if (!(await confirmDialog('Jalankan tagihan mingguan', 'Tagihan minggu yang baru saja berakhir diposting sekarang untuk setiap Merchant dengan order selesai pada minggu itu. Sudah berjalan otomatis setiap minggu — ini hanya untuk memicu lebih awal atau menyusulkan yang terlewat.', 'Jalankan'))) return;
      await withBusy(target, async () => {
        const { data } = await post<{ merchants_processed: number }>('admin/finance/merchant-settlement', {});
        toast(data.merchants_processed + ' Merchant diproses.', 'success');
        await load(false);
      }, (error) => toast(friendlyError(error), 'error'));
    })();
  } });
  mount(host,
    pageHead('Saldo Merchant', 'Saldo dan tagihan mingguan tiap Merchant.', canAdjust ? runNow : null),
    canAdjust ? card('Tagihan mingguan', h('p', { class: 'ce-muted' }, 'Berjalan otomatis setiap minggu (Senin dini hari), menjumlahkan penjualan minggu sebelumnya dikurangi biaya admin, lalu menambah saldo Merchant.')) : null,
    h('div', { class: 'ce-toolbar' }, h('div', { class: 'ce-toolbar-search' }, search.root)), list, more);
  void load(false);
}

// ---- Rules --------------------------------------------------------------------------------------

function openLevel(level: Level | null, onSaved: () => void): void {
  const name = field({ name: 'name', label: 'Nama level', required: true, maxlength: 60, value: level?.name ?? '', capitalize: true });
  const orders = numberField('min_orders', 'Minimal order per hari', level?.min_orders ?? 0, 'Isi 0 jika tidak dipakai.');
  const total = numberField('min_delivery_total', 'Minimal omset per hari (Rp)', level?.min_delivery_total ?? 0, 'Cukup salah satu target tercapai (order ATAU omset).');
  const percent = field({ name: 'reward_percent', label: 'Persen reward dari omset', type: 'number', required: true, inputmode: 'decimal', min: 0, max: 100, value: String(level?.reward_percent ?? 0) });
  const status = statusField('status', level?.status ?? 'ACTIVE');
  drawerForm({
    title: level ? 'Ubah level reward' : 'Tambah level reward', fields: [name, orders, total, percent, status], submitLabel: 'Simpan', successMessage: 'Level reward disimpan.',
    intro: 'Reward masuk otomatis ke saldo driver pukul 23:59 WIB jika targetnya tercapai. Level dengan reward tertinggi yang dipakai.',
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
  { code: 'DAILY_DUES', label: 'Iuran operasional', summary: (fee) => rupiah(fee.amount) + ' per hari' },
  { code: 'DAILY_PENALTY', label: 'Denda target harian', summary: (fee) => rupiah(fee.amount) + ' bila order di bawah ' + (fee.min_orders ?? 0) + ' DAN omset di bawah ' + rupiah(fee.min_delivery_total ?? 0) },
  { code: 'BPJSTK_DAILY', label: 'BPJS Ketenagakerjaan', summary: (fee) => rupiah(fee.amount) + ' per hari, maksimal ' + rupiah(fee.monthly_cap ?? 28400) + ' per bulan' },
  { code: 'WEEKLY_ABSENCE_PENALTY', label: 'Denda Bolos (absensi mingguan)', summary: (fee) => rupiah(fee.amount) + ' per minggu' },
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
    const amount = numberField('amount', 'Iuran operasional per hari (Rp)', current.amount);
    fields = [amount, status]; apply = (body) => { body.DAILY_DUES = { amount: asNumber(amount), status: status.value() }; };
  } else if (code === 'DAILY_PENALTY') {
    const amount = numberField('amount', 'Nominal denda (Rp)', current.amount); const orders = numberField('min_orders', 'Target minimal order', current.min_orders ?? 0);
    const total = numberField('min_delivery_total', 'Target minimal omset (Rp)', current.min_delivery_total ?? 0, 'Denda hanya jika order DAN omset sama-sama di bawah target.');
    fields = [amount, status, orders, total]; apply = (body) => { body.DAILY_PENALTY = { amount: asNumber(amount), status: status.value(), min_orders: asNumber(orders), min_delivery_total: asNumber(total) }; };
  } else if (code === 'BPJSTK_DAILY') {
    const amount = numberField('amount', 'Iuran BPJS Ketenagakerjaan per hari (Rp)', current.amount, 'Hanya untuk driver yang terdaftar BPJSTK.');
    const cap = numberField('monthly_cap', 'Target BPJSTK per bulan (Rp)', current.monthly_cap ?? 28400, 'Setelah total potongan bulan ini mencapai target, potongan harian berhenti otomatis sampai bulan berikutnya.');
    fields = [amount, cap, status]; apply = (body) => { body.BPJSTK_DAILY = { amount: asNumber(amount), status: status.value(), monthly_cap: asNumber(cap) }; };
  } else {
    const amount = numberField('amount', 'Nominal Denda Bolos (Rp)', current.amount, 'Driver dapat 1x OFF BID gratis per minggu (Senin-Sabtu bebas syarat; Minggu boleh asal Senin-Sabtu lain ON BID + minimal 1 order selesai). OFF BID lebih dari 1x dalam seminggu kena denda ini, flat per minggu. Dipotong otomatis Minggu 23:59 WIB.');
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
        card('Potongan harian (pukul 23:59 WIB)', h('div', { class: 'ce-stack' },
          h('p', { class: 'ce-muted' }, 'Dipotong dari saldo hanya untuk driver yang ON BID hari itu. Komisi order dipotong saat order selesai sesuai persentase tiap layanan.'),
          dataTable([{ label: 'Aturan', title: true }, { label: 'Nilai' }, { label: 'Status' }, ...(canManage ? [{ label: 'Aksi', action: true }] : [])],
            FEE_ROWS.map((row) => {
              const fee = data.fees.find((item) => item.code === row.code)!;
              return [h('strong', null, row.label), row.summary(fee), statusBadge(fee.status),
                ...(canManage ? [button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => openFee(row.code, data.fees, () => { void load(); }) })] : [])];
            })))),
        card('Level reward harian', data.reward_levels.length
          ? dataTable([{ label: 'Level', title: true }, { label: 'Syarat' }, { label: 'Reward', num: true }, { label: 'Status' }, ...(canManage ? [{ label: 'Aksi', action: true }] : [])],
            data.reward_levels.map((level) => [
              h('strong', null, level.name),
              [level.min_orders ? level.min_orders + ' order' : '', level.min_delivery_total ? rupiah(level.min_delivery_total) : ''].filter(Boolean).join(' atau '),
              level.reward_percent + '% dari omset',
              statusBadge(level.status),
              ...(canManage ? [button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => openLevel(level, () => { void load(); }) })] : []),
            ]))
          : h('p', { class: 'ce-muted' }, 'Belum ada level reward.'),
        { action: canManage ? button('Tambah level', { variant: 'primary', size: 'sm', icon: 'plus', onClick: () => openLevel(null, () => { void load(); }) }) : null }),
        canManage ? null : h('p', { class: 'ce-hint' }, 'Perubahan aturan hanya untuk Admin Keuangan dan Owner.'));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Aturan tidak dapat dimuat.', () => { void load(); })); }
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
      if (!data.length) { mount(list, emptyState('history', 'Belum ada penutupan', 'Penutupan berjalan otomatis setiap pukul 23:59 WIB.')); return; }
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
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(); })); }
  }
  const run = button('Jalankan penutupan hari ini sekarang', { icon: 'refresh', onClick: (_event, target) => {
    void (async () => {
      if (!(await confirmDialog('Jalankan penutupan hari ini', 'Potongan harian dan reward hari ini diposting sekarang, lalu semua driver ON BID diubah menjadi OFF BID. Penutupan otomatis pukul 23:59 tidak berjalan lagi untuk hari ini.', 'Jalankan'))) return;
      await withBusy(target, async () => {
        const { data } = await post<{ drivers_processed: number; already_done: boolean }>('admin/finance/daily-close', {});
        toast(data.already_done ? 'Penutupan hari ini sudah pernah dijalankan.' : 'Penutupan selesai untuk ' + data.drivers_processed + ' driver.', 'success');
        await load();
      }, (error) => toast(friendlyError(error), 'error'));
    })();
  } });

  const weeklyList = h('div', { class: 'ce-stack' });
  async function loadWeekly(): Promise<void> {
    mount(weeklyList, skeleton(3));
    try {
      const { data } = await get<WeeklyRun[]>('admin/finance/weekly-attendance-close');
      if (!data.length) { mount(weeklyList, emptyState('history', 'Belum ada penutupan mingguan', 'Berjalan otomatis setiap Minggu pukul 23:59 WIB.')); return; }
      mount(weeklyList, dataTable([{ label: 'Minggu mulai', title: true }, { label: 'Pemicu' }, { label: 'Driver diproses', num: true }, { label: 'Driver kena denda', num: true }, { label: 'Total denda', num: true }, { label: 'Status' }],
        data.map((run) => {
          const s = run.summary;
          return [
            h('strong', null, run.week_start),
            run.trigger === 'SCHEDULE' ? 'Otomatis' : 'Manual',
            String(s.drivers_processed ?? 0), String(s.drivers_fined ?? 0), rupiah(s.penalty_total ?? 0),
            run.status === 'COMPLETED' ? badge('Selesai', 'success') : run.status === 'FAILED' ? badge('Gagal', 'danger') : badge('Berjalan', 'info'),
          ] as Child[];
        })));
    } catch (error) { mount(weeklyList, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void loadWeekly(); })); }
  }
  const runWeekly = button('Jalankan penutupan minggu lalu sekarang', { icon: 'refresh', onClick: (_event, target) => {
    void (async () => {
      if (!(await confirmDialog('Jalankan penutupan mingguan', 'Denda Bolos untuk minggu Senin-Minggu yang baru selesai diposting sekarang.', 'Jalankan'))) return;
      await withBusy(target, async () => {
        const { data } = await post<{ drivers_fined: number; already_done: boolean }>('admin/finance/weekly-attendance-close', {});
        toast(data.already_done ? 'Penutupan minggu ini sudah pernah dijalankan.' : 'Penutupan selesai, ' + data.drivers_fined + ' driver kena Denda Bolos.', 'success');
        await loadWeekly();
      }, (error) => toast(friendlyError(error), 'error'));
    })();
  } });

  mount(host, pageHead('Tutup hari', 'Setiap pukul 23:59 WIB sistem memotong iuran, denda, dan BPJSTK, menambah reward, lalu mengubah driver ON BID menjadi OFF BID.', canRun ? run : null), list,
    pageHead('Denda Bolos mingguan', 'Setiap Minggu pukul 23:59 WIB: driver dapat 1x OFF BID gratis per minggu (Senin-Sabtu bebas syarat, Minggu boleh asal Senin-Sabtu lain ON BID + minimal 1 order selesai). OFF BID lebih dari 1x kena denda flat per minggu.', canRun ? runWeekly : null), weeklyList);
  void loadWeekly();
  void load();
}

// ---- Screen -------------------------------------------------------------------------------------

/** The sections of Verifikasi & Saldo as sidebar submenus (ids and labels match the sections below; the smoke test checks that). */
export function financeSectionLinks(app: AppContext): { id: string; label: string; icon: IconName; permission: string }[] {
  const adjust = app.identity.permissions.includes('settlements.adjust');
  return [
    { id: 'deposits', label: 'Top-up saldo', icon: 'upload', permission: 'settlements.read.all' }, { id: 'claims', label: 'Klaim transfer', icon: 'file', permission: 'settlements.read.all' },
    { id: 'refunds', label: 'Refund resign driver', icon: 'wallet', permission: 'settlements.read.all' }, { id: 'balances', label: 'Saldo Driver', icon: 'bike', permission: 'settlements.read.all' },
    { id: 'all-entries', label: 'Riwayat Saldo Driver', icon: 'history', permission: 'settlements.read.all' }, { id: 'merchants', label: 'Saldo Merchant', icon: 'shop', permission: 'settlements.read.all' },
    ...(adjust ? [{ id: 'expenses', label: 'Pengeluaran', icon: 'chart' as IconName, permission: 'settlements.adjust' }, { id: 'incomes', label: 'Pemasukan', icon: 'upload' as IconName, permission: 'settlements.adjust' }] : []),
    { id: 'accounts', label: 'Rekening', icon: 'wallet', permission: 'settlements.read.all' }, { id: 'rules', label: 'Aturan iuran dan reward', icon: 'sliders', permission: 'settlements.read.all' },
    { id: 'close', label: 'Tutup hari', icon: 'history', permission: 'settlements.read.all' },
  ];
}

export function renderAdminFinance(host: HTMLElement, app: AppContext, initial?: string): void {
  appRef = app;
  const can = (permission: string) => app.identity.permissions.includes(permission);
  const pending = { deposits: 0, claims: 0, low: 0, refunds: 0 };
  const sections: HubSection[] = [
    { id: 'deposits', label: 'Top-up saldo', group: 'Verifikasi', icon: 'upload', badge: () => pending.deposits, render: (panel) => { depositsTab(panel, can('settlements.verify')); } },
    { id: 'claims', label: 'Klaim transfer', group: 'Verifikasi', icon: 'file', badge: () => pending.claims, render: (panel) => { claimsTab(panel, can('settlements.verify')); } },
    { id: 'refunds', label: 'Refund resign driver', group: 'Verifikasi', icon: 'wallet', badge: () => pending.refunds, render: (panel) => { refundsTab(panel, can('settlements.verify')); } },
    { id: 'balances', label: 'Saldo Driver', group: 'Saldo', icon: 'bike', badge: () => pending.low, render: (panel) => { balancesTab(panel, can('settlements.adjust')); } },
    { id: 'all-entries', label: 'Riwayat Saldo Driver', group: 'Saldo', icon: 'history', render: (panel) => { allEntriesTab(panel); } },
    { id: 'merchants', label: 'Saldo Merchant', group: 'Saldo', icon: 'shop', render: (panel) => { merchantBalancesTab(panel, can('settlements.adjust')); } },
    ...(can('settlements.adjust') ? [{ id: 'expenses', label: 'Pengeluaran', group: 'Transaksi', icon: 'chart' as const, render: (panel: HTMLElement) => { renderAdminExpenses(panel, app, true); } }, { id: 'incomes', label: 'Pemasukan', group: 'Transaksi', icon: 'upload' as const, render: (panel: HTMLElement) => { renderAdminIncomes(panel); } }] : []),
    { id: 'accounts', label: 'Rekening', group: 'Pengelolaan', icon: 'wallet', render: (panel) => { renderAdminAccounts(panel, app, true); } },
    { id: 'rules', label: 'Aturan iuran dan reward', group: 'Pengelolaan', icon: 'sliders', render: (panel) => { rulesTab(panel, can('finance.rules.manage')); } },
    { id: 'close', label: 'Tutup hari', group: 'Pengelolaan', icon: 'history', render: (panel) => { closeTab(panel, can('settlements.adjust')); } },
  ];
  let hub: { select: (id: string) => void; refresh: () => void } | null = null;
  const kpis = async (): Promise<HTMLElement | null> => {
    const [{ data }, accounts] = await Promise.all([
      get<{ today?: { omset: number; commission?: number; completed: number }; queues: Record<string, number> }>('admin/dashboard?days=1'),
      get<{ type: 'SALDO' | 'PASS_THROUGH'; balance: number }[]>('admin/accounts').then((res) => res.data).catch(() => []),
    ]);
    pending.deposits = data.queues.deposits ?? 0; pending.claims = data.queues.claims ?? 0; pending.low = data.queues.low_balances ?? 0; pending.refunds = data.queues.refunds ?? 0;
    const saldoKas = accounts.find((account) => account.type === 'SALDO')?.balance ?? null;
    const grid = kpiGrid([
      kpiCard('orange', 'upload', 'Top-up menunggu', String(pending.deposits), pending.deposits > 0 ? 'Perlu diverifikasi' : 'Semua sudah diverifikasi', () => hub?.select('deposits')),
      kpiCard('purple', 'file', 'Klaim transfer menunggu', String(pending.claims), pending.claims > 0 ? 'Perlu dibayarkan ke driver' : 'Tidak ada klaim menunggu', () => hub?.select('claims')),
      kpiCard('skin', 'wallet', 'Refund resign menunggu', String(pending.refunds), pending.refunds > 0 ? 'Perlu diverifikasi' : 'Tidak ada pengajuan menunggu', () => hub?.select('refunds')),
      kpiCard('mint', 'wallet', 'Driver saldo minim', String(pending.low), 'Saldo Rp7.000 atau kurang', () => hub?.select('balances')),
      kpiCard('skin', 'chart', 'Omset hari ini', rupiah(data.today?.omset ?? 0), data.today?.commission === undefined ? (data.today?.completed ?? 0) + ' order selesai' : 'Komisi ' + rupiah(data.today.commission), () => { window.location.hash = '/laporan'; }),
      kpiCard('purple', 'wallet', 'Saldo kas rekening', saldoKas === null ? '—' : rupiah(saldoKas), 'Realtime dari rekening Saldo · crosscheck di Rekening', () => hub?.select('accounts')),
    ]);
    // Approving top-ups, claims and refunds and correcting balances need a fresh verification; say so before the first attempt is refused.
    const needsElevation = (can('settlements.verify') || can('settlements.adjust')) && !isElevated(app);
    return needsElevation
      ? h('div', { class: 'ce-stack' },
        h('div', { class: 'ce-inline-notice ce-inline-notice-warning', role: 'status' }, icon('alert', { size: 18 }),
          h('span', null, 'Verifikasi tambahan belum aktif. Verifikasi dulu agar bisa menyetujui top-up, klaim, refund, dan koreksi saldo.'),
          button('Verifikasi sekarang', { icon: 'key', onClick: () => { openStepUpPopup(app, () => { hub?.refresh(); }); } })),
        grid)
      : grid;
  };
  hub = renderHub(host, { title: 'Verifikasi & Saldo', subtitle: 'Verifikasi top-up dan klaim, saldo driver dan merchant, serta pengelolaan rekening, biaya, dan penutupan harian.', sections, ...(initial ? { initial } : {}), kpis, phoneMenu: { path: '/menu/keuangan', label: 'Keuangan' }, inSidebar: true });
}
