import type { AppContext, Identity } from '../session.js';
import { numberStepper } from '../ui/number-stepper.js';
import { get, post, type ApiError } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, field, openDialog, pageHead, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage } from '../ui/files.js';
import { clock, dateOnly, dateTime, rupiah } from '../ui/format.js';
import { liveRefresh } from '../ui/realtime.js';
import { bestPosition } from '../ui/best-position.js';
import { opsPayBlock, type OpsPayParts } from '../ui/ops-pay.js';
import { openLocationPermissionDialog, type Office } from './location-permission.js';
import { photoField } from './register.js';

/** `report_on_phone`: the report is written on HP Cak Ed and Absen Pulang waits for it; otherwise the form opens with Absen Pulang. */
/** How long Absen waits for an accurate position before it goes with the best one heard. */
const OFFICE_GPS_WAIT_MS = 8_000;
/** The position to send with Absen while Lokasi Kantor is set; nothing when the phone gave none, and the server says why it refuses. */
const officePosition = async (needed: boolean) => (needed ? await bestPosition(OFFICE_GPS_WAIT_MS) ?? {} : {});
const distanceText = (checkIn: number | null | undefined, checkOut: number | null | undefined): string | null =>
  [checkIn == null ? null : 'Masuk ' + checkIn + ' m', checkOut == null ? null : 'Pulang ' + checkOut + ' m'].filter(Boolean).join(' · ') || null;
type Today = { office: Office | null; report_on_phone: boolean; report_done: boolean; checked_in: { occurred_at: string } | null; checked_out: { occurred_at: string } | null };
type Complaint = { id: string; reason: string; customer_id: string | null; customer_name: string | null; driver_id: string | null; driver_name: string | null; order_code: string | null; target: ComplaintTarget | null; admin_name: string | null; evidence_file_id: string; resolution_file_id: string | null; status: 'PROSES' | 'CLEAR'; resolved_at: string | null };
type ShiftReport = { id: string; business_date: string; rejected_order_count: number; pending_order_count: number; saved_contact_count: number; cancels: { reason: string; count: number }[]; shift_started_at: string | null; submitted_at: string; checked_out_at?: string | null; check_in_distance_m?: number | null; check_out_distance_m?: number | null; complaints: Complaint[]; display_name?: string | null };
type ShiftSummary = { display_name: string; shift_started_at: string; completed_order_count: number; cancelled_by_reason: { code: string | null; label: string; total: number }[] };
type PayrollSlip = { id: string; slip_number: string; period_month: string; attendance_days: number; daily_rate: number; base_amount: number; incentive_amount: number; total_amount: number; status: 'DRAFT' | 'PAID' | 'VOID'; pay_proof_file_id: string | null; paid_at: string | null; created_at: string } & OpsPayParts;
type PickResult = { id: string; label: string };
type CustomerResult = { id: string; name: string; whatsapp_number: string };
type OrderResult = { id: string; order_code: string; created_at: string; driver: PickResult | null };
type ComplaintTarget = 'DRIVER' | 'ADMIN' | 'SYSTEM';
const TARGETS: { code: ComplaintTarget; label: string }[] = [{ code: 'DRIVER', label: 'Driver' }, { code: 'ADMIN', label: 'Admin' }, { code: 'SYSTEM', label: 'Sistem' }];

const COMPLAINT_STATUS: Record<string, { label: string; tone: Tone }> = { PROSES: { label: 'Diproses', tone: 'warning' }, CLEAR: { label: 'Selesai', tone: 'success' } };
const SLIP_STATUS: Record<string, { label: string; tone: Tone }> = { DRAFT: { label: 'Draf', tone: 'neutral' }, PAID: { label: 'Dibayar', tone: 'success' }, VOID: { label: 'Dibatalkan', tone: 'danger' } };

let comboSeq = 0;
/**
 * A field with its choices in a list joined to it (Cak Ed, 24 Des 2026). Typed: choices appear while typing, from
 * `minLength` digits. Not typed: tapping the field opens the whole list. Editing the text drops what was chosen.
 */
