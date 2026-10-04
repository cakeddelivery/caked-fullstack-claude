import type { AppContext } from '../session.js';
import { get, post, type ApiError } from '../ui/api.js';
import { badge, button, confirmDialog, dataTable, emptyState, errorState, friendlyError, openDialog, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';

type Column = { name: string; required?: boolean; note?: string };
type Sheet = { key: string; label: string; description: string; order: number; elevated: boolean; allowed: boolean; supported: boolean; columns: Column[]; ignored_columns: string[]; example: string[][] };
type RowStatus = 'NEW' | 'CHANGE' | 'SAME' | 'ERROR' | 'SKIP';
type RowReport = { line: number; status: RowStatus; label: string; message?: string; changes?: string[] };
type Report = { sheet: string; total_rows: number; summary: { new: number; change: number; same: number; error: number; skip: number }; rows: RowReport[]; ignored_columns: string[]; applied: boolean };

const STATUS: Record<RowStatus, { label: string; tone: Tone }> = {
  NEW: { label: 'Baru', tone: 'success' }, CHANGE: { label: 'Ubah', tone: 'info' }, SAME: { label: 'Sama', tone: 'neutral' }, ERROR: { label: 'Error', tone: 'danger' }, SKIP: { label: 'Dilewati', tone: 'warning' },
};
const ORDER: RowStatus[] = ['ERROR', 'CHANGE', 'NEW', 'SKIP', 'SAME'];
const MAX_ROWS_SHOWN = 200;

const quote = (value: string) => (/[",;\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value);
/** UTF-8 with a BOM so Excel opens accented text correctly. */
const csvText = (headers: readonly string[], rows: readonly (readonly string[])[]) => '﻿' + [headers, ...rows].map((row) => row.map(quote).join(',')).join('\r\n') + '\r\n';

/** Sheets whose rows are matched by code (not just created) return the current data here, so editing and re-uploading the template does a bulk edit instead of starting from one generic example row every time. */
async function downloadTemplate(sheet: Sheet): Promise<void> {
  let rows = sheet.example;
  try {
    const { data } = await get<{ rows: string[][] }>('admin/import/' + sheet.key + '/current');
    if (data.rows.length) rows = data.rows;
  } catch { /* falls back to the static example below — a slow/failed lookup should never block downloading a template */ }
  const text = csvText(sheet.columns.map((column) => column.name), rows);
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = h('a', { href: url, download: 'template-' + sheet.key + '.csv' });
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const summaryLine = (summary: Report['summary']) => [summary.new && summary.new + ' baru', summary.change && summary.change + ' diubah', summary.same && summary.same + ' sama', summary.skip && summary.skip + ' dilewati', summary.error && summary.error + ' error'].filter(Boolean).join(' · ') || 'Tidak ada baris.';

function reportRows(report: Report): HTMLElement {
  const sorted = [...report.rows].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.line - b.line);
  const shown = sorted.slice(0, MAX_ROWS_SHOWN);
  return h('div', { class: 'ce-stack' },
    dataTable([{ label: 'Baris', title: true }, { label: 'Keterangan' }, { label: 'Status' }],
      shown.map((row) => [
        h('div', null, h('strong', null, 'Baris ' + row.line + ' · ' + row.label), row.changes?.length ? h('small', { class: 'ce-hint ce-block' }, row.changes.join(' · ')) : null),
        h('small', { class: row.status === 'ERROR' ? 'ce-import-error' : '' }, row.message ?? '—'),
        badge(STATUS[row.status].label, STATUS[row.status].tone),
      ])),
    sorted.length > shown.length ? h('p', { class: 'ce-muted' }, 'Menampilkan ' + shown.length + ' dari ' + sorted.length + ' baris (error dan perubahan lebih dulu).') : null);
}

function openPreview(sheet: Sheet, fileName: string, csv: string, report: Report, onApplied: () => void): void {
  const changes = report.summary.new + report.summary.change;
  const canApply = sheet.supported && sheet.allowed && report.summary.error === 0 && changes > 0;
  const body = h('div', { class: 'ce-stack' },
    h('p', { class: 'ce-import-summary' }, summaryLine(report.summary)),
    report.summary.error > 0 ? h('p', { class: 'ce-inline-notice ce-inline-notice-danger', role: 'alert' }, 'Ada baris bermasalah. Perbaiki file lalu unggah lagi; tidak ada data yang disimpan sebelum semua baris benar.') : null,
    !sheet.supported ? h('p', { class: 'ce-inline-notice' }, 'Data ini tidak diimpor: aplikasi baru tidak punya tabel yang setara.') : null,
    report.summary.error === 0 && sheet.supported && changes === 0 ? h('p', { class: 'ce-inline-notice' }, 'Semua baris sudah sama dengan data di aplikasi. Tidak ada yang perlu diterapkan.') : null,
    report.ignored_columns.length ? h('p', { class: 'ce-muted' }, 'Kolom yang diabaikan: ' + report.ignored_columns.join(', ') + '.') : null,
    reportRows(report));
  const apply = button('Terapkan ' + changes + ' perubahan', {
    variant: 'primary', icon: 'check',
    onClick: (_event, target) => {
      void (async () => {
        if (!(await confirmDialog('Terapkan impor?', changes + ' baris pada "' + sheet.label + '" akan disimpan. Perubahan dicatat di audit log.', 'Terapkan'))) return;
        await withBusy(target, async () => {
          const { data } = await post<Report>('admin/import/' + sheet.key + '/apply', { csv }, { idempotent: true, timeoutMs: 300_000 });
          toast('Impor selesai: ' + summaryLine(data.summary) + '.', 'success');
          dialog.close();
          onApplied();
        }, (error: ApiError) => toast(friendlyError(error), 'error'));
      })();
    },
  });
  apply.disabled = !canApply;
  const dialog = openDialog({ title: 'Pratinjau · ' + sheet.label, body: [h('p', { class: 'ce-muted' }, fileName), body], footer: [button('Tutup', { onClick: () => dialog.close() }), apply] });
  dialog.root.classList.add('ce-dialog-wide');
}

function sheetCard(sheet: Sheet, index: number, onDone: () => void): HTMLElement {
  const input = h('input', { type: 'file', accept: '.csv,text/csv', class: 'ce-visually-hidden', 'aria-label': 'Pilih file CSV untuk ' + sheet.label, tabindex: -1 });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 2_000_000) { toast('File terlalu besar (maksimal 2 MB). Pecah menjadi beberapa file.', 'error'); return; }
    void withBusy(upload, async () => {
      const csv = await file.text();
      const { data } = await post<Report>('admin/import/' + sheet.key + '/preview', { csv }, { timeoutMs: 60_000 });
      openPreview(sheet, file.name, csv, data, onDone);
    }, (error: ApiError) => toast(friendlyError(error), 'error'));
  });
  const upload = button('Unggah CSV', { variant: 'primary', icon: 'upload', onClick: () => input.click() });
  upload.disabled = !sheet.allowed;
  const template = button('Unduh template', { icon: 'file', onClick: (_event, target) => { void withBusy(target, () => downloadTemplate(sheet)); } });
  const columns = sheet.columns.map((column) => column.name + (column.required ? '*' : '')).join(', ');
  // One line per sheet on a phone; the details open on tap. On a wide screen everything starts open.
  const phone = window.matchMedia('(max-width: 767px)').matches;
  const flags = [!sheet.supported ? badge('Tidak diimpor', 'warning') : null, !sheet.allowed ? badge('Tanpa izin', 'neutral') : null, sheet.allowed && sheet.elevated && sheet.supported ? badge('Verifikasi Owner', 'brand', 'shield') : null];
  return h('details', { class: 'ce-import-item', ...(phone ? {} : { open: true }) },
    h('summary', null, h('strong', null, index + 1 + '. ' + sheet.label), h('span', { class: 'ce-badges' }, flags)),
    h('div', { class: 'ce-import-body' },
      h('p', { class: 'ce-muted' }, sheet.description),
      h('p', { class: 'ce-muted' }, 'Kolom: ' + columns + (sheet.columns.some((column) => column.required) ? ' (* wajib)' : '')),
      h('div', { class: 'ce-import-actions' }, template, upload, input)));
}

