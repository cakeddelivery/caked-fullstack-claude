import { compactRows, miniTiles } from '../ui/layout-rows.js';
import type { AppContext } from '../session.js';
import { get, post, put } from '../ui/api.js';
import { badge, button, card, confirmDialog, dataTable, emptyState, errorState, field, formDialog, openDialog, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import type { IconName } from '../ui/icons.js';
import { authImage } from '../ui/files.js';
import { dateOnly, rupiah } from '../ui/format.js';
import { opsPayBlock, type OpsPayParts } from '../ui/ops-pay.js';
import { photoField } from './register.js';
import { renderHub, type HubSection } from './admin-hub.js';
import { kpiCard, kpiGrid } from './admin-kpi.js';

type Staff = { user_id: string; display_name: string; status: string; daily_rate: number; is_hrd: boolean; base_salary: number; incentive_bps: number; bpjstk_monthly: number; bpjstk_company_bps: number };
type Complaint = { id: string; reason: string; customer_id: string | null; customer_name: string | null; driver_id: string | null; driver_name: string | null; evidence_file_id: string; resolution_file_id: string | null; status: 'PROSES' | 'CLEAR'; resolved_at: string | null };
<<<<<<< HEAD
type ShiftReport = { id: string; user_id: string; display_name: string | null; business_date: string; rejected_order_count: number; pending_order_count: number; submitted_at: string; complaints: Complaint[]; check_in_distance_m?: number | null; check_out_distance_m?: number | null };
type PayrollSlip = { id: string; slip_number: string; user_id: string; display_name: string | null; period_month: string; attendance_days: number; daily_rate: number; base_amount: number; incentive_amount: number; total_amount: number; status: 'DRAFT' | 'PAID' | 'VOID'; note: string | null; pay_proof_file_id: string | null; paid_at: string | null; void_reason: string | null; created_at: string };
=======
type ShiftReport = { id: string; user_id: string; display_name: string | null; business_date: string; rejected_order_count: number; pending_order_count: number; submitted_at: string; complaints: Complaint[] };
type PayrollSlip = { id: string; slip_number: string; user_id: string; display_name: string | null; period_month: string; attendance_days: number; daily_rate: number; base_amount: number; incentive_amount: number; total_amount: number; status: 'DRAFT' | 'PAID' | 'VOID'; note: string | null; pay_proof_file_id: string | null; paid_at: string | null; void_reason: string | null; created_at: string } & OpsPayParts;
type OpsRules = { effective_from: string; order_threshold: number; per_order: number };
>>>>>>> f976587 (Admin OPS pay: order incentive, overtime per 30 minutes, and late cuts)

type RecapRow = { user_id: string; display_name: string; status: string; kind: 'ATTENDANCE' | 'QUOTA' | 'FIXED'; role: string; total: number; paid: number; due: number; quota: number | null; taken: number | null; remaining: number | null; attendance_days: number | null; daily_rate: number | null; incentive_amount: number | null; slip_status: string | null; base_salary?: number; incentive_bps?: number; commission_base?: number; bpjstk_monthly: number; bpjstk_company_bps: number; bpjstk_company_share: number; bpjstk_employee_share: number; bpjstk_deduction?: number; bpjstk_paid: boolean; bpjstk_payment_id: string | null; bpjstk_due: number } & OpsPayParts;
type Recap = { period_month: string; pay_date: string; rows: RecapRow[]; totals: { total: number; paid: number; due: number; bpjstk_due: number; bpjstk_paid: number } };
type Withdrawal = { id: string; user_id: string; display_name: string; period_month: string; amount: number; withdrawn_on: string; note: string | null; voided: boolean; void_reason: string | null };

const COMPLAINT_STATUS: Record<string, { label: string; tone: Tone }> = { PROSES: { label: 'Diproses', tone: 'warning' }, CLEAR: { label: 'Selesai', tone: 'success' } };
const SLIP_STATUS: Record<string, { label: string; tone: Tone }> = { DRAFT: { label: 'Draf', tone: 'neutral' }, PAID: { label: 'Dibayar', tone: 'success' }, VOID: { label: 'Dibatalkan', tone: 'danger' } };
const thisMonth = () => new Date().toISOString().slice(0, 7);

function openRateDialog(staff: Staff, onSaved: () => void): void {
  const rate = field({ name: 'daily_rate', label: 'Gaji Per Hari (Rp)', type: 'number', required: true, min: 0, value: String(staff.daily_rate) });
  const base = field({ name: 'base_salary', label: 'Gaji Pokok Per Bulan (Rp)', type: 'number', required: true, min: 0, value: String(staff.base_salary) });
  const percent = field({ name: 'incentive_percent', label: 'Insentif Dari Komisi Driver (%)', type: 'number', required: true, min: 0, max: 100, value: String(staff.incentive_bps / 100), hint: 'Standar 3% Dari Total Komisi Order Semua Driver Dikurangi Reward Driver Dalam Sebulan.' });
  const bpjstk = field({ name: 'bpjstk_monthly', label: 'Total Iuran BPJSTK Per Bulan (Rp)', type: 'number', required: true, min: 0, value: String(staff.bpjstk_monthly) });
  const share = field({ name: 'bpjstk_company_percent', label: 'Ditanggung Perusahaan (%)', type: 'number', required: true, min: 0, max: 100, value: String(staff.bpjstk_company_bps / 100), hint: 'Sisanya Dipotong Dari Gaji.' });
  formDialog({
    title: (staff.is_hrd ? 'Atur Gaji HRD — ' : 'Ubah Gaji Per Hari — ') + staff.display_name, fields: staff.is_hrd ? [base, percent, bpjstk, share] : [rate, bpjstk, share], submitLabel: 'Simpan', successMessage: 'Pengaturan Gaji Diperbarui.',
    about: staff.is_hrd ? 'Gaji HRD = Gaji Pokok + Insentif (Persen Dari Total Komisi Driver Dikurangi Reward Driver Bulan Itu) . BPJSTK Sebagian Ditanggung Perusahaan, Sisanya Dipotong Dari Gaji.' : 'Dipakai Untuk Menghitung Slip Gaji Bulanan: Jumlah Hari Kehadiran X Gaji Per Hari. BPJSTK Sebagian Ditanggung Perusahaan, Sisanya Dipotong Dari Gaji.',
    onSubmit: async () => {
      if (staff.is_hrd) await put('admin/staff/' + staff.user_id + '/compensation', { base_salary: Number(base.value()) || 0, incentive_bps: Math.round((Number(percent.value()) || 0) * 100), bpjstk_monthly: Number(bpjstk.value()) || 0, bpjstk_company_bps: Math.round((Number(share.value()) || 0) * 100) });
      else { await put('admin/staff/' + staff.user_id + '/rate', { daily_rate: Number(rate.value()) || 0 }); await put('admin/staff/' + staff.user_id + '/compensation', { bpjstk_monthly: Number(bpjstk.value()) || 0, bpjstk_company_bps: Math.round((Number(share.value()) || 0) * 100) }); }
      onSaved();
    },
  });
}

function openBpjstkDialog(row: RecapRow, onSaved: () => void): void {
  const isOwner = row.role === 'Owner';
  const bpjstk = field({ name: 'bpjstk_monthly', label: 'Total Iuran BPJSTK Per Bulan (Rp)', type: 'number', required: true, min: 0, value: String(row.bpjstk_monthly) });
  const share = field({ name: 'bpjstk_company_percent', label: 'Ditanggung Perusahaan (%)', type: 'number', required: true, min: 0, max: 100, value: String(row.bpjstk_company_bps / 100), hint: 'Sisanya Dipotong Dari Gaji.' });
  formDialog({
    title: 'Atur BPJSTK — ' + row.display_name, fields: isOwner ? [bpjstk] : [bpjstk, share], submitLabel: 'Simpan', successMessage: 'Pengaturan BPJSTK Diperbarui.',
    about: isOwner ? 'BPJSTK Owner Ditanggung Penuh Oleh Perusahaan.' : 'Perusahaan Menanggung Persen Ini Dari Total Iuran; Sisanya Dipotong Dari Gaji Bulan Itu.',
    onSubmit: async () => { await put('admin/staff/' + row.user_id + '/compensation', { bpjstk_monthly: Number(bpjstk.value()) || 0, ...(isOwner ? {} : { bpjstk_company_bps: Math.round((Number(share.value()) || 0) * 100) }) }); onSaved(); },
  });
}

async function openOpsRulesDialog(): Promise<void> {
  let rules: OpsRules;
  try { rules = (await get<OpsRules>('admin/payroll/ops-rules')).data; } catch (error) { toast(error instanceof Error ? error.message : 'Aturan Gaji Tidak Dapat Dimuat.', 'error'); return; }
  const from = field({ name: 'effective_from', label: 'Berlaku Mulai Tanggal', type: 'date', required: true, value: rules.effective_from });
  const threshold = field({ name: 'order_threshold', label: 'Insentif Setelah Order Ke- (Per Hari)', type: 'number', required: true, min: 0, value: String(rules.order_threshold) });
  const perOrder = field({ name: 'per_order', label: 'Insentif Per Order (Rp)', type: 'number', required: true, min: 0, value: String(rules.per_order) });
  formDialog({
    title: 'Aturan Gaji Admin OPS', fields: [from, threshold, perOrder], submitLabel: 'Simpan', successMessage: 'Aturan Gaji Admin OPS Diperbarui.',
    about: 'Insentif Order Dibagi Rata Admin OPS Yang Bertugas Hari Itu. Lembur Dihitung Per 30 Menit Penuh Sesudah Jam Shift (Gaji Harian / 7,5 Jam). Telat Lebih Dari 10 Menit Dipotong 50%, Lebih Dari 30 Menit Tidak Digaji.',
    onSubmit: async () => { await put('admin/payroll/ops-rules', { effective_from: from.value(), order_threshold: Number(threshold.value()) || 0, per_order: Number(perOrder.value()) || 0 }); },
  });
}

async function staffTab(host: HTMLElement, canManageRate: boolean): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Staff[]>('admin/staff');
    if (!data.length) { mount(host, emptyState('users', 'Belum Ada Admin Ops Atau HRD', 'Akun Admin Ops Dan HRD Dibuat Lewat Data Pengguna.')); return; }
    const active = data.filter((staff) => staff.status === 'ACTIVE').length;
    const hrd = data.filter((staff) => staff.is_hrd).length;
    // Satu baris pendek per karyawan (nama + peran + status, gaji dan BPJSTK di bawahnya), bukan tabel enam kolom yang di HP menjadi kartu tinggi.
    mount(host, h('div', { class: 'ce-stack' },
      miniTiles([{ label: 'Karyawan', value: String(data.length) }, { label: 'Aktif', value: String(active) }, { label: 'Admin Ops / HRD', value: (data.length - hrd) + ' / ' + hrd }]),
      canManageRate ? h('div', { class: 'ce-row-between' }, h('span', null), button('Aturan Gaji Admin OPS', { size: 'sm', icon: 'sliders', onClick: () => { void openOpsRulesDialog(); } })) : null,
      compactRows(data.map((staff) => ({
        name: [h('strong', null, staff.display_name), ' ', h('span', { class: 'ce-muted' }, staff.is_hrd ? 'HRD' : 'Admin Ops'), ' ', staff.status === 'ACTIVE' ? badge('Aktif', 'success') : badge('Nonaktif', 'neutral')],
        sub: (staff.is_hrd ? rupiah(staff.base_salary) + ' + ' + staff.incentive_bps / 100 + '% Komisi' : rupiah(staff.daily_rate) + ' / Hari') + ' · BPJSTK ' + rupiah(staff.bpjstk_monthly),
        value: canManageRate ? button('Ubah Gaji', { size: 'sm', icon: 'sliders', onClick: () => openRateDialog(staff, () => { void staffTab(host, canManageRate); }) }) : '',
      })))));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Data Karyawan Tidak Dapat Dimuat.', () => { void staffTab(host, canManageRate); })); }
}

