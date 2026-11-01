import type { AppContext } from '../session.js';
import { get, post, put } from '../ui/api.js';
import { badge, button, card, confirmDialog, dataTable, emptyState, errorState, field, formDialog, openDialog, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import type { IconName } from '../ui/icons.js';
import { authImage } from '../ui/files.js';
import { dateOnly, rupiah } from '../ui/format.js';
import { photoField } from './register.js';
import { renderHub, type HubSection } from './admin-hub.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';

type Staff = { user_id: string; display_name: string; status: string; daily_rate: number };
type Complaint = { id: string; reason: string; customer_id: string | null; customer_name: string | null; driver_id: string | null; driver_name: string | null; evidence_file_id: string; resolution_file_id: string | null; status: 'PROSES' | 'CLEAR'; resolved_at: string | null };
type ShiftReport = { id: string; user_id: string; display_name: string | null; business_date: string; rejected_order_count: number; pending_order_count: number; submitted_at: string; complaints: Complaint[] };
type PayrollSlip = { id: string; slip_number: string; user_id: string; display_name: string | null; period_month: string; attendance_days: number; daily_rate: number; base_amount: number; incentive_amount: number; total_amount: number; status: 'DRAFT' | 'PAID' | 'VOID'; note: string | null; pay_proof_file_id: string | null; paid_at: string | null; void_reason: string | null; created_at: string };

type RecapRow = { user_id: string; display_name: string; status: string; kind: 'ATTENDANCE' | 'QUOTA'; role: string; total: number; paid: number; due: number; quota: number | null; taken: number | null; remaining: number | null; attendance_days: number | null; daily_rate: number | null; incentive_amount: number | null; slip_status: string | null };
type Recap = { period_month: string; pay_date: string; rows: RecapRow[]; totals: { total: number; paid: number; due: number } };
type Withdrawal = { id: string; user_id: string; display_name: string; period_month: string; amount: number; withdrawn_on: string; note: string | null; voided: boolean; void_reason: string | null };

const COMPLAINT_STATUS: Record<string, { label: string; tone: Tone }> = { PROSES: { label: 'Diproses', tone: 'warning' }, CLEAR: { label: 'Selesai', tone: 'success' } };
const SLIP_STATUS: Record<string, { label: string; tone: Tone }> = { DRAFT: { label: 'Draf', tone: 'neutral' }, PAID: { label: 'Dibayar', tone: 'success' }, VOID: { label: 'Dibatalkan', tone: 'danger' } };
const thisMonth = () => new Date().toISOString().slice(0, 7);

function openRateDialog(staff: Staff, onSaved: () => void): void {
  const rate = field({ name: 'daily_rate', label: 'Gaji per hari (Rp)', type: 'number', required: true, min: 0, value: String(staff.daily_rate) });
  formDialog({
    title: 'Ubah gaji per hari — ' + staff.display_name, fields: [rate], submitLabel: 'Simpan', successMessage: 'Gaji per hari diperbarui.',
    intro: 'Dipakai untuk menghitung slip gaji bulanan: jumlah hari kehadiran x gaji per hari.',
    onSubmit: async () => { await put('admin/staff/' + staff.user_id + '/rate', { daily_rate: Number(rate.value()) || 0 }); onSaved(); },
  });
}

async function staffTab(host: HTMLElement, canManageRate: boolean): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Staff[]>('admin/staff');
    if (!data.length) { mount(host, emptyState('users', 'Belum ada Admin Ops', 'Akun Admin Ops dibuat lewat Data Pengguna.')); return; }
    mount(host, dataTable([{ label: 'Nama', title: true }, { label: 'Status' }, { label: 'Gaji per hari', num: true }, { label: 'Aksi', action: true }],
      data.map((staff) => [
        h('strong', null, staff.display_name),
        staff.status === 'ACTIVE' ? badge('Aktif', 'success') : badge('Nonaktif', 'neutral'),
        rupiah(staff.daily_rate),
        canManageRate ? button('Ubah gaji', { size: 'sm', icon: 'sliders', onClick: () => openRateDialog(staff, () => { void staffTab(host, canManageRate); }) }) : h('span', { class: 'ce-muted' }, '—'),
      ])));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Data karyawan tidak dapat dimuat.', () => { void staffTab(host, canManageRate); })); }
}