/** Bulk upload of legacy master data: download a template, upload the CSV, review the preview, then apply. */
export function renderAdminImport(host: HTMLElement, _app: AppContext, embedded = false): void {
  const list = h('div', { class: 'ce-list' });
  mount(host, h('div', { class: 'ce-stack' },
    embedded ? null : h('h1', { class: 'ce-page-title' }, 'Impor Massal'),
    h('p', { class: 'ce-inline-notice' }, 'Unduh template, isi di Excel atau Google Sheets, simpan sebagai CSV UTF-8, lalu unggah. Setiap file diperiksa dulu (pratinjau); data baru disimpan hanya bila semua baris benar. Ekspor dari Supabase bisa langsung dipakai karena judul kolomnya sama. Urutan yang disarankan: sesuai nomor di bawah.'),
    list));

  async function load(): Promise<void> {
    mount(list, skeleton(5));
    try {
      const { data } = await get<Sheet[]>('admin/import/sheets');
      const sheets = data.slice().sort((a, b) => a.order - b.order);
      if (!sheets.length) { mount(list, emptyState('upload', 'Tidak ada data yang bisa diimpor', 'Akun Anda belum memiliki izin untuk impor.')); return; }
      mount(list, sheets.map((sheet, index) => sheetCard(sheet, index, () => { /* the preview dialog already reported; nothing on this page changes */ })));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Daftar impor tidak dapat dimuat.', () => { void load(); })); }
  }
  void load();
}