function comboField<T>(label: string, options: { placeholder: string; typed?: { minLength: number }; load: (query: string) => Promise<T[]>; text: (item: T) => string; empty: string; onChange: (item: T | null) => void }): { root: HTMLElement; input: HTMLInputElement; value: () => T | null; clear: () => void } {
  const id = 'combo-' + ++comboSeq;
  let picked: T | null = null;
  let timer = 0;
  let token = 0;
  const input = h('input', { id, type: 'text', placeholder: options.placeholder, autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': id + '-list',
    ...(options.typed ? { inputmode: 'numeric' } : { readonly: true }) }) as HTMLInputElement;
  const dropdown = h('div', { class: 'ce-combo-dropdown ce-combo-attached', id: id + '-list', role: 'listbox', hidden: true });
  const wrap = h('div', { class: 'ce-combo-wrap' }, input, dropdown);
  const close = () => { token += 1; dropdown.hidden = true; wrap.classList.remove('is-open'); input.setAttribute('aria-expanded', 'false'); };
  const pick = (item: T) => { picked = item; input.value = options.text(item); close(); options.onChange(item); };
  const show = (nodes: HTMLElement[]) => { mount(dropdown, nodes); dropdown.hidden = false; wrap.classList.add('is-open'); input.setAttribute('aria-expanded', 'true'); dropdown.scrollIntoView?.({ block: 'nearest' }); };
  const open = async () => {
    const mine = ++token;
    const items = await options.load(input.value.trim()).catch(() => null);
    if (mine !== token) return;
    show(items?.length ? items.map((item) => h('button', { type: 'button', class: 'ce-combo-option', role: 'option', onMouseDown: (event: MouseEvent) => event.preventDefault(), onClick: () => pick(item) }, options.text(item)))
      : [h('div', { class: 'ce-combo-empty' }, items ? options.empty : 'Data Tidak Dapat Dimuat.')]);
  };
  if (options.typed) {
    input.addEventListener('input', () => {
      window.clearTimeout(timer);
      if (picked) { picked = null; options.onChange(null); }
      if (input.value.replace(/\D/g, '').length < options.typed!.minLength) { close(); return; }
      timer = window.setTimeout(() => { void open(); }, 250);
    });
  } else input.addEventListener('click', () => { if (dropdown.hidden) void open(); else close(); });
  input.addEventListener('blur', close);
  return { root: h('div', { class: 'ce-field' }, h('label', { for: id }, label), wrap), input, value: () => picked, clear: () => { picked = null; input.value = ''; close(); } };
}

const localNumber = (whatsapp: string): string => whatsapp.replace(/^\+?62/, '0');
const readOnlyField = (label: string): { root: HTMLElement; input: HTMLInputElement } => {
  const id = 'combo-' + ++comboSeq;
  const input = h('input', { id, type: 'text', disabled: true }) as HTMLInputElement;
  return { root: h('div', { class: 'ce-field', hidden: true }, h('label', { for: id }, label), input), input };
};