function complaintRow(row: Complaint, onResolved: () => void): HTMLElement {
  const status = COMPLAINT_STATUS[row.status]!;
  return h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, row.reason), badge(status.label, status.tone),
      h('small', { class: 'ce-block' }, [row.customer_name ? 'Pelanggan: ' + row.customer_name : null, row.driver_name ? 'Driver: ' + row.driver_name : null].filter(Boolean).join(' · ') || '—'),
      h('div', { class: 'ce-doc-grid' }, authImage(row.evidence_file_id, 'Bukti Komplain'), row.resolution_file_id ? authImage(row.resolution_file_id, 'Bukti Penyelesaian') : null)),
    row.status === 'PROSES' ? button('Tandai Selesai', { size: 'sm', icon: 'check', onClick: () => openResolveDialog(row.id, onResolved) }) : null);
}

function openResolveDialog(complaintId: string, onResolved: () => void): void {
  const proof = photoField('resolution', 'Bukti Penyelesaian', { required: true, hint: 'Foto Atau Tangkapan Layar Bukti Komplain Ini Sudah Selesai Ditangani.' });
  const submit = button('Simpan', { variant: 'primary', icon: 'check', type: 'submit' });
  const form = h('form', { class: 'ce-form', novalidate: true, onSubmit: (event: Event) => {
    event.preventDefault();
    if (!proof.value()) { proof.setError('Unggah Bukti Penyelesaian.'); return; }
    void withBusy(submit, async () => { await post('admin/staff/shift-complaints/' + complaintId + '/resolve', { resolution: proof.value() }); toast('Komplain Ditandai Selesai.', 'success'); dialog.close(); onResolved(); });
  } }, proof.root, h('div', { class: 'ce-dialog-foot' }, submit));
  const dialog = openDialog({ title: 'Tandai Komplain Selesai', variant: 'drawer', body: form });
}

