import type { AppContext } from '../session.js';
import { get, type PageInfo } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, field, keyValues, openDialog, pageHead, skeleton, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';

type Row = { id: string; occurred_at: string; action: string; entity_type: string; entity_id: string | null; source: string; actor_type: string; actor_id: string | null; actor_name: string | null; correlation_id: string };
type Detail = Row & { before: unknown; after: unknown; metadata: unknown };
type Facets = { actions: string[]; entity_types: string[] };
const SOURCE_LABEL: Record<string, string> = { human: 'Pengguna', system: 'Sistem', ai: 'AI' };
const pretty = (value: unknown): string => (value === null || value === undefined ? '-' : JSON.stringify(value, null, 2));
const isoDay = (offsetDays: number): string => { const date = new Date(Date.now() + offsetDays * 86_400_000); return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0'); };

/** Owner-only reader for the audit trail: who changed what and when, with before and after values (secrets are masked by the server). */
export function renderAdminAudit(host: HTMLElement, _app: AppContext): void {
  let cursor: string | null = null;
  let rows: Row[] = [];
  const action = field({ name: 'action', label: 'Tindakan', options: [], placeholder: 'Semua Tindakan' });
  const entity = field({ name: 'entity_type', label: 'Jenis Data', options: [], placeholder: 'Semua Jenis' });
  const actor = field({ name: 'actor', label: 'Pengguna', placeholder: 'Nama Pengguna', maxlength: 80 });
  const query = field({ name: 'q', label: 'Cari', placeholder: 'ID Data Atau Kode Permintaan', maxlength: 80 });
  const from = field({ name: 'from', label: 'Dari Tanggal', type: 'date', value: isoDay(-7) });
  const to = field({ name: 'to', label: 'Sampai Tanggal', type: 'date' });
  const list = h('div', { class: 'ce-stack' });
  const more = button('Muat Berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;

  const params = (append: boolean): string => {
    const search = new URLSearchParams({ limit: String(pageSize(25)) });
    for (const item of [action, entity, actor, query, from, to]) if (item.value()) search.set(item.name, item.value());
    if (append && cursor) search.set('cursor', cursor);
    return search.toString();
  };

  async function open(row: Row): Promise<void> {
    const body = h('div', { class: 'ce-stack' }, skeleton(3));
    openDialog({ title: row.action, variant: 'drawer', body: [body] });
    try {
      const { data } = await get<Detail>('admin/audit-logs/' + row.id);
      mount(body, [
        keyValues([['Waktu', dateTime(data.occurred_at)], ['Pelaku', data.actor_name ?? (SOURCE_LABEL[data.source] ?? data.source)], ['Sumber', SOURCE_LABEL[data.source] ?? data.source], ['Jenis Data', data.entity_type], ['ID Data', data.entity_id ?? '-'], ['Kode Permintaan', data.correlation_id]]),
        card('Sebelum', h('pre', { class: 'ce-order-template' }, pretty(data.before))),
        card('Sesudah', h('pre', { class: 'ce-order-template' }, pretty(data.after))),
        card('Keterangan Tambahan', h('pre', { class: 'ce-order-template' }, pretty(data.metadata))),
      ]);
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Detail Tidak Dapat Dimuat.', () => { void open(row); })); }
  }

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(4)); }
    try {
      const { data, page } = await get<Row[]>('admin/audit-logs?' + params(append));
      rows = append ? rows.concat(data) : data;
      if (!rows.length) mount(list, emptyState('history', 'Tidak Ada Catatan', 'Tidak Ada Catatan Audit Yang Cocok Dengan Filter Ini.'));
      else {
        mount(list, dataTable([{ label: 'Waktu', title: true }, { label: 'Pelaku' }, { label: 'Tindakan' }, { label: 'Data' }, { label: 'Sumber' }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            dateTime(row.occurred_at),
            row.actor_name ?? (row.source === 'human' ? 'Tanpa Login' : SOURCE_LABEL[row.source] ?? row.source),
            h('strong', null, row.action),
            h('div', null, row.entity_type, row.entity_id ? h('small', { class: 'ce-hint ce-block' }, row.entity_id.slice(0, 8)) : null),
            badge(SOURCE_LABEL[row.source] ?? row.source, row.source === 'human' ? 'neutral' : 'warning'),
            button('Detail', { size: 'sm', icon: 'file', onClick: () => { void open(row); } }),
          ])));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }

  const apply = button('Terapkan', { variant: 'primary', icon: 'search', onClick: (_event, target) => { void withBusy(target, () => load(false)); } });
  mount(host, pageHead('Log Audit', 'Catatan Siapa Mengubah Apa Dan Kapan, Lengkap Dengan Nilai Sebelum Dan Sesudah. Kata Sandi, Token, PIN, Dan Kode Selalu Disamarkan. Membuka Detail Juga Tercatat.'),
    card('Filter', h('div', { class: 'ce-stack' }, h('div', { class: 'ce-filter-grid' }, action.root, entity.root, actor.root, query.root, from.root, to.root), apply)), list, more);
  void get<Facets>('admin/audit-logs/facets').then(({ data }) => {
    for (const [target, values] of [[action.input, data.actions], [entity.input, data.entity_types]] as const) for (const value of values) target.append(h('option', { value }, value));
  }).catch(() => undefined);
  void load(false);
}