/** Two fixed shifts (Cak Ed, 15 Nov 2026): a check-in before 12.00 Jakarta time is Shift 1, otherwise Shift 2. */
const SHIFTS = [{ no: 1, hours: '07.00 - 14.30' }, { no: 2, hours: '14.30 - 22.00' }] as const;
const CANCEL_REASONS: { code: string; label: string }[] = [
  { code: 'BREAK_JUMAT', label: 'Break Jum\'at' }, { code: 'TIBA_TIBA', label: 'Tiba-Tiba (Tbtb)' }, { code: 'CUSTOMER_BATAL', label: 'Customer Batal' },
  { code: 'DRIVER_TIDAK_ADA', label: 'Driver Tidak Ada' }, { code: 'LAINNYA', label: 'Lainnya' },
];
const cancelLabel = (code: string): string => CANCEL_REASONS.find((item) => item.code === code)?.label ?? code;
const upperFirst = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);
export function shiftOf(startedAt: string | null | undefined): (typeof SHIFTS)[number] {
  const hour = startedAt ? Number(new Date(startedAt).toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Jakarta' })) : 7;
  return hour < 12 ? SHIFTS[0] : SHIFTS[1];
}
const shiftLabel = (startedAt: string | null | undefined): string => { const shift = shiftOf(startedAt); return 'Shift ' + shift.no + ' (' + shift.hours + ')'; };

/** Plain-text end-of-shift report in the format the Admin Ops group already uses on WhatsApp (Cak Ed, 13 Nov 2026): manual items plus what the web knows about the shift's orders. Every line starts with a capital letter (15 Nov 2026). */
export function shiftReportText(report: ShiftReport, name: string, web?: ShiftSummary | null): string {
  const lines = [dateOnly(report.business_date), '', upperFirst(name) + ' - ' + shiftLabel(report.shift_started_at), ''];
  lines.push(report.pending_order_count > 0 ? '• Pending ' + report.pending_order_count : '• No pending');
  lines.push(report.saved_contact_count > 0 ? '• Save contact ' + report.saved_contact_count : '• No save contact');
  if (report.cancels.length) for (const item of report.cancels) lines.push('• Cancel ' + cancelLabel(item.reason).toLowerCase() + ' ' + item.count);
  else lines.push('• No cancel');
  lines.push(report.complaints.length > 0 ? '• Komplain ' + report.complaints.length + ': ' + report.complaints.map((row) => upperFirst(row.reason) + [targetLabel(row), row.order_code ? 'Order ' + row.order_code : null].filter(Boolean).map((part) => ' (' + part + ')').join('')).join('; ') : '• No komplain');
  lines.push(report.rejected_order_count > 0 ? '• Penolakan ' + report.rejected_order_count : '• No penolakan');
  if (web) {
    lines.push('', 'Data website (order sejak masuk shift):', '• Order selesai ' + web.completed_order_count);
    for (const row of web.cancelled_by_reason) lines.push('• Batal ' + row.label.toLowerCase() + ' ' + row.total);
  }
  return lines.join('\n');
}

async function copyText(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast('Laporan Disalin.', 'success'); } catch { toast('Salin Manual Dari Kotak Teks.', 'info'); }
}

/** "Driver: Budi", "Admin: Rina" or "Sistem"; nothing for complaints saved before the target existed. */
const targetLabel = (row: Complaint): string | null => row.target === 'DRIVER' ? 'Driver: ' + (row.driver_name ?? '—') : row.target === 'ADMIN' ? 'Admin: ' + (row.admin_name ?? '—') : row.target === 'SYSTEM' ? 'Sistem' : null;

function complaintRow(row: Complaint, canResolve: boolean, onResolved: () => void): HTMLElement {
  const status = COMPLAINT_STATUS[row.status]!;
  return h('article', { class: 'ce-list-item' },
    h('div', null, h('strong', null, row.reason), badge(status.label, status.tone),
      h('small', { class: 'ce-block' }, [row.order_code ? 'Order: ' + row.order_code : null, targetLabel(row), row.customer_name ? 'Pelanggan: ' + row.customer_name : null, row.driver_name && row.target !== 'DRIVER' ? 'Driver: ' + row.driver_name : null].filter(Boolean).join(' · ') || '—'),
      h('div', { class: 'ce-doc-grid' }, authImage(row.evidence_file_id, 'Bukti Komplain'), row.resolution_file_id ? authImage(row.resolution_file_id, 'Bukti Penyelesaian') : null)),
    row.status === 'PROSES' && canResolve ? button('Tandai Selesai', { size: 'sm', icon: 'check', onClick: () => openResolveDialog(row.id, onResolved) }) : null);
}

function openResolveDialog(complaintId: string, onResolved: () => void): void {
  const proof = photoField('resolution', 'Bukti Penyelesaian', { required: true });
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
      h('div', null, h('small', { class: 'ce-muted' }, 'Cancel'), h('strong', { class: 'ce-block' }, report.cancels.length ? report.cancels.map((item) => cancelLabel(item.reason) + ' ' + item.count).join(', ') : '0'))),
    distanceText(report.check_in_distance_m, report.check_out_distance_m) ? h('small', { class: 'ce-block ce-muted' }, 'Jarak Dari Kantor: ' + distanceText(report.check_in_distance_m, report.check_out_distance_m)) : null,
    report.complaints.length ? h('div', { class: 'ce-stack' }, report.complaints.map((row) => complaintRow(row, canResolve, onResolved))) : h('p', { class: 'ce-muted ce-keep' }, 'Tidak Ada Komplain Pada Shift Ini.'),
    report.display_name ? button('Salin Laporan WhatsApp', { size: 'sm', variant: 'secondary', onClick: () => { void copyText(shiftReportText(report, report.display_name!)); } }) : null,
  ]);
}