function complaintRow(row: Complaint, onResolved: () => void): HTMLElement {
  const status = COMPLAINT_STATUS[row.status]!;
  return h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, row.reason), badge(status.label, status.tone),
      h('small', { class: 'ce-block' }, [row.customer_name ? 'Pelanggan: ' + row.customer_name : null, row.driver_name ? 'Driver: ' + row.driver_name : null].filter(Boolean).join(' · ') || '—'),
      h('div', { class: 'ce-doc-grid' }, authImage(row.evidence_file_id, 'Bukti komplain'), row.resolution_file_id ? authImage(row.resolution_file_id, 'Bukti penyelesaian') : null)),
    row.status === 'PROSES' ? button('Tandai selesai', { size: 'sm', icon: 'check', onClick: () => openResolveDialog(row.id, onResolved) }) : null);
}

function openResolveDialog(complaintId: string, onResolved: () => void): void {
  const proof = photoField('resolution', 'Bukti penyelesaian', { required: true, hint: 'Foto atau tangkapan layar bukti komplain ini sudah selesai ditangani.' });
  const submit = button('Simpan', { variant: 'primary', icon: 'check', type: 'submit' });
  const form = h('form', { class: 'ce-form', novalidate: true, onSubmit: (event: Event) => {
    event.preventDefault();
    if (!proof.value()) { proof.setError('Unggah bukti penyelesaian.'); return; }
    void withBusy(submit, async () => { await post('admin/staff/shift-complaints/' + complaintId + '/resolve', { resolution: proof.value() }); toast('Komplain ditandai selesai.', 'success'); dialog.close(); onResolved(); });
  } }, proof.root, h('div', { class: 'ce-dialog-foot' }, submit));
  const dialog = openDialog({ title: 'Tandai komplain selesai', variant: 'drawer', body: form });
}

async function shiftReportsTab(host: HTMLElement): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<ShiftReport[]>('admin/staff/shift-reports?limit=30');
    if (!data.length) { mount(host, emptyState('history', 'Belum ada laporan shift', 'Laporan akhir shift Admin Ops akan muncul di sini.')); return; }
    mount(host, data.map((report) => card(dateOnly(report.business_date) + ' · ' + (report.display_name ?? '—'), [
      h('div', { class: 'ce-two' }, h('div', null, h('small', { class: 'ce-muted' }, 'Order ditolak'), h('strong', { class: 'ce-block' }, String(report.rejected_order_count))),
        h('div', null, h('small', { class: 'ce-muted' }, 'Order pending'), h('strong', { class: 'ce-block' }, String(report.pending_order_count)))),
      report.complaints.length ? h('div', { class: 'ce-stack' }, report.complaints.map((row) => complaintRow(row, () => { void shiftReportsTab(host); }))) : h('p', { class: 'ce-muted' }, 'Tidak ada komplain pada shift ini.'),
    ])));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan shift tidak dapat dimuat.', () => { void shiftReportsTab(host); })); }
}

function openGenerateDialog(staffList: Staff[], onGenerated: () => void): void {
  const staffField = field({ name: 'user_id', label: 'Karyawan', required: true, options: staffList.map((staff) => ({ value: staff.user_id, label: staff.display_name })) });
  const period = field({ name: 'period_month', label: 'Periode (bulan)', type: 'month', required: true, value: thisMonth() });
  const incentive = field({ name: 'incentive_amount', label: 'Insentif (Rp)', type: 'number', min: 0, value: '0', hint: 'Diisi manual tiap kali membuat slip — tidak tersimpan otomatis.' });
  const note = field({ name: 'note', label: 'Catatan (opsional)', multiline: true, maxlength: 300 });
  formDialog({
    title: 'Buat slip gaji', fields: [staffField, period, incentive, note], submitLabel: 'Buat / perbarui draf', successMessage: 'Draf slip gaji dibuat. Hari kehadiran dan gaji dihitung otomatis.',
    intro: 'Jumlah hari kehadiran dan gaji pokok dihitung otomatis dari absensi bulan ini x gaji per hari. Membuat ulang untuk periode yang sama (sebelum dibayar) akan memperbarui draf, bukan menduplikasi.',
    onSubmit: async () => { await post('admin/payroll/slips', { user_id: staffField.value(), period_month: period.value(), incentive_amount: Number(incentive.value()) || 0, note: note.value() || undefined }); onGenerated(); },
  });
}

