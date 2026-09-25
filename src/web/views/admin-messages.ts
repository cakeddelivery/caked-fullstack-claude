import type { AppContext } from '../session.js';
import { get, post, type PageInfo } from '../ui/api.js';
import { badge, button, emptyState, errorState, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';

type Message = { id: string; kind: string; recipient: string; status: 'PENDING' | 'SENT' | 'FAILED' | 'EXPIRED'; attempts: number; last_error: string | null; created_at: string; sent_at: string | null; next_attempt_at: string | null; can_retry: boolean };

const KIND_LABEL: Record<string, string> = { INVOICE_READY: 'Invoice ke pelanggan', DEPOSIT_REVIEWED: 'Hasil top-up ke driver', CLAIM_REVIEWED: 'Hasil klaim TF ke driver', CHANGE_REVIEWED: 'Hasil ubah data ke driver' };
const STATUS: Record<string, { label: string; tone: Tone }> = {
  FAILED: { label: 'Gagal', tone: 'danger' }, PENDING: { label: 'Menunggu kirim', tone: 'warning' }, SENT: { label: 'Terkirim', tone: 'success' }, EXPIRED: { label: 'Kedaluwarsa', tone: 'neutral' },
};

/** Support view of the WhatsApp outbox: what is queued, what went out, what failed and why. Message text is not shown or kept after delivery. */
export function renderAdminMessages(host: HTMLElement, _app: AppContext): void {
  let status: Message['status'] = 'FAILED';
  let cursor: string | null = null;
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Status pesan' });
  const list = h('div', { class: 'ce-list' });
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  const drawTabs = () => mount(tabs, (['FAILED', 'PENDING', 'SENT', 'EXPIRED'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); void load(false); } }, STATUS[value]!.label)));

  async function load(append: boolean): Promise<void> {
    if (!append) mount(list, skeleton(3));
    try {
      const { data, page } = await get<Message[]>('admin/notifications?status=' + status + '&limit=' + pageSize(20) + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      if (!append) mount(list);
      if (!data.length && !append) list.append(emptyState('bell', 'Tidak ada pesan', status === 'FAILED' ? 'Tidak ada pesan gagal. Semua terkirim dengan baik.' : 'Belum ada pesan pada status ini.'));
      for (const row of data) {
        const info = STATUS[row.status]!;
        list.append(h('article', { class: 'ce-list-item' },
          h('div', null, h('strong', null, KIND_LABEL[row.kind] ?? row.kind), h('small', null, row.recipient + ' · ' + dateTime(row.created_at)),
            h('small', null, row.status === 'SENT' ? 'Terkirim ' + dateTime(row.sent_at) : row.attempts + ' percobaan' + (row.next_attempt_at ? ' · berikutnya ' + dateTime(row.next_attempt_at) : '')),
            row.last_error ? h('small', { class: 'ce-hint' }, row.last_error) : null, badge(info.label, info.tone)),
          row.can_retry ? button('Kirim ulang', { size: 'sm', icon: 'refresh', onClick: (_event, target) => { void withBusy(target, async () => { await post('admin/notifications/' + row.id + '/retry', {}); toast('Pesan dijadwalkan ulang.', 'success'); await load(false); }); } }) : null));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); })); }
  }

  mount(host, h('div', { class: 'ce-stack' }, h('h1', { class: 'ce-page-title' }, 'Pesan WhatsApp'),
    h('p', { class: 'ce-muted' }, 'Invoice pelanggan dan kabar untuk driver dikirim otomatis. Pesan yang gagal dicoba ulang beberapa kali; jika tetap gagal, periksa apakah perangkat WhatsApp di Fonnte masih terhubung lalu kirim ulang.'), tabs, list, more));
  drawTabs();
  void load(false);
}