/** Where the Pelanggan and Order fields get their choices: the phone has its own routes, its account may not read the admin data. */
const complaintSearch = (onDutyPhone: boolean) => ({
  customers: (query: string): Promise<CustomerResult[]> => get<CustomerResult[]>((onDutyPhone ? 'staff/duty/search?kind=customer&q=' : 'staff/attendance/customer-search?q=') + encodeURIComponent(query.replace(/\D/g, ''))).then((res) => res.data),
  orders: (customerId: string): Promise<OrderResult[]> => get<OrderResult[]>((onDutyPhone ? 'staff/duty/search?kind=orders&customer_id=' : 'staff/attendance/customer-orders?customer_id=') + encodeURIComponent(customerId)).then((res) => res.data),
});

let complaintSeq = 0;
type ComplaintDraft = { reason: string; customer_id?: string; driver_id?: string; order_id?: string; target: ComplaintTarget; evidence: string };
/** Zero or more complaint tickets, built up before submit — each one expands into its own small form: Pelanggan (by
 * WhatsApp number), their Order, Target Komplain, the Driver of that order or the admin on duty (both filled in by
 * themselves, not editable), Bukti, and Alasan Komplain last (Cak Ed, 24 Des 2026). */
function complaintBuilder(onDutyPhone: boolean): { root: HTMLElement; started: () => boolean; setAdmin: (name: string) => void; collect: () => Promise<ComplaintDraft[]> } {
  type Row = { key: number; target: () => ComplaintTarget | null; admin: HTMLInputElement; customer: () => CustomerResult | null; order: () => OrderResult | null; reason: ReturnType<typeof field>; proof: ReturnType<typeof photoField>; root: HTMLElement };
  const rows: Row[] = [];
  const list = h('div', { class: 'ce-stack' });
  const search = complaintSearch(onDutyPhone);
  let adminName = '';
  function addRow(): void {
    const key = complaintSeq++;
    let target: ComplaintTarget | null = null;
    const driver = readOnlyField('Driver');
    const admin = readOnlyField('Admin OPS Yang Bertugas');
    admin.input.value = adminName;
    const paintDriver = () => { const chosen = order.value(); driver.input.value = chosen ? (chosen.driver?.label ?? 'Order Ini Belum Ada Driver') : 'Pilih Order Dulu'; };
    const customer = comboField<CustomerResult>('Pelanggan', { placeholder: 'Ketik Nomor WhatsApp…', typed: { minLength: 4 }, load: search.customers, empty: 'Nomor Tidak Ditemukan.',
      text: (item) => localNumber(item.whatsapp_number) + ' - ' + item.name, onChange: () => { order.clear(); paintDriver(); } });
    const order = comboField<OrderResult>('Order', { placeholder: 'Pilih Order', empty: 'Pelanggan Ini Belum Punya Order.',
      load: async () => { const chosen = customer.value(); return chosen ? search.orders(chosen.id) : []; },
      text: (item) => item.order_code + ' - ' + dateTime(item.created_at), onChange: () => paintDriver() });
    order.input.addEventListener('click', () => { if (!customer.value()) customer.input.focus(); });
    paintDriver();
    const targets = h('div', { class: 'ce-target-picker', role: 'group', 'aria-label': 'Target Komplain' }, TARGETS.map((item) => h('button', { type: 'button', 'aria-pressed': 'false', onClick: (event: Event) => {
      target = item.code;
      for (const node of Array.from(targets.children)) node.setAttribute('aria-pressed', String(node === event.currentTarget));
      driver.root.hidden = target !== 'DRIVER';
      admin.root.hidden = target !== 'ADMIN';
    } }, item.label)));
    const proof = photoField('evidence-' + key, 'Bukti Komplain', { required: true });
    const reason = field({ name: 'reason-' + key, label: 'Alasan Komplain', required: true, multiline: true, maxlength: 500, capitalize: true });
    const remove = button('Hapus Komplain Ini', { variant: 'ghost', icon: 'cross', size: 'sm', onClick: () => { const index = rows.findIndex((row) => row.key === key); if (index >= 0) { rows[index]!.root.remove(); rows.splice(index, 1); } } });
    const root = card('Komplain', [customer.root, order.root, h('div', { class: 'ce-field' }, h('label', null, 'Target Komplain'), targets), driver.root, admin.root, proof.root, reason.root, remove]);
    rows.push({ key, target: () => target, admin: admin.input, customer: customer.value, order: order.value, reason, proof, root });
    list.append(root);
  }
  return {
    started: () => rows.length > 0,
    setAdmin: (name) => { adminName = name; for (const row of rows) row.admin.value = name; },
    root: h('div', { class: 'ce-stack' }, list, button('+ Tambah Komplain', { variant: 'secondary', onClick: addRow })),
    collect: async () => {
      const out: ComplaintDraft[] = [];
      for (const row of rows) {
        const target = row.target();
        const order = row.order();
        const customer = row.customer();
        if (!target) throw new Error('Pilih Target Komplain Di Setiap Komplain.');
        if (target === 'DRIVER' && !order?.driver) throw new Error('Komplain Driver Perlu Order Yang Sudah Ada Drivernya.');
        if (row.reason.value().length < 3) throw new Error('Isi Alasan Setiap Komplain Yang Ditambahkan.');
        if (!row.proof.value()) throw new Error('Unggah Bukti Untuk Setiap Komplain Yang Ditambahkan.');
        out.push({ reason: row.reason.value(), target, ...(customer ? { customer_id: customer.id } : {}), ...(order ? { order_id: order.id } : {}), ...(target === 'DRIVER' ? { driver_id: order!.driver!.id } : {}), evidence: row.proof.value() });
      }
      return out;
    },
  };
}

