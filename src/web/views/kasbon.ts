import type { AppContext } from '../session.js';
import { get, post, put } from '../ui/api.js';
import { getCached, storedNote } from '../ui/offline-cache.js';
import { backHead, badge, button, card, emptyState, errorState, field, formDialog, keyValues, openDialog, pageHead, progressBar, skeleton, toast, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateOnly, rupiah } from '../ui/format.js';
import { liveRefresh } from '../ui/realtime.js';
import { photoField } from './register.js';

/** Kasbon (Cak Ed, 23 Des 2026): the driver page (Saldo > Kasbon) and the admin page for staff and driver kasbon. */
type Method = 'DAILY' | 'WEEKLY';
type Status = 'REQUESTED' | 'VERIFIED' | 'ACTIVE' | 'PAID' | 'REJECTED' | 'CANCELLED';
type DriverKasbon = {
  id: string; kasbon_number: string; driver_id: string; requested_amount: number; amount: number; reason: string; method: Method; installment_amount: number; due_date: string | null;
  status: Status; repaid_amount: number; remaining: number; was_late: boolean; verify_note: string | null; review_note: string | null; disbursed_date: string | null; proof_file_id: string | null;
  driver_code?: string; full_name?: string; balance?: number; bank_name?: string | null; bank_account?: string | null;
  checks?: { key: string; label: string; ok: boolean }[]; tier?: number; limit?: number; daily_income?: number; max_daily_installment?: number;
};
type OwnDriver = { visible: boolean; eligible: boolean; limit: number; tier: number; min_amount: number; balance: number; open: DriverKasbon | null; items: DriverKasbon[] };
type DriverList = { items: DriverKasbon[]; outstanding: number; can_verify: boolean; can_approve: boolean; is_owner: boolean };
type StaffKasbon = { id: string; kasbon_number: string; amount: number; reason: string; status: Status; remaining: number; due_date: string; review_note: string | null; proof_file_id: string | null; display_name?: string };
type OwnStaff = { period_month: string; accrued: number; limit: number; used: number; available: number; pay_date: string; percent: number; items: StaffKasbon[] };
type Rules = { min_tenure_months: number; min_on_bid_days: number; min_orders: number; min_rating: number; min_rating_count: number; violation_months: number; tiers: number[]; max_installment_percent: number; late_wait_days: number };
type Settings = { rules: Rules; drivers: { driver_id: string; driver_code: string; full_name: string; eligible: boolean; access: 'ALLOW' | 'BLOCK' | 'RULES'; limit: number; unmet: string[] }[] };

