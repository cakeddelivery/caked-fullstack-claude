import type { AppContext } from '../session.js';
import { get, post, type ApiError } from '../ui/api.js';
import { badge, button, confirmDialog, dataTable, emptyState, errorState, friendlyError, openDialog, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { titleCase } from '../ui/format.js';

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

const summaryLine = (summary: Report['summary']) => [summary.new && summary.new + ' baru', summary.change && summary.change + ' diubah', summary.same && summary.same + ' sama', summary.skip && summary.skip + ' dilewati', summary.error && summary.error + ' error'].filter(Boolean).join(' · ') || 'Tidak Ada Baris.';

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
    sorted.length > shown.length ? h('p', { class: 'ce-muted ce-keep' }, 'Menampilkan ' + shown.length + ' dari ' + sorted.length + ' Baris (Error Dan Perubahan Lebih Dulu).') : null);
}

function openPreview(sheet: Sheet, fileName: string, csv: string, report: Report, onApplied: () => void): void {
  const changes = report.summary.new + report.summary.change;
  const canApply = sheet.supported && sheet.allowed && report.summary.error === 0 && changes > 0;
  const body = h('div', { class: 'ce-stack' },
    h('p', { class: 'ce-import-summary' }, report.total_rows + ' Baris Dibaca · ' + (report.total_rows - report.summary.error) + ' Lulus · ' + report.summary.error + ' Gagal'),
    h('p', { class: 'ce-muted ce-keep' }, summaryLine(report.summary)),
    report.summary.error > 0 ? h('p', { class: 'ce-inline-notice ce-inline-notice-danger', role: 'alert' }, 'Ada Baris Bermasalah. Perbaiki File Lalu Unggah Lagi; Tidak Ada Data Yang Disimpan Sebelum Semua Baris Benar.') : null,
    !sheet.supported ? h('p', { class: 'ce-inline-notice' }, 'Data Ini Tidak Diimpor: Aplikasi Baru Tidak Punya Tabel Yang Setara.') : null,
    report.summary.error === 0 && sheet.supported && changes === 0 ? h('p', { class: 'ce-inline-notice' }, 'Semua Baris Sudah Sama Dengan Data Di Aplikasi. Tidak Ada Yang Perlu Diterapkan.') : null,
    report.ignored_columns.length ? h('p', { class: 'ce-muted ce-keep' }, 'Kolom Yang Diabaikan: ' + report.ignored_columns.join(', ') + '.') : null,
    reportRows(report));
  const apply = button('Terapkan ' + changes + ' perubahan', {
    variant: 'primary', icon: 'check',
    onClick: (_event, target) => {
      void (async () => {
        if (!(await confirmDialog('Terapkan Impor?', changes + ' Baris Pada "' + sheet.label + '" Akan Disimpan. Perubahan Dicatat Di Audit Log.', 'Terapkan'))) return;
        await withBusy(target, async () => {
          const { data } = await post<Report>('admin/import/' + sheet.key + '/apply', { csv }, { idempotent: true, timeoutMs: 300_000 });
          toast('Impor Selesai: ' + summaryLine(data.summary) + '.', 'success');
          dialog.close();
          onApplied();
        }, (error: ApiError) => toast(friendlyError(error), 'error'));
      })();
    },
  });
  apply.disabled = !canApply;
  const dialog = openDialog({ title: 'Pratinjau · ' + sheet.label, body: [h('p', { class: 'ce-muted ce-keep' }, fileName), body], footer: [button('Tutup', { onClick: () => dialog.close() }), apply] });
  dialog.root.classList.add('ce-dialog-wide');
}

function sheetCard(sheet: Sheet, index: number, onDone: () => void): HTMLElement {
  const input = h('input', { type: 'file', accept: '.csv,text/csv', class: 'ce-visually-hidden', 'aria-label': 'Pilih File CSV Untuk ' + sheet.label, tabindex: -1 });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 2_000_000) { toast('File Terlalu Besar (Maksimal 2 MB). Pecah Menjadi Beberapa File.', 'error'); return; }
    void withBusy(upload, async () => {
      const csv = await file.text();
      const { data } = await post<Report>('admin/import/' + sheet.key + '/preview', { csv }, { timeoutMs: 60_000 });
      openPreview(sheet, file.name, csv, data, onDone);
    }, (error: ApiError) => toast(friendlyError(error), 'error'));
  });
  const upload = button('Unggah CSV', { variant: 'primary', icon: 'upload', onClick: () => input.click() });
  upload.disabled = !sheet.allowed;
  const template = button('Unduh Template', { icon: 'file', onClick: (_event, target) => { void withBusy(target, () => downloadTemplate(sheet)); } });
  const columns = sheet.columns.map((column) => column.name + (column.required ? '*' : '')).join(', ');
  // One line per sheet on a phone; the details open on tap. On a wide screen everything starts open.
  const phone = window.matchMedia('(max-width: 767px)').matches;
  const flags = [!sheet.supported ? badge('Tidak Diimpor', 'warning') : null, !sheet.allowed ? badge('Tanpa Izin', 'neutral') : null, sheet.allowed && sheet.elevated && sheet.supported ? badge('Verifikasi Owner', 'brand', 'shield') : null];
  return h('details', { class: 'ce-import-item', ...(phone ? {} : { open: true }) },
    h('summary', null, h('strong', null, index + 1 + '. ' + sheet.label), h('span', { class: 'ce-badges' }, flags)),
    h('div', { class: 'ce-import-body' },
      h('p', { class: 'ce-muted ce-desc-hide' }, sheet.description),
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Kolom: ' + columns + (sheet.columns.some((column) => column.required) ? ' (* Wajib)' : '')),
      h('div', { class: 'ce-import-actions' }, template, upload, input)));
}

/** Bulk upload of legacy master data: download a template, upload the CSV, review the preview, then apply. */
export function renderAdminImport(host: HTMLElement, _app: AppContext, embedded = false): void {
  const list = h('div', { class: 'ce-list' });
  mount(host, h('div', { class: 'ce-stack' },
    embedded ? null : h('h1', { class: 'ce-page-title' }, 'Impor Massal'),
    h('p', { class: 'ce-inline-notice ce-desc-hide' }, 'Unduh Template, Isi Di Excel Atau Google Sheets, Simpan Sebagai CSV UTF-8, Lalu Unggah. Setiap File Diperiksa Dulu (Pratinjau); Data Baru Disimpan Hanya Bila Semua Baris Benar. Ekspor Dari Supabase Bisa Langsung Dipakai Karena Judul Kolomnya Sama. Urutan Yang Disarankan: Sesuai Nomor Di Bawah.'),
    list));

  async function load(): Promise<void> {
    mount(list, skeleton(5));
    try {
      const { data } = await get<Sheet[]>('admin/import/sheets');
      const sheets = data.map((sheet) => ({ ...sheet, label: titleCase(sheet.label), description: titleCase(sheet.description) })).sort((a, b) => a.order - b.order);
      if (!sheets.length) { mount(list, emptyState('upload', 'Tidak Ada Data Yang Bisa Diimpor', 'Akun Anda Belum Memiliki Izin Untuk Impor.')); return; }
      mount(list, sheets.map((sheet, index) => sheetCard(sheet, index, () => { /* the preview dialog already reported; nothing on this page changes */ })));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Daftar Impor Tidak Dapat Dimuat.', () => { void load(); })); }
  }
  void load();
}
