import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, field, openDialog, pageHead, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { clock, dateOnly, dateTime, rupiah } from '../ui/format.js';
import { photoField } from './register.js';

type Today = { checked_in: { occurred_at: string } | null; checked_out: { occurred_at: string } | null };
type Complaint = { id: string; reason: string; customer_id: string | null; customer_name: string | null; driver_id: string | null; driver_name: string | null; evidence_file_id: string; resolution_file_id: string | null; status: 'PROSES' | 'CLEAR'; resolved_at: string | null };
type ShiftReport = { id: string; business_date: string; rejected_order_count: number; pending_order_count: number; saved_contact_count: number; cancel_break_count: number; cancel_sudden_count: number; shift_started_at: string | null; submitted_at: string; complaints: Complaint[]; display_name?: string | null };
type ShiftSummary = { display_name: string; shift_started_at: string; completed_order_count: number; cancelled_by_reason: { code: string | null; label: string; total: number }[] };
type PayrollSlip = { id: string; slip_number: string; period_month: string; attendance_days: number; daily_rate: number; base_amount: number; incentive_amount: number; total_amount: number; status: 'DRAFT' | 'PAID' | 'VOID'; pay_proof_file_id: string | null; paid_at: string | null; created_at: string };
type PickResult = { id: string; label: string };

const COMPLAINT_STATUS: Record<string, { label: string; tone: Tone }> = { PROSES: { label: 'Diproses', tone: 'warning' }, CLEAR: { label: 'Selesai', tone: 'success' } };
const SLIP_STATUS: Record<string, { label: string; tone: Tone }> = { DRAFT: { label: 'Draf', tone: 'neutral' }, PAID: { label: 'Dibayar', tone: 'success' }, VOID: { label: 'Dibatalkan', tone: 'danger' } };

/** Minimal search-and-pick: types a query, taps a result, done — no full autocomplete library needed for two fields. */
function pickerField(label: string, hint: string, search: (query: string) => Promise<PickResult[]>): { root: HTMLElement; value: () => string | undefined } {
  let picked: PickResult | null = null;
  const input = h('input', { type: 'text', placeholder: 'Ketik Untuk Mencari…' }) as HTMLInputElement;
  const results = h('div', { class: 'ce-list' });
  const chosen = h('div', { class: 'ce-row-between', hidden: true });
  let timer: ReturnType<typeof setTimeout> | null = null;
  input.addEventListener('input', () => {
    if (timer) clearTimeout(timer);
    const query = input.value.trim();
    if (query.length < 2) { mount(results); return; }
    timer = setTimeout(() => {
      void search(query).then((items) => {
        mount(results, items.length ? items.map((item) => h('button', { type: 'button', class: 'ce-tab', onClick: () => {
          picked = item; input.value = ''; input.hidden = true; mount(results); chosen.hidden = false; chosen.replaceChildren(h('span', null, item.label), button('Ganti', { size: 'sm', variant: 'ghost', onClick: () => { picked = null; input.hidden = false; chosen.hidden = true; } }));
        } }, item.label)) : [h('small', { class: 'ce-muted' }, 'Tidak Ditemukan.')]);
      });
    }, 300);
  });
  return { root: h('div', { class: 'ce-field' }, h('label', null, label), input, results, chosen, h('small', { class: 'ce-hint' }, hint)), value: () => picked?.id };
}

function searchCustomers(query: string): Promise<PickResult[]> {
  return get<{ id: string; name: string; whatsapp_number: string }[]>('admin/customers?limit=5&q=' + encodeURIComponent(query)).then((res) => res.data.map((row) => ({ id: row.id, label: row.name + ' · ' + row.whatsapp_number })));
}
function searchDrivers(query: string): Promise<PickResult[]> {
  return get<{ id: string; driver_code: string; full_name: string }[]>('admin/drivers?limit=5&q=' + encodeURIComponent(query)).then((res) => res.data.map((row) => ({ id: row.id, label: row.driver_code + ' · ' + row.full_name })));
}

