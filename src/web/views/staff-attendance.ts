import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, field, openDialog, pageHead, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { dateOnly, dateTime, rupiah } from '../ui/format.js';
import { photoField } from './register.js';

type Today = { checked_in: { occurred_at: string } | null; checked_out: { occurred_at: string } | null };
type Complaint = { id: string; reason: string; customer_id: string | null; customer_name: string | null; driver_id: string | null; driver_name: string | null; evidence_file_id: string; resolution_file_id: string | null; status: 'PROSES' | 'CLEAR'; resolved_at: string | null };
type ShiftReport = { id: string; business_date: string; rejected_order_count: number; pending_order_count: number; submitted_at: string; complaints: Complaint[]; display_name?: string | null };
type PayrollSlip = { id: string; slip_number: string; period_month: string; attendance_days: number; daily_rate: number; base_amount: number; incentive_amount: number; total_amount: number; status: 'DRAFT' | 'PAID' | 'VOID'; pay_proof_file_id: string | null; paid_at: string | null; created_at: string };
type PickResult = { id: string; label: string };

const COMPLAINT_STATUS: Record<string, { label: string; tone: Tone }> = { PROSES: { label: 'Diproses', tone: 'warning' }, CLEAR: { label: 'Selesai', tone: 'success' } };
const SLIP_STATUS: Record<string, { label: string; tone: Tone }> = { DRAFT: { label: 'Draf', tone: 'neutral' }, PAID: { label: 'Dibayar', tone: 'success' }, VOID: { label: 'Dibatalkan', tone: 'danger' } };

/** Minimal search-and-pick: types a query, taps a result, done — no full autocomplete library needed for two fields. */
function pickerField(label: string, hint: string, search: (query: string) => Promise<PickResult[]>): { root: HTMLElement; value: () => string | undefined } {
  let picked: PickResult | null = null;
  const input = h('input', { type: 'text', placeholder: 'Ketik untuk mencari…' }) as HTMLInputElement;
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
        } }, item.label)) : [h('small', { class: 'ce-muted' }, 'Tidak ditemukan.')]);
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

function complaintRow(row: Complaint, canResolve: boolean, onResolved: () => void): HTMLElement {
  const status = COMPLAINT_STATUS[row.status]!;
  return h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, row.reason), badge(status.label, status.tone),
      h('small', { class: 'ce-block' }, [row.customer_name ? 'Pelanggan: ' + row.customer_name : null, row.driver_name ? 'Driver: ' + row.driver_name : null].filter(Boolean).join(' · ') || '—'),
      h('div', { class: 'ce-doc-grid' }, authImage(row.evidence_file_id, 'Bukti komplain'), row.resolution_file_id ? authImage(row.resolution_file_id, 'Bukti penyelesaian') : null)),
    row.status === 'PROSES' && canResolve ? button('Tandai selesai', { size: 'sm', icon: 'check', onClick: () => openResolveDialog(row.id, onResolved) }) : null);
}

function openResolveDialog(complaintId: string, onResolved: () => void): void {
  const proof = photoField('resolution', 'Bukti penyelesaian', { required: true, hint: 'Foto atau tangkapan layar bukti komplain ini sudah selesai ditangani.' });
  const submit = button('Simpan', { variant: 'primary', icon: 'check', type: 'submit' });
  const form = h('form', { class: 'ce-form', novalidate: true, onSubmit: (event: Event) => {
    event.preventDefault();
    if (!proof.value()) { proof.setError('Unggah bukti penyelesaian.'); return; }
    void withBusy(submit, async () => {
      await post('admin/staff/shift-complaints/' + complaintId + '/resolve', { resolution: proof.value() });
      toast('Komplain ditandai selesai.', 'success');
      dialog.close();
      onResolved();
    });
  } }, proof.root, h('div', { class: 'ce-dialog-foot' }, submit));
  const dialog = openDialog({ title: 'Tandai komplain selesai', variant: 'drawer', body: form });
}