async function shiftReportsTab(host: HTMLElement): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<ShiftReport[]>('admin/staff/shift-reports?limit=30');
    if (!data.length) { mount(host, emptyState('history', 'Belum Ada Laporan Shift', 'Laporan Akhir Shift Admin Ops Akan Muncul Di Sini.')); return; }
    mount(host, data.map((report) => card(dateOnly(report.business_date) + ' · ' + (report.display_name ?? '—'), [
      h('div', { class: 'ce-two' }, h('div', null, h('small', { class: 'ce-muted' }, 'Order Ditolak'), h('strong', { class: 'ce-block' }, String(report.rejected_order_count))),
        h('div', null, h('small', { class: 'ce-muted' }, 'Order Pending'), h('strong', { class: 'ce-block' }, String(report.pending_order_count)))),
      report.check_in_distance_m != null || report.check_out_distance_m != null ? h('small', { class: 'ce-block ce-muted' }, 'Jarak Dari Kantor: ' + [report.check_in_distance_m != null ? 'Masuk ' + report.check_in_distance_m + ' m' : null, report.check_out_distance_m != null ? 'Pulang ' + report.check_out_distance_m + ' m' : null].filter(Boolean).join(' · ')) : null,
      report.complaints.length ? h('div', { class: 'ce-stack' }, report.complaints.map((row) => complaintRow(row, () => { void shiftReportsTab(host); }))) : h('p', { class: 'ce-muted ce-keep' }, 'Tidak Ada Komplain Pada Shift Ini.'),
    ])));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Laporan Shift Tidak Dapat Dimuat.', () => { void shiftReportsTab(host); })); }
}