function openPayDialog(slip: PayrollSlip, onPaid: () => void): void {
  const proof = photoField('proof', 'Bukti transfer gaji', { required: true, hint: 'Foto atau tangkapan layar bukti transfer ke rekening karyawan.' });
  const submit = button('Tandai dibayar', { variant: 'primary', icon: 'check', type: 'submit' });
  const form = h('form', { class: 'ce-form', novalidate: true, onSubmit: (event: Event) => {
    event.preventDefault();
    if (!proof.value()) { proof.setError('Unggah bukti transfer.'); return; }
    void withBusy(submit, async () => { await post('admin/payroll/slips/' + slip.id + '/pay', { proof: proof.value() }); toast('Slip gaji ditandai dibayar.', 'success'); dialog.close(); onPaid(); });
  } }, h('div', { class: 'ce-row-between' }, h('span', null, 'Total dibayarkan'), h('strong', { class: 'ce-money' }, rupiah(slip.total_amount))), proof.root, h('div', { class: 'ce-dialog-foot' }, submit));
  const dialog = openDialog({ title: 'Bayar ' + slip.slip_number, variant: 'drawer', body: form });
}

function openVoidSlip(slip: PayrollSlip, onVoided: () => void): void {
  void (async () => {
    const ok = await confirmDialog('Batalkan slip gaji', slip.status === 'PAID' ? 'Pembayaran yang sudah tercatat di rekening akan dibalik (reversal).' : 'Draf ini dibatalkan dan tidak dipakai.', 'Batalkan', true);
    if (!ok) return;
    try { await post('admin/payroll/slips/' + slip.id + '/void', { reason: 'Dibatalkan dari halaman Slip Gaji' }); toast('Slip gaji dibatalkan.', 'success'); onVoided(); }
    catch (error) { toast(error instanceof Error ? error.message : 'Gagal membatalkan.', 'error'); }
  })();
}

function openQuotaDialog(row: RecapRow, onSaved: () => void): void {
  const quota = field({ name: 'monthly_quota', label: 'Kuota gaji per bulan (Rp)', type: 'number', required: true, min: 0, value: String(row.quota ?? 0) });
  formDialog({
    title: 'Atur kuota gaji — ' + row.display_name, fields: [quota], submitLabel: 'Simpan', successMessage: 'Kuota gaji diperbarui.',
    intro: 'Kuota bisa diambil bertahap dalam sebulan. Sisa kuota yang tidak diambil tidak dibawa ke bulan depan dan harus dibayarkan.',
    onSubmit: async () => { await put('admin/staff/' + row.user_id + '/quota', { monthly_quota: Number(quota.value()) || 0 }); onSaved(); },
  });
}

function openWithdrawDialog(row: RecapRow, period: string, onSaved: () => void): void {
  const amount = field({ name: 'amount', label: 'Jumlah diambil (Rp)', type: 'number', required: true, min: 1, ...(row.remaining ? { max: row.remaining } : {}), hint: 'Sisa kuota bulan ini: ' + rupiah(row.remaining ?? 0) });
  const note = field({ name: 'note', label: 'Catatan (opsional)', multiline: true, maxlength: 300 });
  formDialog({
    title: 'Catat pengambilan gaji — ' + row.display_name, fields: [amount, note], submitLabel: 'Simpan', successMessage: 'Pengambilan gaji dicatat.',
    intro: 'Dicatat sebagai biaya "Gaji" dan mengurangi Saldo perusahaan. Tidak boleh melebihi sisa kuota bulan ' + period + '.',
    onSubmit: async () => {
      const { data } = await post<{ saldo_warning: string | null }>('admin/payroll/withdrawals', { user_id: row.user_id, period_month: period, amount: Number(amount.value()), note: note.value() || undefined });
      if (data.saldo_warning) toast(data.saldo_warning, 'error');
      onSaved();
    },
  });
}