function shiftReportCard(report: ShiftReport, canResolve: boolean, onResolved: () => void): HTMLElement {
  return card(dateOnly(report.business_date) + (report.display_name ? ' · ' + report.display_name : ''), [
    h('div', { class: 'ce-two' }, h('div', null, h('small', { class: 'ce-muted' }, 'Order ditolak'), h('strong', { class: 'ce-block' }, String(report.rejected_order_count))),
      h('div', null, h('small', { class: 'ce-muted' }, 'Order pending'), h('strong', { class: 'ce-block' }, String(report.pending_order_count)))),
    report.complaints.length ? h('div', { class: 'ce-stack' }, report.complaints.map((row) => complaintRow(row, canResolve, onResolved))) : h('p', { class: 'ce-muted' }, 'Tidak ada komplain pada shift ini.'),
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
    const reason = field({ name: 'reason-' + key, label: 'Alasan komplain', required: true, multiline: true, maxlength: 500, capitalize: true });
    const customerPicker = pickerField('Pelanggan (opsional)', 'Cari dari data pelanggan.', searchCustomers);
    const driverPicker = pickerField('Driver (opsional)', 'Cari dari data driver.', searchDrivers);
    const proof = photoField('evidence-' + key, 'Bukti komplain', { required: true, hint: 'Foto atau tangkapan layar bukti komplain.' });
    const remove = button('Hapus komplain ini', { variant: 'ghost', icon: 'cross', size: 'sm', onClick: () => { const index = rows.findIndex((row) => row.key === key); if (index >= 0) { rows[index]!.root.remove(); rows.splice(index, 1); } } });
    const root = card('Komplain', [reason.root, customerPicker.root, driverPicker.root, proof.root, remove]);
    rows.push({ key, reason, customerPicker, driverPicker, proof, root });
    list.append(root);
  }
  return {
    root: h('div', { class: 'ce-stack' }, list, button('+ Tambah komplain', { variant: 'secondary', onClick: addRow })),
    collect: async () => {
      const out = [];
      for (const row of rows) {
        if (row.reason.value().length < 3) throw new Error('Isi alasan setiap komplain yang ditambahkan.');
        if (!row.proof.value()) throw new Error('Unggah bukti untuk setiap komplain yang ditambahkan.');
        out.push({ reason: row.reason.value(), ...(row.customerPicker.value() ? { customer_id: row.customerPicker.value()! } : {}), ...(row.driverPicker.value() ? { driver_id: row.driverPicker.value()! } : {}), evidence: row.proof.value() });
      }
      return out;
    },
  };
}

function openCheckOutDialog(onDone: () => void): void {
  const rejected = field({ name: 'rejected_order_count', label: 'Jumlah order ditolak', type: 'number', required: true, value: '0', min: 0 });
  const pending = field({ name: 'pending_order_count', label: 'Jumlah order pending', type: 'number', required: true, value: '0', min: 0 });
  const complaints = complaintBuilder();
  const submit = button('Absen pulang', { variant: 'primary', icon: 'check', type: 'submit' });
  const form = h('form', { class: 'ce-form', novalidate: true, onSubmit: (event: Event) => {
    event.preventDefault();
    void withBusy(submit, async () => {
      let items;
      try { items = await complaints.collect(); } catch (error) { toast(error instanceof Error ? error.message : 'Lengkapi dulu komplain yang ditambahkan.', 'error'); return; }
      await post('staff/attendance/check-out', { rejected_order_count: Number(rejected.value()) || 0, pending_order_count: Number(pending.value()) || 0, complaints: items });
      toast('Absen pulang tercatat.', 'success');
      dialog.close();
      onDone();
    });
  } }, h('p', { class: 'ce-muted' }, 'Laporan ini wajib diisi setiap pulang — Owner memantau order ditolak/pending dan komplain tiap shift.'),
    rejected.root, pending.root, h('h3', { class: 'ce-section-title' }, 'Komplain (jika ada)'), complaints.root, h('div', { class: 'ce-dialog-foot' }, submit));
  const dialog = openDialog({ title: 'Laporan akhir shift', variant: 'drawer', dismissible: false, body: form });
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
      const checkInBtn = button('Absen masuk', { variant: 'primary', icon: 'check', full: true, onClick: (_e, target) => { void withBusy(target, async () => { await post('staff/attendance/check-in', {}); toast('Absen masuk tercatat.', 'success'); await loadStatus(); await loadHistory(); }); } });
      const checkOutBtn = button('Absen pulang', { variant: 'secondary', icon: 'cross', full: true, onClick: () => openCheckOutDialog(() => { void loadStatus(); void loadHistory(); }) });
      mount(statusHost, card('Absensi hari ini', [
        h('div', { class: 'ce-row-between' }, h('span', null, 'Masuk'), data.checked_in ? badge(dateTime(data.checked_in.occurred_at), 'success') : badge('Belum absen', 'neutral')),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Pulang'), data.checked_out ? badge(dateTime(data.checked_out.occurred_at), 'success') : badge('Belum absen', 'neutral')),
        !data.checked_in ? checkInBtn : !data.checked_out ? checkOutBtn : h('p', { class: 'ce-muted' }, 'Absensi hari ini selesai.'),
      ]));
    } catch (error) { mount(statusHost, errorState(error instanceof Error ? error.message : 'Status absensi tidak dapat dimuat.', () => { void loadStatus(); })); }
  }

  async function loadHistory(): Promise<void> {
    mount(historyHost, skeleton(3));
    try {
      const { data } = await get<ShiftReport[]>('staff/shift-reports?limit=15');
      if (!data.length) { mount(historyHost, emptyState('history', 'Belum ada laporan shift', 'Laporan akhir shift Anda akan muncul di sini setelah absen pulang.')); return; }
      mount(historyHost, data.map((report) => shiftReportCard(report, true, () => { void loadHistory(); })));
    } catch (error) { mount(historyHost, errorState(error instanceof Error ? error.message : 'Riwayat tidak dapat dimuat.', () => { void loadHistory(); })); }
  }

  async function loadSlips(): Promise<void> {
    mount(slipsHost, skeleton(2));
    try {
      const { data } = await get<PayrollSlip[]>('staff/payroll-slips');
      if (!data.length) { mount(slipsHost, emptyState('wallet', 'Belum ada slip gaji', 'Slip gaji Anda akan muncul di sini setelah dibuat Admin Keuangan.')); return; }
      mount(slipsHost, dataTable([{ label: 'Periode', title: true }, { label: 'Kehadiran', num: true }, { label: 'Total', num: true }, { label: 'Status' }],
        data.map((slip) => [slip.period_month, slip.attendance_days + ' hari', rupiah(slip.total_amount), badge(SLIP_STATUS[slip.status]!.label, SLIP_STATUS[slip.status]!.tone)])));
    } catch (error) { mount(slipsHost, errorState(error instanceof Error ? error.message : 'Slip gaji tidak dapat dimuat.', () => { void loadSlips(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    pageHead('Absensi', 'Absen masuk dan pulang, lengkap dengan laporan akhir shift untuk Owner.'),
    statusHost,
    h('h2', { class: 'ce-section-title' }, 'Slip gaji saya'), slipsHost,
    h('h2', { class: 'ce-section-title' }, 'Riwayat laporan shift'), historyHost));
  void loadStatus();
  void loadHistory();
  void loadSlips();
}