/** Plain-text end-of-shift report in the format the Admin Ops group already uses on WhatsApp (Cak Ed, 13 Nov 2026): manual items plus what the web knows about the shift's orders. */
export function shiftReportText(report: ShiftReport, name: string, web?: ShiftSummary | null): string {
  const lines = [dateOnly(report.business_date), '', name + ' ' + (report.shift_started_at ? clock(report.shift_started_at) : '--:--').replace(':', '.') + ' - ' + clock(report.submitted_at).replace(':', '.'), ''];
  lines.push(report.pending_order_count > 0 ? '• pending ' + report.pending_order_count : '• no pending');
  lines.push(report.saved_contact_count > 0 ? '• save contact ' + report.saved_contact_count : '• no save contact');
  if (report.cancel_break_count > 0) lines.push('• cancel break jum\'at ' + report.cancel_break_count);
  if (report.cancel_sudden_count > 0) lines.push('• cancel tbtb ' + report.cancel_sudden_count);
  if (report.cancel_break_count === 0 && report.cancel_sudden_count === 0) lines.push('• no cancel');
  lines.push(report.complaints.length > 0 ? '• komplain ' + report.complaints.length + ': ' + report.complaints.map((row) => row.reason).join('; ') : '• no komplain');
  lines.push(report.rejected_order_count > 0 ? '• penolakan ' + report.rejected_order_count : '• no penolakan');
  if (web) {
    lines.push('', 'Data website (order sejak masuk shift):', '• order selesai ' + web.completed_order_count);
    for (const row of web.cancelled_by_reason) lines.push('• batal ' + row.label.toLowerCase() + ' ' + row.total);
  }
  return lines.join('\n');
}

async function copyText(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast('Laporan Disalin.', 'success'); } catch { toast('Salin Manual Dari Kotak Teks.', 'info'); }
}

function complaintRow(row: Complaint, canResolve: boolean, onResolved: () => void): HTMLElement {
  const status = COMPLAINT_STATUS[row.status]!;
  return h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, row.reason), badge(status.label, status.tone),
      h('small', { class: 'ce-block' }, [row.customer_name ? 'Pelanggan: ' + row.customer_name : null, row.driver_name ? 'Driver: ' + row.driver_name : null].filter(Boolean).join(' · ') || '—'),
      h('div', { class: 'ce-doc-grid' }, authImage(row.evidence_file_id, 'Bukti Komplain'), row.resolution_file_id ? authImage(row.resolution_file_id, 'Bukti Penyelesaian') : null)),
    row.status === 'PROSES' && canResolve ? button('Tandai Selesai', { size: 'sm', icon: 'check', onClick: () => openResolveDialog(row.id, onResolved) }) : null);
}

function openResolveDialog(complaintId: string, onResolved: () => void): void {
  const proof = photoField('resolution', 'Bukti Penyelesaian', { required: true, hint: 'Foto Atau Tangkapan Layar Bukti Komplain Ini Sudah Selesai Ditangani.' });
  const submit = button('Simpan', { variant: 'primary', icon: 'check', type: 'submit' });
  const form = h('form', { class: 'ce-form', novalidate: true, onSubmit: (event: Event) => {
    event.preventDefault();
    if (!proof.value()) { proof.setError('Unggah Bukti Penyelesaian.'); return; }
    void withBusy(submit, async () => {
      await post('admin/staff/shift-complaints/' + complaintId + '/resolve', { resolution: proof.value() });
      toast('Komplain Ditandai Selesai.', 'success');
      dialog.close();
      onResolved();
    });
  } }, proof.root, h('div', { class: 'ce-dialog-foot' }, submit));
  const dialog = openDialog({ title: 'Tandai Komplain Selesai', variant: 'drawer', body: form });
}