async function openWithdrawalHistory(row: RecapRow, period: string, onChanged: () => void): Promise<void> {
  const body = h('div', { class: 'ce-stack' }, skeleton(2));
  openDialog({ title: 'Pengambilan gaji — ' + row.display_name, body, variant: 'drawer' });
  const load = async (): Promise<void> => {
    try {
      const { data } = await get<Withdrawal[]>('admin/payroll/withdrawals?user_id=' + row.user_id + '&period_month=' + period);
      if (!data.length) { mount(body, emptyState('history', 'Belum ada pengambilan', 'Pengambilan kuota bulan ini akan muncul di sini.')); return; }
      mount(body, dataTable([{ label: 'Tanggal' }, { label: 'Jumlah', num: true }, { label: 'Catatan', title: true }, { label: 'Aksi', action: true }],
        data.map((item) => [
          item.withdrawn_on,
          item.voided ? h('s', null, rupiah(item.amount)) : rupiah(item.amount),
          item.voided ? 'Dibatalkan: ' + (item.void_reason ?? '') : (item.note ?? '—'),
          item.voided ? h('span', { class: 'ce-muted' }, '—') : button('Batalkan', { size: 'sm', variant: 'danger', icon: 'cross', onClick: () => {
            void (async () => {
              if (!await confirmDialog('Batalkan pengambilan', 'Pengambilan dibatalkan dan jumlahnya kembali ke Saldo perusahaan serta ke sisa kuota.', 'Batalkan', true)) return;
              try { await post('admin/payroll/withdrawals/' + item.id + '/void', { reason: 'Dibatalkan dari Rekap Gaji' }); toast('Pengambilan dibatalkan.', 'success'); onChanged(); await load(); }
              catch (error) { toast(error instanceof Error ? error.message : 'Gagal membatalkan.', 'error'); }
            })();
          } }),
        ])));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Riwayat tidak dapat dimuat.', () => { void load(); })); }
  };
  await load();
}

/** Everyone's pay for one month in one place, up to payday (the 2nd of the next month — Owner, 25 Okt 2026). */
async function recapTab(host: HTMLElement, canManageQuota: boolean, period = thisMonth()): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Recap>('admin/payroll/summary?period_month=' + period);
    const refresh = () => { void recapTab(host, canManageQuota, period); };
    const month = field({ name: 'period_month', label: 'Periode (bulan)', type: 'month', value: period });
    month.input.addEventListener('change', () => { if (month.value()) void recapTab(host, canManageQuota, month.value()); });
    mount(host, h('div', { class: 'ce-stack' },
      month.root,
      kpiGrid([
        kpiCard('purple', 'wallet', 'Total gaji ' + data.period_month, rupiah(data.totals.total), 'Semua admin'),
        kpiCard('mint', 'check', 'Sudah dibayar / diambil', rupiah(data.totals.paid)),
        kpiCard('orange', 'alert', 'Harus dibayar sampai ' + dateOnly(data.pay_date), rupiah(data.totals.due), 'Tanggal gajian: tanggal 2'),
      ]),
      data.rows.length ? dataTable([{ label: 'Nama', title: true }, { label: 'Dasar gaji' }, { label: 'Total', num: true }, { label: 'Sudah dibayar', num: true }, { label: 'Harus dibayar', num: true }, { label: 'Aksi', action: true }],
        data.rows.map((row) => [
          h('div', null, h('strong', null, row.display_name), h('small', { class: 'ce-hint ce-block' }, row.role)),
          row.kind === 'QUOTA'
            ? 'Kuota ' + rupiah(row.quota ?? 0) + ' · diambil ' + rupiah(row.taken ?? 0) + ' · sisa ' + rupiah(row.remaining ?? 0)
            : (row.attendance_days ?? 0) + ' hari × ' + rupiah(row.daily_rate ?? 0) + (row.incentive_amount ? ' + insentif ' + rupiah(row.incentive_amount) : '') + (row.slip_status ? ' · slip ' + (SLIP_STATUS[row.slip_status]?.label ?? row.slip_status) : ' · perkiraan, slip belum dibuat'),
          rupiah(row.total), rupiah(row.paid), h('strong', null, rupiah(row.due)),
          row.kind === 'QUOTA' ? h('div', { class: 'ce-actions' },
            (row.remaining ?? 0) > 0 ? button('Catat pengambilan', { size: 'sm', variant: 'primary', icon: 'plus', onClick: () => openWithdrawDialog(row, data.period_month, refresh) }) : null,
            button('Riwayat', { size: 'sm', icon: 'history', onClick: () => { void openWithdrawalHistory(row, data.period_month, refresh); } }),
            canManageQuota ? button('Atur kuota', { size: 'sm', icon: 'sliders', onClick: () => openQuotaDialog(row, refresh) }) : null)
            : h('span', { class: 'ce-muted' }, 'Lewat tab Slip Gaji'),
        ])) : emptyState('users', 'Belum ada karyawan', 'Akun Admin Ops, Admin Finance, dan Owner akan muncul di sini.'),
      h('p', { class: 'ce-muted' }, 'Admin Ops dihitung dari hari absen × gaji per hari ditambah insentif di slip. Admin Finance dan Owner memakai kuota bulanan yang bisa diambil bertahap; sisa kuota tidak dibawa ke bulan depan dan harus dibayarkan.')));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Rekap gaji tidak dapat dimuat.', () => { void recapTab(host, canManageQuota, period); })); }
}