const STATUS: Record<Status, { label: string; tone: Tone }> = {
  REQUESTED: { label: 'Menunggu Verifikasi', tone: 'warning' }, VERIFIED: { label: 'Menunggu Admin Keuangan', tone: 'info' }, ACTIVE: { label: 'Berjalan', tone: 'info' },
  PAID: { label: 'Lunas', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' }, CANCELLED: { label: 'Dibatalkan', tone: 'neutral' },
};
const METHODS = [{ value: 'DAILY', label: 'Harian' }, { value: 'WEEKLY', label: 'Mingguan' }];
const perLabel = (method: Method): string => (method === 'DAILY' ? ' Per Hari' : ' Per Minggu');
const day = (value: string): string => dateOnly(value + 'T12:00:00+07:00');
const fail = (host: HTMLElement, error: unknown, retry: () => void): void => { mount(host, errorState(error instanceof Error ? error.message : 'Kasbon Tidak Dapat Dimuat.', retry)); };
const amountField = (name: string, label: string, value: number, extra: { hint?: string } = {}) => field({ name, label, type: 'number', inputmode: 'numeric', required: true, value: String(value || ''), money: true, ...extra });

function addDays(days: number): string {
  return new Date(Date.now() + 7 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

/** Wallet card, shown only to a driver who qualifies or already has a kasbon. */
export function kasbonEntry(onOpen: () => void): HTMLElement {
  const host = h('div', { class: 'ce-stack ce-dw-slot' });
  void getCached<OwnDriver>('driver/kasbon').then(({ data }) => {
    if (!data.visible) return;
    const open = data.open;
    mount(host, card('Kasbon', [
      h('div', null, open?.status === 'ACTIVE' ? 'Sisa Kasbon ' + rupiah(open.remaining) : open ? 'Pengajuan ' + rupiah(open.requested_amount) + ' Sedang Diproses' : data.eligible ? 'Anda Bisa Kasbon Sampai ' + rupiah(data.limit) : 'Lihat Riwayat Kasbon'),
      open?.status === 'ACTIVE' ? payProgress(open) : null,
      button('Buka Kasbon', { icon: 'wallet', variant: 'secondary', full: true, onClick: onOpen }),
    ]));
  }, () => undefined);
  return host;
}

/** How far a paid-out kasbon has been repaid (Cak Ed, 27 Des 2026). */
function payProgress(item: DriverKasbon): HTMLElement {
  const percent = item.amount ? Math.floor((item.repaid_amount / item.amount) * 100) : 0;
  return h('div', { class: 'ce-kasbon-progress' },
    progressBar(percent, 'Pembayaran Kasbon ' + percent + '%'),
    h('small', null, 'Terbayar ' + rupiah(item.repaid_amount) + ' Dari ' + rupiah(item.amount) + ' (' + percent + '%)'));
}

export function renderDriverKasbon(host: HTMLElement, onBack: () => void): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  const load = async (): Promise<void> => {
    try {
      const { data, fromCache } = await getCached<OwnDriver>('driver/kasbon');
      mount(body, storedNote(fromCache), ownDriverParts(data, () => void load()));
    } catch (error) { fail(body, error, () => void load()); }
  };
  mount(host, h('section', { class: 'ce-page ce-stack' }, backHead('Kasbon', onBack), body));
  void load();
  liveRefresh(body, ['wallet', 'review'], load, 60_000);
}

function ownDriverParts(data: OwnDriver, reload: () => void): HTMLElement[] {
  const open = data.open;
  const parts: HTMLElement[] = [];
  if (!open && data.eligible) {
    parts.push(card('Ajukan Kasbon', [
      keyValues([['Batas Anda', rupiah(data.limit)], ['Tahap', String(data.tier)]]),
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Diverifikasi HRD Lalu Disetujui Admin Keuangan. Cicilan Dipotong Dari Saldo Pukul 23:59.'),
      button('Ajukan Kasbon', { icon: 'plus', variant: 'primary', full: true, onClick: () => openRequest(data, reload) }),
    ]));
  }
  if (open) {
    const cancel = open.status !== 'ACTIVE' ? button('Batalkan Pengajuan', { variant: 'ghost', icon: 'x', full: true, onClick: () => {
      void post('driver/kasbon/' + open.id + '/cancel', {}).then(() => { toast('Pengajuan Dibatalkan.', 'success'); reload(); }, (error: unknown) => toast(error instanceof Error ? error.message : 'Belum Tersimpan.', 'error'));
    } }) : null;
    const pay = open.status === 'ACTIVE' ? button('Bayar Dari Saldo', { variant: 'primary', icon: 'wallet', full: true, onClick: () => openPay(open, data.balance, reload) }) : null;
    parts.push(card('Kasbon Berjalan', [driverRow(open), pay ?? cancel!]));
  }
  if (!open && !data.eligible) parts.push(emptyState('wallet', 'Belum Bisa Kasbon', 'Syarat Kasbon Belum Terpenuhi.'));
  const past = data.items.filter((item) => item.id !== open?.id);
  if (past.length) parts.push(card('Riwayat Kasbon', past.map((item) => driverRow(item))));
  return parts;
}

function driverRow(item: DriverKasbon, actions: (HTMLElement | null)[] = [], showDriver = false): HTMLElement {
  const amount = item.amount || item.requested_amount;
  return h('article', { class: 'ce-list-item' }, h('div', { class: 'ce-stack' },
    showDriver ? h('strong', null, (item.full_name ?? '-') + ' · ' + (item.driver_code ?? '')) : null,
    h('strong', null, rupiah(amount) + ' · ' + item.kasbon_number),
    h('small', null, item.reason),
    item.status === 'ACTIVE' || item.status === 'PAID'
      ? h('small', null, 'Cicilan ' + rupiah(item.installment_amount) + perLabel(item.method) + (item.due_date ? ' · Jatuh Tempo ' + day(item.due_date) : '') + (item.was_late ? ' · Pernah Telat' : ''))
      : h('small', null, 'Cicilan ' + (item.method === 'DAILY' ? 'Harian' : 'Mingguan')),
    item.status === 'ACTIVE' || item.status === 'PAID' ? payProgress(item) : null,
    item.verify_note ? h('small', null, 'Catatan HRD: ' + item.verify_note) : null,
    item.review_note ? h('small', null, 'Catatan Admin Keuangan: ' + item.review_note) : null,
    item.proof_file_id ? h('div', { class: 'ce-doc-grid' }, authImage(item.proof_file_id, 'Bukti Transfer')) : null,
    h('div', { class: 'ce-row' }, badge(STATUS[item.status].label, STATUS[item.status].tone), actions)));
}

function openRequest(data: OwnDriver, reload: () => void): void {
  const amount = amountField('amount', 'Nominal Kasbon (Rp)', data.limit, { hint: 'Paling Banyak ' + rupiah(data.limit) + '.' });
  const method = field({ name: 'method', label: 'Cara Cicil', options: METHODS, buttons: true, required: true });
  const reason = field({ name: 'reason', label: 'Keperluan', required: true, maxlength: 300, capitalize: true });
  formDialog({
    title: 'Ajukan Kasbon', fields: [amount, method, reason], submitLabel: 'Kirim Pengajuan', successMessage: 'Pengajuan Terkirim. Menunggu Verifikasi HRD.',
    onSubmit: async () => { await post('driver/kasbon', { amount: Number(amount.value()), method: method.value(), reason: reason.value() }); reload(); },
  });
}

function openPay(item: DriverKasbon, balance: number, reload: () => void): void {
  const amount = amountField('amount', 'Nominal Bayar (Rp)', Math.max(Math.min(item.remaining, balance), 0), { hint: 'Sisa Kasbon ' + rupiah(item.remaining) + ' · Saldo ' + rupiah(balance) });
  const key = crypto.randomUUID();
  formDialog({
    title: 'Bayar Kasbon Dari Saldo', fields: [amount], submitLabel: 'Bayar', successMessage: 'Pembayaran Tercatat.',
    onSubmit: async () => { await post('driver/kasbon/' + item.id + '/pay', { amount: Number(amount.value()) }, { idempotencyKey: key }); reload(); },
  });
}

// ---- Admin portal -------------------------------------------------------------------------------------

export function renderAdminKasbon(host: HTMLElement, app: AppContext): void {
  const roles: string[] = app.identity.roles.map((grant) => grant.role);
  const has = (...list: string[]) => list.some((role) => roles.includes(role));
  const parts: { root: HTMLElement; load: () => Promise<void> }[] = [];
  const section = (load: (root: HTMLElement) => Promise<void>): void => {
    const root = h('div', { class: 'ce-stack' }, skeleton(2));
    const run = (): Promise<void> => load(root).catch((error: unknown) => fail(root, error, () => void run()));
    parts.push({ root, load: run });
  };
  const reload = (): void => { for (const part of parts) void part.load(); };

  if (has('OPS_ADMIN', 'HRD')) section(async (root) => {
    const { data } = await get<OwnStaff>('staff/kasbon');
    const pending = data.items.some((item) => item.status === 'REQUESTED');
    const ask = button('Ajukan Kasbon', { icon: 'plus', variant: 'primary', full: true, onClick: () => openStaffRequest(data, reload) });
    ask.disabled = pending || data.available < 10_000;
    mount(root, card('Kasbon Saya', [
      keyValues([['Gaji Pokok Terkumpul', rupiah(data.accrued)], ['Batas ' + data.percent + '%', rupiah(data.limit)], ['Bisa Diajukan', rupiah(data.available)], ['Dipotong Gajian', day(data.pay_date)]]),
      ask,
      ...data.items.map((item) => staffRow(item, item.status === 'REQUESTED' ? [button('Batalkan', { size: 'sm', variant: 'ghost', onClick: () => {
        void post('staff/kasbon/' + item.id + '/cancel', {}).then(() => { toast('Pengajuan Dibatalkan.', 'success'); reload(); }, (error: unknown) => toast(error instanceof Error ? error.message : 'Belum Tersimpan.', 'error'));
      } })] : [])),
    ]));
  });

  if (app.identity.permissions.includes('payroll.manage')) section(async (root) => {
    const { data } = await get<{ items: StaffKasbon[]; outstanding: number }>('admin/staff-kasbons');
    mount(root, card('Kasbon Karyawan · Belum Lunas ' + rupiah(data.outstanding), data.items.length
      ? data.items.map((item) => staffRow(item, item.status === 'REQUESTED' ? [
        button('Setujui', { size: 'sm', variant: 'primary', onClick: () => openStaffApprove(item, reload) }),
        button('Tolak', { size: 'sm', variant: 'danger', onClick: () => openReject('admin/staff-kasbons/' + item.id + '/review', reload) }),
      ] : []))
      : [emptyState('wallet', 'Belum Ada Kasbon', 'Pengajuan Admin OPS Dan HRD Tampil Di Sini.')]));
  });

  if (has('HRD', 'FINANCE_ADMIN', 'OWNER')) section(async (root) => {
    const { data } = await get<DriverList>('admin/driver-kasbons');
    mount(root, card('Kasbon Driver · Belum Lunas ' + rupiah(data.outstanding), [
      data.is_owner ? h('small', { class: 'ce-muted' }, 'Owner Memantau Saja. Verifikasi Oleh HRD, Persetujuan Oleh Admin Keuangan.') : null,
      data.is_owner ? h('div', { class: 'ce-kasbon-tools' },
        button('Aturan Syarat', { icon: 'shield', variant: 'secondary', full: true, onClick: () => void openRules(reload) }),
        button('Izin Driver', { icon: 'user', variant: 'secondary', full: true, onClick: () => void openAccess(reload) })) : null,
      ...(data.items.length ? data.items.map((item) => adminDriverRow(item, data, reload)) : [emptyState('wallet', 'Belum Ada Kasbon', 'Pengajuan Driver Tampil Di Sini.')]),
    ]));
  });

  mount(host, h('section', { class: 'ce-page ce-stack' }, pageHead('Kasbon', 'Kasbon Karyawan Dipotong Dari Gaji. Kasbon Driver Diverifikasi HRD Lalu Disetujui Admin Keuangan.'), parts.map((part) => part.root)));
  reload();
  if (parts[0]) liveRefresh(parts[0].root, ['review'], async () => { reload(); }, 60_000);
}

function staffRow(item: StaffKasbon, actions: HTMLElement[]): HTMLElement {
  return h('article', { class: 'ce-list-item' }, h('div', { class: 'ce-stack' },
    item.display_name ? h('strong', null, item.display_name) : null,
    h('strong', null, rupiah(item.amount) + ' · ' + item.kasbon_number),
    h('small', null, item.reason),
    h('small', null, 'Dipotong Gajian ' + day(item.due_date) + (item.status === 'ACTIVE' ? ' · Sisa ' + rupiah(item.remaining) : '')),
    item.review_note ? h('small', null, 'Catatan: ' + item.review_note) : null,
    item.proof_file_id ? h('div', { class: 'ce-doc-grid' }, authImage(item.proof_file_id, 'Bukti Transfer')) : null,
    h('div', { class: 'ce-row' }, badge(item.status === 'REQUESTED' ? 'Menunggu Persetujuan' : STATUS[item.status].label, STATUS[item.status].tone), actions)));
}

function openStaffRequest(data: OwnStaff, reload: () => void): void {
  const amount = amountField('amount', 'Nominal Kasbon (Rp)', data.available, { hint: 'Paling Banyak ' + rupiah(data.available) + '.' });
  const reason = field({ name: 'reason', label: 'Keperluan', required: true, maxlength: 300, capitalize: true });
  formDialog({ title: 'Ajukan Kasbon', fields: [amount, reason], submitLabel: 'Kirim Pengajuan', successMessage: 'Pengajuan Terkirim.',
    onSubmit: async () => { await post('staff/kasbon', { amount: Number(amount.value()), reason: reason.value() }); reload(); } });
}

function openStaffApprove(item: StaffKasbon, reload: () => void): void {
  const amount = amountField('amount', 'Nominal Disetujui (Rp)', item.amount);
  const proof = photoField('proof', 'Bukti Transfer', { required: true });
  formDialog({ title: 'Setujui Kasbon ' + (item.display_name ?? ''), fields: [amount, proof], submitLabel: 'Setujui Dan Catat Transfer', successMessage: 'Kasbon Disetujui.',
    onSubmit: async () => { await post('admin/staff-kasbons/' + item.id + '/review', { decision: 'APPROVE', amount: Number(amount.value()), ...(proof.value() ? { proof: proof.value() } : {}) }, { timeoutMs: 60_000 }); reload(); } });
}

function openReject(path: string, reload: () => void): void {
  const note = field({ name: 'note', label: 'Alasan Penolakan', multiline: true, required: true, maxlength: 300 });
  formDialog({ title: 'Tolak Kasbon', fields: [note], submitLabel: 'Tolak', successMessage: 'Pengajuan Ditolak.',
    onSubmit: async () => { await post(path, { decision: 'REJECT', note: note.value() }); reload(); } });
}

function adminDriverRow(item: DriverKasbon, data: DriverList, reload: () => void): HTMLElement {
  const path = 'admin/driver-kasbons/' + item.id;
  const reject = (action: string) => button('Tolak', { size: 'sm', variant: 'danger', onClick: () => openReject(path + '/' + action, reload) });
  const actions: HTMLElement[] = [];
  if (item.status === 'REQUESTED' && data.can_verify) actions.push(button('Verifikasi', { size: 'sm', variant: 'primary', onClick: () => openVerify(item, reload) }), reject('verify'));
  if (item.status === 'VERIFIED' && data.can_approve) actions.push(button('Setujui', { size: 'sm', variant: 'primary', onClick: () => openApprove(item, reload) }), reject('approve'));
  if (item.status === 'ACTIVE' && data.can_approve) actions.push(button('Ubah Jatuh Tempo', { size: 'sm', onClick: () => openDueDate(item, reload) }));
  return driverRow(item, actions, true);
}

const checkList = (item: DriverKasbon): HTMLElement => h('div', { class: 'ce-stack' }, (item.checks ?? []).map((check) => h('div', { class: 'ce-row' }, badge(check.ok ? 'Ya' : 'Belum', check.ok ? 'success' : 'danger'), h('span', null, check.label))));

function openVerify(item: DriverKasbon, reload: () => void): void {
  const note = field({ name: 'note', label: 'Catatan HRD (Opsional)', maxlength: 300 });
  formDialog({ title: 'Verifikasi Kasbon ' + (item.full_name ?? ''), fields: [note], submitLabel: 'Loloskan Ke Admin Keuangan', successMessage: 'Diteruskan Ke Admin Keuangan.',
    intro: rupiah(item.requested_amount) + ' · ' + item.reason, extra: h('div', { class: 'ce-stack' }, checkList(item), keyValues([['Batas Tahap ' + (item.tier ?? 1), rupiah(item.limit ?? 0)], ['Saldo Driver', rupiah(item.balance ?? 0)]])),
    onSubmit: async () => { await post('admin/driver-kasbons/' + item.id + '/verify', { decision: 'APPROVE', ...(note.value() ? { note: note.value() } : {}) }); reload(); } });
}

/** Finance's popup: amount, daily or weekly, due date and the transfer proof, with the resulting installment shown before saving. */
function openApprove(item: DriverKasbon, reload: () => void): void {
  const max = item.max_daily_installment ?? 0;
  const amount = amountField('amount', 'Nominal Disetujui (Rp)', Math.min(item.requested_amount, item.limit ?? item.requested_amount), { hint: 'Batas Driver ' + rupiah(item.limit ?? 0) + '.' });
  const method = field({ name: 'method', label: 'Cara Cicil', options: METHODS, buttons: true, required: true, value: item.method });
  const due = field({ name: 'due_date', label: 'Jatuh Tempo', type: 'date', required: true, value: addDays(30), min: addDays(1), quickMode: 'set', quick: [{ label: '2 Minggu', value: addDays(14) }, { label: '1 Bulan', value: addDays(30) }, { label: '2 Bulan', value: addDays(60) }] });
  const proof = photoField('proof', 'Bukti Transfer', { required: true });
  const preview = h('strong', { class: 'ce-keep' });
  const paint = (): void => {
    const days = Math.round((Date.parse(due.value()) - Date.parse(addDays(0))) / 86_400_000);
    const total = Number(amount.value());
    if (!(days > 0) || !(total > 0)) { preview.textContent = ''; return; }
    const periods = method.value() === 'WEEKLY' ? Math.ceil(days / 7) : days;
    const each = Math.min(Math.ceil(total / periods / 1000) * 1000, total);
    preview.textContent = 'Cicilan ' + rupiah(each) + perLabel(method.value() as Method) + (max ? ' · Batas ' + rupiah(max) + ' Per Hari' : '');
  };
  for (const input of [amount.input, method.input, due.input]) { input.addEventListener('input', paint); input.addEventListener('change', paint); }
  formDialog({ title: 'Setujui Kasbon ' + (item.full_name ?? ''), fields: [amount, method, due, proof], submitLabel: 'Setujui Dan Catat Transfer', successMessage: 'Kasbon Dicairkan.',
    intro: rupiah(item.requested_amount) + ' · ' + item.reason + (item.bank_account ? ' · Rekening ' + (item.bank_name ?? '') + ' ' + item.bank_account : ''),
    extra: h('div', { class: 'ce-stack' }, preview, checkList(item), keyValues([['Rata-rata Pendapatan Harian', rupiah(item.daily_income ?? 0)]])),
    onSubmit: async () => {
      await post('admin/driver-kasbons/' + item.id + '/approve', { decision: 'APPROVE', amount: Number(amount.value()), method: method.value(), due_date: due.value(), ...(proof.value() ? { proof: proof.value() } : {}) }, { timeoutMs: 60_000 });
      reload();
    } });
  paint();
}

function openDueDate(item: DriverKasbon, reload: () => void): void {
  const due = field({ name: 'due_date', label: 'Jatuh Tempo Baru', type: 'date', required: true, value: item.due_date ?? addDays(30), min: addDays(1) });
  formDialog({ title: 'Ubah Jatuh Tempo', fields: [due], submitLabel: 'Simpan', successMessage: 'Jatuh Tempo Diubah. Cicilan Dihitung Ulang.',
    onSubmit: async () => { await post('admin/driver-kasbons/' + item.id + '/due-date', { due_date: due.value() }); reload(); } });
}

const failToast = (error: unknown): void => toast(error instanceof Error ? error.message : 'Belum Tersimpan.', 'error');

/** Owner: the qualification rules and the limit of each tier. */
async function openRules(reload: () => void): Promise<void> {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  const dialog = openDialog({ title: 'Aturan Syarat Kasbon', variant: 'drawer', body, onClose: reload });
  const load = async (): Promise<void> => {
    const { data } = await get<Settings>('admin/kasbon-settings');
    const rules = data.rules;
    const number = (name: keyof Rules, label: string) => field({ name, label, type: 'number', inputmode: 'numeric', required: true, value: String(rules[name]) });
    const fields = {
      min_tenure_months: number('min_tenure_months', 'Masa Kerja Minimal (Bulan)'), min_on_bid_days: number('min_on_bid_days', 'Hari ON BID Minimal Per 30 Hari'),
      min_orders: number('min_orders', 'Order Selesai Minimal Per 30 Hari'), min_rating: field({ name: 'min_rating', label: 'Rating Minimal', required: true, inputmode: 'decimal', value: String(rules.min_rating) }),
      min_rating_count: number('min_rating_count', 'Rating Dihitung Setelah Berapa Penilaian'), violation_months: number('violation_months', 'Bebas Pelanggaran Berat (Bulan)'),
      max_installment_percent: number('max_installment_percent', 'Cicilan Harian Maksimal (% Pendapatan)'), late_wait_days: number('late_wait_days', 'Masa Tunggu Setelah Telat (Hari)'),
    };
    const tiers = field({ name: 'tiers', label: 'Batas Per Tahap (Rp, Pisahkan Koma)', required: true, value: rules.tiers.join(', ') });
    const save = button('Simpan Aturan', { variant: 'primary', icon: 'check', full: true, onClick: () => {
      const next = { ...Object.fromEntries(Object.entries(fields).map(([key, item]) => [key, Number(item.value().replace(',', '.'))])), tiers: tiers.value().split(',').map((value) => Number(value.replace(/\D/g, ''))).filter(Boolean) };
      void put('admin/kasbon-settings', next).then(() => { toast('Aturan Tersimpan.', 'success'); void load(); }, failToast);
    } });
    mount(body, card('Syarat', [...Object.values(fields).map((item) => item.root), tiers.root, save]));
  };
  await load().catch((error: unknown) => fail(body, error, () => { dialog.close(); void openRules(reload); }));
}

const ACCESS = [{ value: 'RULES', label: 'Ikut Syarat' }, { value: 'ALLOW', label: 'Izinkan' }, { value: 'BLOCK', label: 'Blokir' }] as const;

/** Owner: who may borrow. One row per driver with the current choice highlighted, searchable by name or code. */
async function openAccess(reload: () => void): Promise<void> {
  const list = h('div', { class: 'ce-stack' }, skeleton(3));
  const search = field({ name: 'q', label: 'Cari Driver', type: 'search', placeholder: 'Ketik Nama Atau Kode…' });
  const dialog = openDialog({ title: 'Izin Kasbon Driver', variant: 'drawer', body: h('div', { class: 'ce-stack' }, search.root, list), onClose: reload });
  let drivers: Settings['drivers'] = [];
  const paint = (): void => {
    const query = search.value().trim().toLowerCase();
    const found = drivers.filter((driver) => !query || (driver.full_name + ' ' + driver.driver_code).toLowerCase().includes(query));
    mount(list, found.length ? found.map(row) : emptyState('search', 'Driver Tidak Ditemukan', 'Coba Nama Atau Kode Lain.'));
  };
  const load = async (): Promise<void> => {
    drivers = (await get<Settings>('admin/kasbon-settings')).data.drivers;
    paint();
  };
  const row = (driver: Settings['drivers'][number]): HTMLElement => h('article', { class: 'ce-kasbon-driver' },
    h('div', { class: 'ce-row-between' },
      h('div', null, h('strong', null, driver.full_name), h('small', null, driver.driver_code)),
      badge(driver.eligible ? 'Bisa Kasbon' : driver.access === 'BLOCK' ? 'Diblokir' : 'Belum Bisa', driver.eligible ? 'success' : driver.access === 'BLOCK' ? 'danger' : 'neutral')),
    driver.eligible ? h('small', null, 'Batas ' + rupiah(driver.limit))
      : driver.access === 'BLOCK' ? null : h('div', null, h('small', null, 'Syarat Belum Terpenuhi:'), h('ul', null, driver.unmet.map((text) => h('li', null, text)))),
    h('div', { class: 'ce-kasbon-access', role: 'group', 'aria-label': 'Izin Kasbon ' + driver.full_name }, ACCESS.map((choice) => {
      const active = driver.access === choice.value;
      const item = button(choice.label, { size: 'sm', variant: active ? 'primary' : 'secondary', onClick: () => {
        if (!active) void post('admin/drivers/' + driver.driver_id + '/kasbon-access', { mode: choice.value }).then(() => { toast('Tersimpan.', 'success'); void load().catch(failToast); }, failToast);
      } });
      item.setAttribute('aria-pressed', String(active));
      return item;
    })));
  search.input.addEventListener('input', paint);
  await load().catch((error: unknown) => fail(list, error, () => { dialog.close(); void openAccess(reload); }));
}
