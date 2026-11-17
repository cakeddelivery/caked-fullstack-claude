import type { AppContext } from '../session.js';
import { get, post, type PageInfo } from '../ui/api.js';
import { badge, button, countLabel, dataTable, emptyState, errorState, field, keyValues, openDialog, pageHead, skeleton, tabCount, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';

type Row = {
  id: string; request_code: string; category: string; category_label: string; status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED'; created_at: string; order_code: string; customer_name: string;
  driver_name: string | null; driver_code: string | null; awaiting_reply: boolean; waiting_minutes: number | null; last_message: string | null;
};
type Detail = {
  id: string; request_code: string; category_label: string; target: 'DRIVER' | 'ADMIN' | 'COMPANY' | null; target_label: string | null; driver_fault: boolean | null; status: Row['status']; created_at: string; resolution_note: string | null; awaiting_reply: boolean;
  order: { order_code: string; status: string }; customer: { name: string; whatsapp_number: string }; driver: { name: string; driver_code: string } | null;
  messages: { from: 'CUSTOMER' | 'ADMIN'; body: string; at: string }[]; events: { from: string | null; to: string; actor: string; note: string | null; at: string }[];
};

const STATUS: Record<Row['status'], { label: string; tone: Tone }> = { OPEN: { label: 'Baru', tone: 'danger' }, IN_PROGRESS: { label: 'Diproses', tone: 'warning' }, RESOLVED: { label: 'Selesai', tone: 'success' } };
const FILTERS: { key: 'ACTIVE' | 'RESOLVED'; label: string }[] = [{ key: 'ACTIVE', label: 'Belum Selesai' }, { key: 'RESOLVED', label: 'Selesai' }];
const waitText = (minutes: number): string => (minutes < 60 ? minutes + ' menit' : minutes < 1440 ? Math.floor(minutes / 60) + ' jam' : Math.floor(minutes / 1440) + ' hari');

/** Customer complaints and questions sent from the invoice page (AC-CUS-012): read by Owner, Ops and Finance; answered by Owner and Ops. */
export function renderAdminSupport(host: HTMLElement, app: AppContext, navigate: (path: string) => void): void {
  const canAnswer = app.identity.permissions.includes('orders.correct');
  let filter: 'ACTIVE' | 'RESOLVED' = 'ACTIVE';
  let cursor: string | null = null;
  let rows: Row[] = [];
  const search = field({ name: 'q', label: 'Cari Kode Keluhan, Kode Order, Atau Nama Pelanggan', type: 'search', placeholder: 'Ketik Kata Kunci…' });
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Status Keluhan' });
  const list = h('div', { class: 'ce-stack' });
  const more = button('Muat Berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  let counts: Record<string, number> = {};
  const drawTabs = () => mount(tabs, FILTERS.map((item) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(filter === item.key), onClick: () => { filter = item.key; drawTabs(); void load(false); } }, countLabel(item.label, tabCount(counts, item.key)))));

  function openRequest(row: Row): void {
    const body = h('div', { class: 'ce-stack' }, skeleton(3));
    const dialog = openDialog({ title: row.request_code, variant: 'drawer', body: [body], guard: false });
    const refresh = () => { void render(); };

    async function render(): Promise<void> {
      try {
        const { data } = await get<Detail>('admin/support-requests/' + row.id);
        const reply = field({ name: 'body', label: 'Balasan Untuk Pelanggan', multiline: true, required: true, maxlength: 1000, hint: 'Pelanggan Membaca Balasan Ini Di Halaman Invoice Dan Diberi Tahu Lewat WhatsApp.' });
        const send = button('Kirim Balasan', { variant: 'primary', icon: 'chat', full: true, onClick: (_event, target) => {
          if (reply.value().trim().length < 5) { reply.setError('Tulis Balasan Minimal 5 Karakter.'); return; }
          void withBusy(target, async () => {
            try { await post('admin/support-requests/' + row.id + '/messages', { body: reply.value().trim() }); toast('Balasan Terkirim.', 'success'); refresh(); void load(false); } catch (error) { toast(error instanceof Error ? error.message : 'Balasan Belum Terkirim.', 'error'); }
          });
        } });
        const resolveNote = field({ name: 'note', label: 'Catatan Penyelesaian', multiline: true, required: true, maxlength: 500, hint: 'Ringkas Apa Yang Sudah Dilakukan. Pelanggan Ikut Membaca Catatan Ini.' });
        // A complaint about the driver counts toward the driver's rating until the admin finds it not proven (Cak Ed, poin 18).
        const verdict = h('select', { class: 'ce-review', 'aria-label': 'Hasil Pemeriksaan Komplain Driver' }, [['yes', 'Terbukti, Tetap Dihitung Ke Rating Driver'], ['no', 'Tidak Terbukti, Tidak Dihitung Ke Rating Driver']].map(([value, label]) => h('option', { value }, label)));
        const finish = button('Tandai Selesai', { icon: 'check', full: true, onClick: (_event, target) => {
          if (resolveNote.value().trim().length < 3) { resolveNote.setError('Catatan Penyelesaian Wajib Diisi.'); return; }
          void withBusy(target, async () => {
            try { await post('admin/support-requests/' + row.id + '/status', { status: 'RESOLVED', note: resolveNote.value().trim(), ...(data.target === 'DRIVER' ? { driver_fault: (verdict as HTMLSelectElement).value === 'yes' } : {}) }); toast('Keluhan Ditandai Selesai.', 'success'); refresh(); void load(false); } catch (error) { toast(error instanceof Error ? error.message : 'Status Belum Berubah.', 'error'); }
          });
        } });
        mount(body,
          h('div', { class: 'ce-badges' }, badge(STATUS[data.status].label, STATUS[data.status].tone), badge(data.category_label, 'neutral'), data.target_label ? badge('Untuk ' + data.target_label, data.target === 'DRIVER' ? 'warning' : 'neutral') : null, data.awaiting_reply ? badge('Menunggu Balasan', 'danger') : null),
          keyValues([['Pelanggan', data.customer.name + ' · ' + data.customer.whatsapp_number], ['Order', data.order.order_code], ['Driver', data.driver ? data.driver.name + ' (' + data.driver.driver_code + ')' : 'Belum Ada Driver'], ['Dibuat', dateTime(data.created_at)]]),
          h('div', { class: 'ce-row' }, button('Buka Order', { size: 'sm', icon: 'package', onClick: () => { dialog.close(); navigate('/order?q=' + encodeURIComponent(data.order.order_code)); } }),
            data.driver ? button('Buka Driver', { size: 'sm', icon: 'users', onClick: () => { dialog.close(); navigate('/driver?q=' + encodeURIComponent(data.driver!.driver_code)); } }) : null),
          h('div', { class: 'ce-stack' }, data.messages.map((entry) => h('div', { class: 'ce-list-item' },
            h('div', null, h('strong', null, entry.from === 'CUSTOMER' ? data.customer.name : 'Tim Cak Ed'), h('small', { class: 'ce-hint ce-block' }, dateTime(entry.at)), h('p', null, entry.body))))),
          data.status === 'RESOLVED'
            ? h('p', { class: 'ce-muted' }, 'Selesai. ' + (data.resolution_note ?? '') + (data.target === 'DRIVER' && data.driver_fault !== null ? (data.driver_fault ? ' (Terbukti, Dihitung Ke Rating Driver)' : ' (Tidak Terbukti, Tidak Dihitung Ke Rating Driver)') : ''))
            : canAnswer ? h('div', { class: 'ce-stack' }, reply.root, send, resolveNote.root, data.target === 'DRIVER' ? verdict : null, finish) : h('p', { class: 'ce-muted' }, 'Hanya Owner Dan Admin Operasional Yang Dapat Membalas Keluhan.'),
          data.events.length ? h('details', null, h('summary', null, 'Riwayat Status'), h('ul', null, data.events.map((event) => h('li', null, dateTime(event.at) + ' · ' + (event.from ? event.from + ' → ' : '') + event.to + (event.note ? ' · ' + event.note : ''))))) : null);
      } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Keluhan Tidak Dapat Dimuat.', refresh)); }
    }
    void render();
  }

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const q = search.value().trim();
      const { data, page } = await get<Row[]>('admin/support-requests?status=' + filter + '&limit=' + pageSize(15) + (q ? '&q=' + encodeURIComponent(q) : '') + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      if (page?.counts) { counts = page.counts; drawTabs(); }
      mount(list, rows.length
        ? dataTable([{ label: 'Keluhan', title: true }, { label: 'Pelanggan' }, { label: 'Order' }, { label: 'Driver' }, { label: 'Status' }, { label: 'Menunggu' }, { label: 'Aksi', action: true }],
          rows.map((row) => [
            h('div', null, h('strong', null, row.request_code + ' · ' + row.category_label), row.last_message ? h('small', { class: 'ce-hint ce-block' }, row.last_message.length > 90 ? row.last_message.slice(0, 90) + '…' : row.last_message) : null),
            row.customer_name, row.order_code, row.driver_name ? row.driver_name + ' (' + row.driver_code + ')' : '—',
            badge(STATUS[row.status].label, STATUS[row.status].tone),
            row.awaiting_reply && row.waiting_minutes !== null ? badge(waitText(row.waiting_minutes), row.waiting_minutes >= 60 ? 'danger' : 'warning') : '—',
            button('Buka', { size: 'sm', icon: 'eye', onClick: () => openRequest(row) }),
          ]))
        : emptyState('bell', filter === 'ACTIVE' ? 'Tidak Ada Keluhan Yang Menunggu' : 'Belum Ada Keluhan Selesai', filter === 'ACTIVE' ? 'Keluhan Dari Halaman Invoice Pelanggan Akan Muncul Di Sini.' : 'Keluhan Yang Sudah Selesai Ditampilkan Di Sini.'));
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Keluhan Tidak Dapat Dimuat.', () => { void load(false); })); }
  }

  let timer = 0;
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void load(false); }, 300); });
  mount(host, h('div', { class: 'ce-stack' }, pageHead('Bantuan Pelanggan', 'Keluhan Dan Pertanyaan Dari Halaman Invoice. Balas Di Sini, Pelanggan Membacanya Di Invoice.'),
    h('div', { class: 'ce-toolbar' }, tabs, h('div', { class: 'ce-toolbar-search' }, search.root)), list, more));
  drawTabs();
  void load(false);
}