function shiftReportCard(report: ShiftReport, canResolve: boolean, onResolved: () => void): HTMLElement {
  return card(dateOnly(report.business_date) + (report.display_name ? ' · ' + report.display_name : ''), [
    h('div', { class: 'ce-two' }, h('div', null, h('small', { class: 'ce-muted' }, 'Order Ditolak'), h('strong', { class: 'ce-block' }, String(report.rejected_order_count))),
      h('div', null, h('small', { class: 'ce-muted' }, 'Order Pending'), h('strong', { class: 'ce-block' }, String(report.pending_order_count)))),
    h('div', { class: 'ce-two' }, h('div', null, h('small', { class: 'ce-muted' }, 'Save Contact'), h('strong', { class: 'ce-block' }, String(report.saved_contact_count))),
      h('div', null, h('small', { class: 'ce-muted' }, 'Cancel Break Jum\'at / Tiba-Tiba'), h('strong', { class: 'ce-block' }, report.cancel_break_count + ' / ' + report.cancel_sudden_count))),
    report.complaints.length ? h('div', { class: 'ce-stack' }, report.complaints.map((row) => complaintRow(row, canResolve, onResolved))) : h('p', { class: 'ce-muted' }, 'Tidak Ada Komplain Pada Shift Ini.'),
    report.display_name ? button('Salin Laporan WhatsApp', { size: 'sm', variant: 'secondary', onClick: () => { void copyText(shiftReportText(report, report.display_name!)); } }) : null,
  ]);
}

let complaintSeq = 0;
/** Zero or more complaint tickets, built up before submit — each one expands into its own small form. */
function complaintBuilder(): { root: HTMLElement; collect: () => Promise<{ reason: string; customer_id?: string; driver_id?: string; evidence: string }[]> } {
  type Row = { key: number; reason: ReturnType<typeof field>; customerPicker: ReturnType<typeof pickerField>; driverPicker: ReturnType<typeof pickerField>; proof: ReturnType<typeof photoField>; root: HTMLElement };
  const rows: Row[] = [];
  const list = h('div', { class: 'ce-stack' });
  function addRow(): void {
    const key = complaintSeq++;
    const reason = field({ name: 'reason-' + key, label: 'Alasan Komplain', required: true, multiline: true, maxlength: 500, capitalize: true });
    const customerPicker = pickerField('Pelanggan (Opsional)', 'Cari Dari Data Pelanggan.', searchCustomers);
    const driverPicker = pickerField('Driver (Opsional)', 'Cari Dari Data Driver.', searchDrivers);
    const proof = photoField('evidence-' + key, 'Bukti Komplain', { required: true, hint: 'Foto Atau Tangkapan Layar Bukti Komplain.' });
    const remove = button('Hapus Komplain Ini', { variant: 'ghost', icon: 'cross', size: 'sm', onClick: () => { const index = rows.findIndex((row) => row.key === key); if (index >= 0) { rows[index]!.root.remove(); rows.splice(index, 1); } } });
    const root = card('Komplain', [reason.root, customerPicker.root, driverPicker.root, proof.root, remove]);
    rows.push({ key, reason, customerPicker, driverPicker, proof, root });
    list.append(root);
  }
  return {
    root: h('div', { class: 'ce-stack' }, list, button('+ Tambah Komplain', { variant: 'secondary', onClick: addRow })),
    collect: async () => {
      const out = [];
      for (const row of rows) {
        if (row.reason.value().length < 3) throw new Error('Isi Alasan Setiap Komplain Yang Ditambahkan.');
        if (!row.proof.value()) throw new Error('Unggah Bukti Untuk Setiap Komplain Yang Ditambahkan.');
        out.push({ reason: row.reason.value(), ...(row.customerPicker.value() ? { customer_id: row.customerPicker.value()! } : {}), ...(row.driverPicker.value() ? { driver_id: row.driverPicker.value()! } : {}), evidence: row.proof.value() });
      }
      return out;
    },
  };
}