/** Cancel section of the report (Cak Ed, 15 Nov 2026): tap a reason button to add a count for it; a reason already picked
 * disappears from the buttons until its row is removed, so each reason appears once. All optional. */
function cancelBuilder(): { root: HTMLElement; started: () => boolean; collect: () => { reason: string; count: number }[] } {
  const rows = new Map<string, HTMLInputElement>();
  const picker = h('div', { class: 'ce-cancel-picker', role: 'group', 'aria-label': 'Pilih Alasan Cancel' });
  const list = h('div', { class: 'ce-stack' });
  function paint(): void {
    const free = CANCEL_REASONS.filter((item) => !rows.has(item.code));
    mount(picker, free.map((item) => h('button', { type: 'button', onClick: () => add(item.code) }, '+ ' + item.label)));
    picker.hidden = free.length === 0;
  }
  function add(code: string): void {
    const input = h('input', { type: 'number', min: 0, inputmode: 'numeric', placeholder: 'Jumlah', 'aria-label': 'Jumlah Cancel ' + cancelLabel(code) }) as HTMLInputElement;
    const row = h('div', { class: 'ce-cancel-row' }, h('strong', null, cancelLabel(code)), numberStepper(input),
      button('Hapus', { size: 'sm', variant: 'ghost', onClick: () => { rows.delete(code); row.remove(); paint(); } }));
    rows.set(code, input);
    list.append(row);
    paint();
    input.focus();
  }
  paint();
  return {
    started: () => rows.size > 0,
    root: h('div', { class: 'ce-field' }, h('label', null, 'Cancel (Opsional)'), list, picker, h('small', { class: 'ce-hint ce-desc-hide' }, 'Pilih Alasan Cancel Lalu Isi Jumlahnya. Alasan Yang Sudah Dipilih Tidak Muncul Lagi.')),
    collect: () => [...rows.entries()].map(([reason, input]) => ({ reason, count: Math.floor(Number(input.value)) })).filter((item) => item.count > 0),
  };
}