function openGenerateDialog(staffList: Staff[], onGenerated: () => void): void {
  const staffField = field({ name: 'user_id', label: 'Karyawan', required: true, options: staffList.map((staff) => ({ value: staff.user_id, label: staff.display_name })) });
  const period = field({ name: 'period_month', label: 'Periode (Bulan)', type: 'month', required: true, value: thisMonth() });
  const incentive = field({ name: 'incentive_amount', label: 'Insentif (Rp)', type: 'number', min: 0, value: '0', hint: 'Diisi Manual Tiap Kali Membuat Slip. Untuk HRD Diabaikan: Insentif Dihitung Otomatis Dari Komisi Driver.' });
  const note = field({ name: 'note', label: 'Catatan (Opsional)', multiline: true, maxlength: 300 });
  const overtime = field({ name: 'overtime_amount', label: 'Lembur Admin OPS (Rp, Opsional)', type: 'number', min: 0, hint: 'Kosongkan Agar Dihitung Dari Absen Pulang. Isi Hanya Untuk Mengoreksi.' });
  formDialog({
    title: 'Buat Slip Gaji', fields: [staffField, period, incentive, overtime, note], submitLabel: 'Buat / Perbarui Draf', successMessage: 'Draf Slip Gaji Dibuat. Hari Kehadiran Dan Gaji Dihitung Otomatis.',
    about: 'Jumlah Hari Kehadiran Dan Gaji Pokok Dihitung Otomatis Dari Absensi Bulan Ini X Gaji Per Hari. Admin OPS: Potongan Telat, Lembur, Dan Insentif Order Ikut Dihitung. Membuat Ulang Untuk Periode Yang Sama (Sebelum Dibayar) Akan Memperbarui Draf, Bukan Menduplikasi.',
    onSubmit: async () => { await post('admin/payroll/slips', { user_id: staffField.value(), period_month: period.value(), incentive_amount: Number(incentive.value()) || 0, overtime_amount: overtime.value().trim() === '' ? undefined : Number(overtime.value()), note: note.value() || undefined }); onGenerated(); },
  });
}