function openCheckOutDialog(onDone: () => void): void {
  const rejected = field({ name: 'rejected_order_count', label: 'Jumlah Order Ditolak', type: 'number', required: true, value: '0', min: 0 });
  const pending = field({ name: 'pending_order_count', label: 'Jumlah Order Pending', type: 'number', required: true, value: '0', min: 0 });
  const savedContacts = field({ name: 'saved_contact_count', label: 'Save Contact (Nomor Pelanggan Disimpan Di HP)', type: 'number', required: true, value: '0', min: 0 });
  const cancelBreak = field({ name: 'cancel_break_count', label: 'Cancel Karena Break Jum\'at', type: 'number', required: true, value: '0', min: 0 });
  const cancelSudden = field({ name: 'cancel_sudden_count', label: 'Cancel Tiba-Tiba (Tbtb)', type: 'number', required: true, value: '0', min: 0 });
  const complaints = complaintBuilder();
  const summaryHost = h('div', { class: 'ce-stack' });
  let web: ShiftSummary | null = null;
  void get<ShiftSummary>('staff/attendance/shift-summary').then((res) => {
    web = res.data;
    mount(summaryHost, card('Data Dari Website (Otomatis)', [
      h('div', { class: 'ce-row-between' }, h('span', null, 'Order Selesai Sejak Masuk Shift'), h('strong', null, String(web.completed_order_count))),
      ...(web.cancelled_by_reason.length ? web.cancelled_by_reason.map((row) => h('div', { class: 'ce-row-between' }, h('span', null, 'Batal: ' + row.label), h('strong', null, String(row.total)))) : [h('small', { class: 'ce-muted' }, 'Belum Ada Order Dibatalkan.')]),
    ]));
  }).catch(() => { /* optional reference block; the form works without it */ });
  const submit = button('Absen Pulang', { variant: 'primary', icon: 'check', type: 'submit' });
  const form = h('form', { class: 'ce-form', novalidate: true, onSubmit: (event: Event) => {
    event.preventDefault();
    void withBusy(submit, async () => {
      let items;
      try { items = await complaints.collect(); } catch (error) { toast(error instanceof Error ? error.message : 'Lengkapi Dulu Komplain Yang Ditambahkan.', 'error'); return; }
      const { data } = await post<{ report: ShiftReport }>('staff/attendance/check-out', {
        rejected_order_count: Number(rejected.value()) || 0, pending_order_count: Number(pending.value()) || 0, saved_contact_count: Number(savedContacts.value()) || 0,
        cancel_break_count: Number(cancelBreak.value()) || 0, cancel_sudden_count: Number(cancelSudden.value()) || 0, complaints: items,
      });
      toast('Absen Pulang Tercatat.', 'success');
      const text = shiftReportText(data.report, web?.display_name ?? '', web);
      const box = h('textarea', { class: 'ce-input', rows: 12, readonly: true }) as HTMLTextAreaElement;
      box.value = text;
      const copy = button('Salin Laporan WhatsApp', { variant: 'primary', icon: 'check', onClick: () => { void copyText(text); } });
      mount(dialogBody, h('div', { class: 'ce-stack' }, h('p', { class: 'ce-muted' }, 'Absen Pulang Tercatat. Salin Laporan Ini Lalu Kirim Ke Grup WhatsApp.'), box, copy, button('Selesai', { variant: 'ghost', onClick: () => { dialog.close(); onDone(); } })));
    });
  } }, h('p', { class: 'ce-muted' }, 'Laporan Ini Wajib Diisi Setiap Pulang — Owner Memantau Order Ditolak/Pending Dan Komplain Tiap Shift. Data Website Terisi Otomatis, Isi Sisanya Manual.'),
    summaryHost, pending.root, rejected.root, savedContacts.root, cancelBreak.root, cancelSudden.root, h('h3', { class: 'ce-section-title' }, 'Komplain (Jika Ada)'), complaints.root, h('div', { class: 'ce-dialog-foot' }, submit));
  const dialogBody = h('div', null, form);
  const dialog = openDialog({ title: 'Laporan Akhir Shift', variant: 'drawer', dismissible: false, body: dialogBody });
}