/** The end-of-shift report: sent from HP Cak Ed for the admin on duty, or, while that phone is not in use, together with Absen Pulang. */
export function openShiftReportDialog(options: { onDutyPhone: boolean; atOffice?: boolean; onDone: () => void }): void {
  const { onDutyPhone, onDone } = options;
  const rejected = field({ name: 'rejected_order_count', label: 'Jumlah Order Ditolak (Opsional)', type: 'number', min: 0 });
  const pending = field({ name: 'pending_order_count', label: 'Jumlah Order Pending (Opsional)', type: 'number', min: 0 });
  const savedContacts = field({ name: 'saved_contact_count', label: 'Save Contact (Nomor Pelanggan Disimpan Di HP)', type: 'number', required: true, min: 0, hint: 'Wajib Diisi. Isi 0 Jika Tidak Ada.' });
  const cancels = cancelBuilder();
  const complaints = complaintBuilder(onDutyPhone);
  const summaryHost = h('div', { class: 'ce-stack' });
  let web: ShiftSummary | null = null;
  void get<ShiftSummary>(onDutyPhone ? 'staff/duty/shift-summary' : 'staff/attendance/shift-summary').then((res) => {
    web = res.data;
    complaints.setAdmin(web.display_name);
    mount(summaryHost, card('Data Dari Website (Otomatis)', [
      h('div', { class: 'ce-row-between' }, h('span', null, 'Order Selesai Sejak Masuk Shift'), h('strong', null, String(web.completed_order_count))),
      ...(web.cancelled_by_reason.length ? web.cancelled_by_reason.map((row) => h('div', { class: 'ce-row-between' }, h('span', null, 'Batal: ' + row.label), h('strong', null, String(row.total)))) : [h('small', { class: 'ce-muted' }, 'Belum Ada Order Dibatalkan.')]),
    ]));
  }).catch(() => { /* optional reference block; the form works without it */ });
  const submit = button(onDutyPhone ? 'Kirim Laporan' : 'Absen Pulang', { variant: 'primary', icon: 'check', type: 'submit' });
  const form = h('form', { class: 'ce-form ce-shift-report', novalidate: true, onSubmit: (event: Event) => {
    event.preventDefault();
    if (savedContacts.value().trim() === '') { savedContacts.setError('Isi Jumlah Save Contact (Isi 0 Jika Tidak Ada).'); return; }
    void withBusy(submit, async () => {
      let items;
      try { items = await complaints.collect(); } catch (error) { toast(error instanceof Error ? error.message : 'Lengkapi Dulu Komplain Yang Ditambahkan.', 'error'); return; }
      const position = await officePosition(!onDutyPhone && Boolean(options.atOffice));
      const { data } = await post<{ report: ShiftReport }>(onDutyPhone ? 'staff/duty/report' : 'staff/attendance/check-out', {
        ...position,
        rejected_order_count: Number(rejected.value()) || 0, pending_order_count: Number(pending.value()) || 0, saved_contact_count: Number(savedContacts.value()) || 0,
        cancels: cancels.collect(), complaints: items,
      });
      toast(onDutyPhone ? 'Laporan Shift Tersimpan.' : 'Absen Pulang Tercatat.', 'success');
      const text = shiftReportText(data.report, web?.display_name ?? '', web);
      const box = h('textarea', { class: 'ce-input', rows: 12, readonly: true }) as HTMLTextAreaElement;
      box.value = text;
      dialog.close();
      const result = openDialog({ title: 'Laporan Akhir Shift', variant: 'modal', body: h('div', { class: 'ce-stack' }, h('p', { class: 'ce-muted ce-keep' }, onDutyPhone ? 'Laporan Tersimpan. Salin Lalu Kirim Ke Grup WhatsApp, Kemudian Absen Pulang Di Akun Pribadi.' : 'Absen Pulang Tercatat. Salin Laporan Ini Lalu Kirim Ke Grup WhatsApp.'), box,
        button('Salin Laporan WhatsApp', { variant: 'primary', icon: 'check', onClick: () => { void copyText(text); } }), button('Selesai', { variant: 'ghost', onClick: () => result.close() })), onClose: onDone });
      result.root.classList.add('ce-dialog-report');
    });
  } }, h('p', { class: 'ce-muted ce-desc-hide' }, 'Hanya Save Contact Yang Wajib Diisi. Data Website Terisi Otomatis, Sisanya Isi Jika Ada.'),
    summaryHost, savedContacts.root, pending.root, rejected.root, cancels.root, h('h3', { class: 'ce-section-title' }, 'Komplain (Jika Ada)'), complaints.root, h('div', { class: 'ce-dialog-foot' }, submit));
  const dialogBody = h('div', null, form);
  // A popup with an X (Cak Ed, 15 Nov 2026): closing it with anything typed asks first; the saved report moves to its own result popup.
  const filled = (): boolean => [savedContacts, pending, rejected].some((item) => item.value().trim() !== '') || cancels.started() || complaints.started();
  const dialog = openDialog({ title: 'Laporan Akhir Shift', variant: 'modal', body: dialogBody, dirty: filled });
  dialog.root.classList.add('ce-dialog-report');
}