function openPayDialog(slip: PayrollSlip, onPaid: () => void): void {
  const proof = photoField('proof', 'Bukti Transfer Gaji', { required: true, hint: 'Foto Atau Tangkapan Layar Bukti Transfer Ke Rekening Karyawan.' });
  const submit = button('Tandai Dibayar', { variant: 'primary', icon: 'check', type: 'submit' });
  const form = h('form', { class: 'ce-form', novalidate: true, onSubmit: (event: Event) => {
    event.preventDefault();
    if (!proof.value()) { proof.setError('Unggah Bukti Transfer.'); return; }
    void withBusy(submit, async () => { await post('admin/payroll/slips/' + slip.id + '/pay', { proof: proof.value() }); toast('Slip Gaji Ditandai Dibayar.', 'success'); dialog.close(); onPaid(); });
  } }, h('div', { class: 'ce-row-between' }, h('span', null, 'Total Dibayarkan'), h('strong', { class: 'ce-money' }, rupiah(slip.total_amount))), proof.root, h('div', { class: 'ce-dialog-foot' }, submit));
  const dialog = openDialog({ title: 'Bayar ' + slip.slip_number, variant: 'drawer', body: form });
}

function openVoidSlip(slip: PayrollSlip, onVoided: () => void): void {
  void (async () => {
    const ok = await confirmDialog('Batalkan Slip Gaji', slip.status === 'PAID' ? 'Pembayaran Yang Sudah Tercatat Di Rekening Akan Dibalik (Reversal).' : 'Draf Ini Dibatalkan Dan Tidak Dipakai.', 'Batalkan', true);
    if (!ok) return;
    try { await post('admin/payroll/slips/' + slip.id + '/void', { reason: 'Dibatalkan Dari Halaman Slip Gaji' }); toast('Slip Gaji Dibatalkan.', 'success'); onVoided(); }
    catch (error) { toast(error instanceof Error ? error.message : 'Gagal Membatalkan.', 'error'); }
  })();
}

function openQuotaDialog(row: RecapRow, onSaved: () => void): void {
  const quota = field({ name: 'monthly_quota', label: 'Kuota Gaji Per Bulan (Rp)', type: 'number', required: true, min: 0, value: String(row.quota ?? 0) });
  formDialog({
    title: 'Atur Kuota Gaji — ' + row.display_name, fields: [quota], submitLabel: 'Simpan', successMessage: 'Kuota Gaji Diperbarui.',
    about: 'Kuota Bisa Diambil Bertahap Dalam Sebulan. Sisa Kuota Yang Tidak Diambil Tidak Dibawa Ke Bulan Depan Dan Harus Dibayarkan.',
    onSubmit: async () => { await put('admin/staff/' + row.user_id + '/quota', { monthly_quota: Number(quota.value()) || 0 }); onSaved(); },
  });
}

function openWithdrawDialog(row: RecapRow, period: string, onSaved: () => void): void {
  const amount = field({ name: 'amount', label: 'Jumlah Diambil (Rp)', type: 'number', required: true, min: 1, ...(row.remaining ? { max: row.remaining } : {}), hint: 'Sisa Kuota Bulan Ini: ' + rupiah(row.remaining ?? 0) });
  const note = field({ name: 'note', label: 'Catatan (Opsional)', multiline: true, maxlength: 300 });
  formDialog({
    title: 'Catat Pengambilan Gaji — ' + row.display_name, fields: [amount, note], submitLabel: 'Simpan', successMessage: 'Pengambilan Gaji Dicatat.',
    intro: 'Dicatat Sebagai Biaya "Gaji" Dan Mengurangi Saldo Perusahaan. Tidak Boleh Melebihi Sisa Kuota Bulan ' + period + '.',
    onSubmit: async () => {
      const { data } = await post<{ saldo_warning: string | null }>('admin/payroll/withdrawals', { user_id: row.user_id, period_month: period, amount: Number(amount.value()), note: note.value() || undefined });
      if (data.saldo_warning) toast(data.saldo_warning, 'error');
      onSaved();
    },
  });
}