/** Admin Ops self-service: clock in/out plus the mandatory end-of-shift report (Owner, 12 Okt 2026). */
export function renderStaffAttendance(host: HTMLElement, _app: AppContext): void {
  const statusHost = h('div', { class: 'ce-stack' });
  const historyHost = h('div', { class: 'ce-stack' });
  const slipsHost = h('div', { class: 'ce-stack' });

  async function loadStatus(): Promise<void> {
    mount(statusHost, skeleton(2));
    try {
      const { data } = await get<Today>('staff/attendance/today');
      const checkInBtn = button('Absen Masuk', { variant: 'primary', icon: 'check', full: true, onClick: (_e, target) => { void withBusy(target, async () => { await post('staff/attendance/check-in', {}); toast('Absen Masuk Tercatat.', 'success'); await loadStatus(); await loadHistory(); }); } });
      const checkOutBtn = button('Absen Pulang', { variant: 'secondary', icon: 'cross', full: true, onClick: () => openCheckOutDialog(() => { void loadStatus(); void loadHistory(); }) });
      mount(statusHost, card('Absensi Hari Ini', [
        h('div', { class: 'ce-row-between' }, h('span', null, 'Masuk'), data.checked_in ? badge(dateTime(data.checked_in.occurred_at), 'success') : badge('Belum Absen', 'neutral')),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Pulang'), data.checked_out ? badge(dateTime(data.checked_out.occurred_at), 'success') : badge('Belum Absen', 'neutral')),
        !data.checked_in ? checkInBtn : !data.checked_out ? checkOutBtn : h('p', { class: 'ce-muted' }, 'Absensi Hari Ini Selesai.'),
      ]));
    } catch (error) { mount(statusHost, errorState(error instanceof Error ? error.message : 'Status Absensi Tidak Dapat Dimuat.', () => { void loadStatus(); })); }
  }

  async function loadHistory(): Promise<void> {
    mount(historyHost, skeleton(3));
    try {
      const { data } = await get<ShiftReport[]>('staff/shift-reports?limit=15');
      if (!data.length) { mount(historyHost, emptyState('history', 'Belum Ada Laporan Shift', 'Laporan Akhir Shift Anda Akan Muncul Di Sini Setelah Absen Pulang.')); return; }
      mount(historyHost, data.map((report) => shiftReportCard(report, true, () => { void loadHistory(); })));
    } catch (error) { mount(historyHost, errorState(error instanceof Error ? error.message : 'Riwayat Tidak Dapat Dimuat.', () => { void loadHistory(); })); }
  }

  async function loadSlips(): Promise<void> {
    mount(slipsHost, skeleton(2));
    try {
      const { data } = await get<PayrollSlip[]>('staff/payroll-slips');
      if (!data.length) { mount(slipsHost, emptyState('wallet', 'Belum Ada Slip Gaji', 'Slip Gaji Anda Akan Muncul Di Sini Setelah Dibuat Admin Keuangan.')); return; }
      mount(slipsHost, dataTable([{ label: 'Periode', title: true }, { label: 'Kehadiran', num: true }, { label: 'Total', num: true }, { label: 'Status' }],
        data.map((slip) => [slip.period_month, slip.attendance_days + ' hari', rupiah(slip.total_amount), badge(SLIP_STATUS[slip.status]!.label, SLIP_STATUS[slip.status]!.tone)])));
    } catch (error) { mount(slipsHost, errorState(error instanceof Error ? error.message : 'Slip Gaji Tidak Dapat Dimuat.', () => { void loadSlips(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    pageHead('Absensi', 'Absen Masuk Dan Pulang, Lengkap Dengan Laporan Akhir Shift Untuk Owner.'),
    statusHost,
    h('h2', { class: 'ce-section-title' }, 'Slip Gaji Saya'), slipsHost,
    h('h2', { class: 'ce-section-title' }, 'Riwayat Laporan Shift'), historyHost));
  void loadStatus();
  void loadHistory();
  void loadSlips();
}