const ROLE_LABEL: Record<string, string> = { OPS_ADMIN: 'Admin OPS', FINANCE_ADMIN: 'Admin Keuangan', HRD: 'HRD', OWNER: 'Owner' };
const longDate = (): string => new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
const liveClock = (): string => new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Asia/Jakarta' }).replace(/\./g, ':');

/** Admin Ops self-service: clock in/out plus the mandatory end-of-shift report (Owner, 12 Okt 2026). Layout follows the attendance-app reference (Cak Ed, 15 Nov 2026): profile, live clock, shift hours, Masuk/Pulang buttons, history beside it on desktop. */
export function renderStaffAttendance(host: HTMLElement, app: AppContext): void {
  const statusHost = h('div', { class: 'ce-stack' });
  const logHost = h('div', { class: 'ce-stack' });
  const historyHost = h('div', { class: 'ce-stack' });
  const slipsHost = h('div', { class: 'ce-stack' });
  const identity: Identity = app.identity;
  const roleCode = identity.roles[0]?.role ?? '';

  const clockEl = h('div', { class: 'ce-clock', role: 'timer', 'aria-label': 'Jam Sekarang' }, liveClock());
  const dateEl = h('div', { class: 'ce-muted ce-clock-date' }, longDate());
  const tick = window.setInterval(() => { if (!clockEl.isConnected) { window.clearInterval(tick); return; } clockEl.textContent = liveClock(); dateEl.textContent = longDate(); }, 1000);

  async function loadStatus(quiet = false): Promise<void> {
    if (!quiet) mount(statusHost, skeleton(2));
    try {
      const { data } = await get<Today>('staff/attendance/today');
      const refresh = (): void => { void loadStatus(); void loadHistory(); };
      /** A refusal for the place opens Izin Lokasi beside the message, so the admin sees what to fix. */
      const refused = (error: ApiError): void => { toast(error.message, 'error'); if (error.code.startsWith('OFFICE_')) openLocationPermissionDialog(data.office); };
      const checkInBtn = button('Absen Masuk', { variant: 'primary', icon: 'check', full: true, onClick: (_e, target) => { void withBusy(target, async () => { await post('staff/attendance/check-in', await officePosition(Boolean(data.office))); toast('Absen Masuk Tercatat.', 'success'); refresh(); }, refused); } });
      const checkOutBtn = button('Absen Pulang', { variant: 'secondary', icon: 'cross', full: true, onClick: (_e, target) => {
        if (!data.report_on_phone && !data.report_done) { openShiftReportDialog({ onDutyPhone: false, atOffice: Boolean(data.office), onDone: refresh }); return; }
        void withBusy(target, async () => { await post('staff/attendance/check-out', await officePosition(Boolean(data.office))); toast('Absen Pulang Tercatat.', 'success'); refresh(); }, refused);
      } });
      checkInBtn.disabled = Boolean(data.checked_in);
      checkOutBtn.disabled = !data.checked_in || Boolean(data.checked_out) || (data.report_on_phone && !data.report_done);
      mount(statusHost, h('div', { class: 'ce-card' }, h('div', { class: 'ce-card-body' },
        h('div', { class: 'ce-absen-profile' }, h('span', { class: 'ce-absen-avatar', 'aria-hidden': 'true' }, (identity.display_name ?? '?').charAt(0).toUpperCase()),
          h('div', null, h('strong', null, identity.display_name ?? 'Admin'), h('small', { class: 'ce-block ce-muted' }, ROLE_LABEL[roleCode] ?? roleCode))),
        h('div', { class: 'ce-absen-live' }, h('small', { class: 'ce-muted' }, 'Absensi Langsung'), clockEl, dateEl),
        h('div', { class: 'ce-absen-hours' }, h('small', { class: 'ce-muted' }, 'Jam Kerja'), ...SHIFTS.map((shift) => h('strong', { class: 'ce-block' }, 'Shift ' + shift.no + ': ' + shift.hours))),
        h('div', { class: 'ce-absen-actions' }, checkInBtn, checkOutBtn),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Masuk'), data.checked_in ? badge(dateTime(data.checked_in.occurred_at), 'success') : badge('Belum Absen', 'neutral')),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Pulang'), data.checked_out ? badge(dateTime(data.checked_out.occurred_at), 'success') : badge('Belum Absen', 'neutral')),
        data.checked_in && data.report_on_phone ? h('div', { class: 'ce-row-between' }, h('span', null, 'Laporan Shift'), data.report_done ? badge('Sudah Dikirim', 'success') : badge('Isi Di HP Cak Ed Dulu', 'warning')) : null,
        data.office ? h('div', { class: 'ce-row-between' }, h('span', null, 'Lokasi Absen'), badge('Wajib Di Kantor (' + data.office.radius_m + ' m)', 'info')) : null,
        button('Izin Lokasi', { variant: 'secondary', icon: 'pin', full: true, onClick: () => openLocationPermissionDialog(data.office) }),
        data.checked_in ? h('div', { class: 'ce-row-between' }, h('span', null, 'Shift'), badge(shiftLabel(data.checked_in.occurred_at), 'info')) : null,
      )));
    } catch (error) { if (!quiet) mount(statusHost, errorState(error instanceof Error ? error.message : 'Status Absensi Tidak Dapat Dimuat.', () => { void loadStatus(); })); }
  }

  async function loadHistory(): Promise<void> {
    mount(logHost, skeleton(3));
    mount(historyHost, skeleton(3));
    try {
      const { data } = await get<ShiftReport[]>('staff/shift-reports?limit=15');
      if (!data.length) {
        mount(logHost, emptyState('history', 'Belum Ada Riwayat Absensi', 'Riwayat Absen Masuk Dan Pulang Anda Akan Muncul Di Sini.'));
        mount(historyHost, emptyState('history', 'Belum Ada Laporan Shift', 'Laporan Akhir Shift Anda Akan Muncul Di Sini Setelah Absen Pulang.'));
        return;
      }
      mount(logHost, data.map((report) => h('div', { class: 'ce-row-between ce-absen-log' },
        h('div', null, h('strong', null, dateOnly(report.business_date)), h('small', { class: 'ce-block ce-muted' }, shiftLabel(report.shift_started_at))),
        h('div', { class: 'ce-absen-times' }, badge('Masuk ' + (report.shift_started_at ? clock(report.shift_started_at) : '--:--'), 'success'), badge('Pulang ' + (report.checked_out_at ? clock(report.checked_out_at) : '--:--'), 'neutral')))));
      mount(historyHost, data.map((report) => shiftReportCard(report, true, () => { void loadHistory(); })));
    } catch (error) {
      mount(logHost, errorState(error instanceof Error ? error.message : 'Riwayat Tidak Dapat Dimuat.', () => { void loadHistory(); }));
      mount(historyHost, []);
    }
  }

  async function loadSlips(): Promise<void> {
    mount(slipsHost, skeleton(2));
    try {
      const { data } = await get<PayrollSlip[]>('staff/payroll-slips');
      if (!data.length) { mount(slipsHost, emptyState('wallet', 'Belum Ada Slip Gaji', 'Slip Gaji Anda Akan Muncul Di Sini Setelah Dibuat Admin Keuangan.')); return; }
      mount(slipsHost, dataTable([{ label: 'Periode', title: true }, { label: 'Kehadiran', num: true }, { label: 'Total', num: true }, { label: 'Status' }],
        data.map((slip) => [slip.period_month, slip.attendance_days + ' hari', h('div', null, rupiah(slip.total_amount), opsPayBlock(slip)), badge(SLIP_STATUS[slip.status]!.label, SLIP_STATUS[slip.status]!.tone)])));
    } catch (error) { mount(slipsHost, errorState(error instanceof Error ? error.message : 'Slip Gaji Tidak Dapat Dimuat.', () => { void loadSlips(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' },
    pageHead('Absensi Saya', 'Absen Masuk Dan Pulang, Lengkap Dengan Laporan Akhir Shift Untuk Owner.'),
    h('div', { class: 'ce-absen-grid' }, statusHost, h('div', { class: 'ce-stack' }, h('h2', { class: 'ce-section-title' }, 'Riwayat Absensi'), logHost)),
    h('h2', { class: 'ce-section-title' }, 'Slip Gaji Saya'), slipsHost,
    h('h2', { class: 'ce-section-title' }, 'Riwayat Laporan Shift'), historyHost));
  void loadStatus();
  void loadHistory();
  void loadSlips();
  // The report sent from HP Cak Ed unlocks Absen Pulang here at once.
  liveRefresh(statusHost, ['review'], () => loadStatus(true), 60_000);
}