async function openWithdrawalHistory(row: RecapRow, period: string, onChanged: () => void): Promise<void> {
  const body = h('div', { class: 'ce-stack' }, skeleton(2));
  openDialog({ title: 'Pengambilan Gaji — ' + row.display_name, body, variant: 'drawer' });
  const load = async (): Promise<void> => {
    try {
      const { data } = await get<Withdrawal[]>('admin/payroll/withdrawals?user_id=' + row.user_id + '&period_month=' + period);
      if (!data.length) { mount(body, emptyState('history', 'Belum Ada Pengambilan', 'Pengambilan Kuota Bulan Ini Akan Muncul Di Sini.')); return; }
      mount(body, dataTable([{ label: 'Tanggal' }, { label: 'Jumlah', num: true }, { label: 'Catatan', title: true }, { label: 'Aksi', action: true }],
        data.map((item) => [
          item.withdrawn_on,
          item.voided ? h('s', null, rupiah(item.amount)) : rupiah(item.amount),
          item.voided ? 'Dibatalkan: ' + (item.void_reason ?? '') : (item.note ?? '—'),
          item.voided ? h('span', { class: 'ce-muted' }, '—') : button('Batalkan', { size: 'sm', variant: 'danger', icon: 'cross', onClick: () => {
            void (async () => {
              if (!await confirmDialog('Batalkan Pengambilan', 'Pengambilan Dibatalkan Dan Jumlahnya Kembali Ke Saldo Perusahaan Serta Ke Sisa Kuota.', 'Batalkan', true)) return;
              try { await post('admin/payroll/withdrawals/' + item.id + '/void', { reason: 'Dibatalkan Dari Rekap Gaji' }); toast('Pengambilan Dibatalkan.', 'success'); onChanged(); await load(); }
              catch (error) { toast(error instanceof Error ? error.message : 'Gagal Membatalkan.', 'error'); }
            })();
          } }),
        ])));
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Riwayat Tidak Dapat Dimuat.', () => { void load(); })); }
  };
  await load();
}

function payBpjstk(row: RecapRow, period: string, onDone: () => void): void {
  void (async () => {
    if (!await confirmDialog('Bayar BPJSTK ' + row.display_name, 'Total Iuran ' + rupiah(row.bpjstk_monthly) + ' (Perusahaan ' + rupiah(row.bpjstk_company_share) + (row.bpjstk_employee_share ? ', Potong Gaji ' + rupiah(row.bpjstk_employee_share) : '') + ') Dicatat Sebagai Biaya "BPJSTK Staf" Untuk Periode ' + period + ' Dan Mengurangi Saldo Perusahaan.', 'Bayar')) return;
    try { await post('admin/payroll/bpjstk', { user_id: row.user_id, period_month: period }); toast('BPJSTK Dicatat Dibayar.', 'success'); onDone(); }
    catch (error) { toast(error instanceof Error ? error.message : 'Gagal Mencatat BPJSTK.', 'error'); }
  })();
}

function voidBpjstk(row: RecapRow, onDone: () => void): void {
  void (async () => {
    if (!await confirmDialog('Batalkan Pembayaran BPJSTK', 'Pembayaran Dibalik Dan Jumlahnya Kembali Ke Saldo Perusahaan.', 'Batalkan', true)) return;
    try { await post('admin/payroll/bpjstk/' + row.bpjstk_payment_id + '/void', { reason: 'Dibatalkan Dari Rekap Gaji' }); toast('Pembayaran BPJSTK Dibatalkan.', 'success'); onDone(); }
    catch (error) { toast(error instanceof Error ? error.message : 'Gagal Membatalkan.', 'error'); }
  })();
}

/** How the salary of one person comes about: the base in one line, then each part on its own line, so the column stays narrow. */
function salaryBasis(row: RecapRow): HTMLElement {
  const slip = row.kind === 'QUOTA' ? null : row.slip_status ? 'Slip ' + (SLIP_STATUS[row.slip_status]?.label ?? row.slip_status) : 'Perkiraan, Slip Belum Dibuat';
  const base = row.kind === 'QUOTA' ? 'Kuota ' + rupiah(row.quota ?? 0)
    : row.kind === 'FIXED' ? 'Gaji Pokok ' + rupiah(row.base_salary ?? 0)
      : (row.attendance_days ?? 0) + ' Hari × ' + rupiah(row.daily_rate ?? 0);
  const incentive = row.kind === 'FIXED' ? 'Insentif ' + (row.incentive_bps ?? 0) / 100 + '% × ' + rupiah(row.commission_base ?? 0) + ' = ' + rupiah(row.incentive_amount ?? 0)
    : row.kind === 'ATTENDANCE' && row.incentive_amount ? 'Insentif ' + rupiah(row.incentive_amount) : null;
  const parts = [incentive, row.kind === 'QUOTA' ? 'Diambil ' + rupiah(row.taken ?? 0) + ' · Sisa ' + rupiah(row.remaining ?? 0) : null, row.bpjstk_deduction ? 'Potong BPJSTK ' + rupiah(row.bpjstk_deduction) : null, slip];
  return h('div', { class: 'ce-pay-basis' }, h('span', null, base), parts.map((part) => (part ? h('small', { class: 'ce-hint ce-block' }, part) : null)), row.kind === 'ATTENDANCE' ? opsPayBlock(row) : null);
}

/** Everyone's pay for one month in one place, up to payday (the 2nd of the next month — Owner, 25 Okt 2026). */
async function recapTab(host: HTMLElement, canManageQuota: boolean, period = thisMonth()): Promise<void> {
  mount(host, skeleton(3));
  try {
    const { data } = await get<Recap>('admin/payroll/summary?period_month=' + period);
    const refresh = () => { void recapTab(host, canManageQuota, period); };
    const month = field({ name: 'period_month', label: 'Periode (Bulan)', type: 'month', value: period });
    month.input.addEventListener('change', () => { if (month.value()) void recapTab(host, canManageQuota, month.value()); });
    mount(host, h('div', { class: 'ce-stack' },
      month.root,
      kpiGrid([
        kpiCard('purple', 'wallet', 'Total Gaji ' + data.period_month, rupiah(data.totals.total), 'Semua Admin'),
        kpiCard('mint', 'check', 'Sudah Dibayar / Diambil', rupiah(data.totals.paid)),
        kpiCard('orange', 'alert', 'Harus Dibayar Sampai ' + dateOnly(data.pay_date), rupiah(data.totals.due), 'Tanggal Gajian: Tanggal 2'),
        kpiCard('purple', 'wallet', 'BPJSTK Staf Belum Disetor', rupiah(data.totals.bpjstk_due), 'Sudah Disetor ' + rupiah(data.totals.bpjstk_paid)),
      ]),
      data.rows.length ? dataTable([{ label: 'Nama', title: true }, { label: 'Dasar Gaji' }, { label: 'Total', num: true }, { label: 'Sudah Dibayar', num: true }, { label: 'Harus Dibayar', num: true }, { label: 'BPJSTK Perusahaan', num: true }, { label: 'Aksi', action: true }],
        data.rows.map((row) => [
          h('div', null, h('strong', null, row.display_name), h('small', { class: 'ce-hint ce-block' }, row.role)),
          salaryBasis(row),
          rupiah(row.total), rupiah(row.paid), h('strong', null, rupiah(row.due)),
          row.bpjstk_monthly > 0 ? h('div', null, rupiah(row.bpjstk_monthly) + (row.bpjstk_paid ? ' · Sudah Dibayar' : ' · Belum Dibayar'),
            h('small', { class: 'ce-hint ce-block' }, 'Perusahaan ' + rupiah(row.bpjstk_company_share) + (row.bpjstk_employee_share ? '' : ' (Penuh)'))) : h('span', { class: 'ce-muted' }, 'Belum Diatur'),
          h('div', { class: 'ce-actions' },
            row.kind === 'QUOTA' ? h('div', { class: 'ce-actions' },
            (row.remaining ?? 0) > 0 ? button('Catat Pengambilan', { size: 'sm', variant: 'primary', icon: 'plus', onClick: () => openWithdrawDialog(row, data.period_month, refresh) }) : null,
            button('Riwayat', { size: 'sm', icon: 'history', onClick: () => { void openWithdrawalHistory(row, data.period_month, refresh); } }),
            canManageQuota ? button('Atur Kuota', { size: 'sm', icon: 'sliders', onClick: () => openQuotaDialog(row, refresh) }) : null)
              : h('span', { class: 'ce-muted ce-desc-hide' }, 'Lewat Tab Slip Gaji'),
            row.bpjstk_monthly > 0 && !row.bpjstk_paid ? button('Bayar BPJSTK', { size: 'sm', variant: 'primary', icon: 'check', onClick: () => payBpjstk(row, data.period_month, refresh) }) : null,
            row.bpjstk_paid && row.bpjstk_payment_id ? button('Batalkan BPJSTK', { size: 'sm', variant: 'danger', icon: 'cross', onClick: () => voidBpjstk(row, refresh) }) : null,
            canManageQuota ? button('Atur BPJSTK', { size: 'sm', icon: 'sliders', onClick: () => openBpjstkDialog(row, refresh) }) : null),
        ]), { actionsBelow: true }) : emptyState('users', 'Belum Ada Karyawan', 'Akun Admin Ops, HRD, Admin Finance, Dan Owner Akan Muncul Di Sini.'),
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Admin Ops: Hari Absen × Gaji Per Hari − Potong Telat + Lembur + Insentif Order + Insentif. HRD: Gaji Pokok + Insentif Persen × (Komisi − Reward Driver). Admin Finance Dan Owner: Kuota Bulanan, Sisanya Dibayarkan Dan Tidak Dibawa Ke Bulan Depan. BPJSTK Ditanggung Perusahaan Sesuai Persen (Owner Penuh), Sisanya Dipotong Dari Gaji.')));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Rekap Gaji Tidak Dapat Dimuat.', () => { void recapTab(host, canManageQuota, period); })); }
}

async function payrollTab(host: HTMLElement): Promise<void> {
  mount(host, skeleton(3));
  try {
    const [{ data: slips }, { data: staffList }] = await Promise.all([get<PayrollSlip[]>('admin/payroll/slips?limit=50'), get<Staff[]>('admin/staff')]);
    const refresh = () => { void payrollTab(host); };
    mount(host, h('div', { class: 'ce-stack' },
      h('div', { class: 'ce-row-between' }, h('span', null), button('Buat Slip Gaji', { variant: 'primary', icon: 'plus', onClick: () => openGenerateDialog(staffList, refresh) })),
      slips.length ? dataTable([{ label: 'Slip', title: true }, { label: 'Karyawan' }, { label: 'Periode' }, { label: 'Kehadiran', num: true }, { label: 'Total', num: true }, { label: 'Status' }, { label: 'Aksi', action: true }],
        slips.map((slip) => [
          h('strong', null, slip.slip_number),
          slip.display_name ?? '—',
          slip.period_month,
          slip.attendance_days + ' hari',
          h('div', null, rupiah(slip.total_amount), opsPayBlock(slip)),
          badge(SLIP_STATUS[slip.status]!.label, SLIP_STATUS[slip.status]!.tone),
          h('div', { class: 'ce-actions' },
            slip.pay_proof_file_id ? authImage(slip.pay_proof_file_id, 'Bukti Transfer ' + slip.slip_number) : null,
            slip.status === 'DRAFT' ? button('Bayar', { size: 'sm', variant: 'primary', icon: 'check', onClick: () => openPayDialog(slip, refresh) }) : null,
            slip.status !== 'VOID' ? button('Batalkan', { size: 'sm', variant: 'danger', icon: 'cross', onClick: () => openVoidSlip(slip, refresh) }) : null),
        ])) : emptyState('wallet', 'Belum Ada Slip Gaji', 'Buat Slip Gaji Untuk Karyawan Dan Periode Yang Diinginkan.')));
  } catch (error) { mount(host, errorState(error instanceof Error ? error.message : 'Slip Gaji Tidak Dapat Dimuat.', () => { void payrollTab(host); })); }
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
    { id: 'staff', label: 'Karyawan', heading: 'Data Karyawan', group: 'Absensi & Gaji', icon: 'users', render: (panel) => { void staffTab(panel, can('payroll.rates.manage')); } },
    { id: 'shift-reports', label: 'Laporan Shift', group: 'Absensi & Gaji', icon: 'file', render: (panel) => { void shiftReportsTab(panel); } },
    ...(can('payroll.manage') ? [{ id: 'recap', label: 'Rekap Gaji', group: 'Absensi & Gaji', icon: 'wallet' as const, render: (panel: HTMLElement) => { void recapTab(panel, can('payroll.rates.manage')); } }] : []),
    ...(can('payroll.manage') ? [{ id: 'payroll', label: 'Slip Gaji', group: 'Absensi & Gaji', icon: 'wallet' as const, render: (panel: HTMLElement) => { void payrollTab(panel); } }] : []),
  ];
  let hub: { select: (id: string) => void } | null = null;
  const kpis = async (): Promise<HTMLElement | null> => {
    const { data } = await get<ShiftReport[]>('admin/staff/shift-reports?limit=100');
    const openComplaints = data.reduce((sum, report) => sum + report.complaints.filter((c) => c.status === 'PROSES').length, 0);
    return kpiGrid([kpiCard('orange', 'alert', 'Komplain Diproses', String(openComplaints), openComplaints > 0 ? 'Perlu Ditindaklanjuti' : 'Tidak Ada Komplain Terbuka', () => hub?.select('shift-reports'))]);
  };
  hub = renderHub(host, { title: 'Absensi & Gaji', titleFollowsSection: true, subtitle: 'Absensi Admin Ops, Laporan Akhir Shift, Dan Slip Gaji Bulanan.', sections, ...(initial ? { initial } : {}), kpis, kpiHiddenOn: ['recap', 'payroll'], phoneMenu: true, inSidebar: true });
}