async function payrollTab(host: HTMLElement): Promise<void> {
  mount(host, skeleton(3));
  try {
    const [{ data: slips }, { data: staffList }] = await Promise.all([get<PayrollSlip[]>('admin/payroll/slips?limit=50'), get<Staff[]>('admin/staff')]);
    const refresh = () => { void payrollTab(host); };
    mount(host, h('div', { class: 'ce-stack' },
      h('div', { class: 'ce-row-between' }, h('span', null), button('Buat slip gaji', { variant: 'primary', icon: 'plus', onClick: () => openGenerateDialog(staffList, refresh) })),
      slips.length ? dataTable([{ label: 'Slip', title: true }, { label: 'Karyawan' }, { label: 'Periode' }, { label: 'Kehadiran', num: true }, { label: 'Total', num: true }, { label: 'Status' }, { label: 'Aksi', action: true }],
        slips.map((slip) => [
          h('strong', null, slip.slip_number),
          slip.display_name ?? '—',
          slip.period_month,
          slip.attendance_days + ' hari',
          rupiah(slip.total_amount),
          badge(SLIP_STATUS[slip.status]!.label, SLIP_STATUS[slip.status]!.tone),
          h('div', { class: 'ce-actions' },
            slip.pay_proof_file_id ? authImage(slip.pay_proof_file_id, 'Bukti transfer ' + slip.slip_number) : null,
            slip.status === 'DRAFT' ? button('Bayar', { size: 'sm', variant: 'primary', icon: 'check', onClick: () => openPayDialog(slip, refresh) }) : null,
            slip.status !== 'VOID' ? button('Batalkan', { size: 'sm', variant: 'danger', icon: 'cross', onClick: () => openVoidSlip(slip, refresh) }) : null),
        ])) : emptyState('wallet', 'Belum ada slip gaji', 'Buat slip gaji untuk karyawan dan periode yang diinginkan.')));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Slip gaji tidak dapat dimuat.', () => { void payrollTab(host); })); }
}

/** The sections of Absensi & Gaji as sidebar submenus (ids and labels match the sections below; the smoke test checks that). */
export function staffSectionLinks(app: AppContext): { id: string; label: string; icon: IconName; permission: string }[] {
  const payroll = app.identity.permissions.includes('payroll.manage');
  return [
    { id: 'staff', label: 'Karyawan', icon: 'users', permission: 'staff.attendance.read.all' }, { id: 'shift-reports', label: 'Laporan Shift', icon: 'file', permission: 'staff.attendance.read.all' },
    ...(payroll ? [{ id: 'recap', label: 'Rekap Gaji', icon: 'wallet' as IconName, permission: 'payroll.manage' }, { id: 'payroll', label: 'Slip Gaji', icon: 'wallet' as IconName, permission: 'payroll.manage' }] : []),
  ];
}

/** Owner/Admin Keuangan view: Admin Ops attendance, shift complaints, and payroll (Owner, 12 Okt 2026). */
export function renderAdminStaff(host: HTMLElement, app: AppContext, initial?: string): void {
  const can = (permission: string) => app.identity.permissions.includes(permission);
  const sections: HubSection[] = [
    { id: 'staff', label: 'Karyawan', group: 'Absensi & Gaji', icon: 'users', render: (panel) => { void staffTab(panel, can('payroll.rates.manage')); } },
    { id: 'shift-reports', label: 'Laporan Shift', group: 'Absensi & Gaji', icon: 'file', render: (panel) => { void shiftReportsTab(panel); } },
    ...(can('payroll.manage') ? [{ id: 'recap', label: 'Rekap Gaji', group: 'Absensi & Gaji', icon: 'wallet' as const, render: (panel: HTMLElement) => { void recapTab(panel, can('payroll.rates.manage')); } }] : []),
    ...(can('payroll.manage') ? [{ id: 'payroll', label: 'Slip Gaji', group: 'Absensi & Gaji', icon: 'wallet' as const, render: (panel: HTMLElement) => { void payrollTab(panel); } }] : []),
  ];
  let hub: { select: (id: string) => void } | null = null;
  const kpis = async (): Promise<HTMLElement | null> => {
    const { data } = await get<ShiftReport[]>('admin/staff/shift-reports?limit=100');
    const openComplaints = data.reduce((sum, report) => sum + report.complaints.filter((c) => c.status === 'PROSES').length, 0);
    return kpiGrid([kpiCard('orange', 'alert', 'Komplain diproses', String(openComplaints), openComplaints > 0 ? 'Perlu ditindaklanjuti' : 'Tidak ada komplain terbuka', () => hub?.select('shift-reports'))]);
  };
  hub = renderHub(host, { title: 'Absensi & Gaji', subtitle: 'Absensi Admin Ops, laporan akhir shift, dan slip gaji bulanan.', sections, ...(initial ? { initial } : {}), kpis, phoneMenu: { path: '/menu/keuangan', label: 'Keuangan' }, inSidebar: true });
}
