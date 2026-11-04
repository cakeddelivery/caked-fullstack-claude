import type { AppContext } from '../session.js';
import { get, post, put, type PageInfo } from '../ui/api.js';
import { badge, button, card, countLabel, dataTable, emptyState, errorState, field, openDialog, pageHead, skeleton, tabCount, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';
import { pageSize } from '../ui/paging.js';

type Message = { id: string; kind: string; recipient: string; status: 'PENDING' | 'SENT' | 'FAILED' | 'EXPIRED'; attempts: number; last_error: string | null; created_at: string; sent_at: string | null; next_attempt_at: string | null; can_retry: boolean };

const KIND_LABEL: Record<string, string> = { ORDER_ASSIGNED: 'Link Invoice Ke Pelanggan', DEPOSIT_APPROVED: 'Top-up Diverifikasi Ke Driver', CLAIM_PAID: 'Klaim TF Dibayar Ke Driver' };
type TemplateItem = { code: string; label: string; placeholders: string[]; body: string; is_custom: boolean };
const STATUS: Record<string, { label: string; tone: Tone }> = {
  FAILED: { label: 'Gagal', tone: 'danger' }, PENDING: { label: 'Menunggu Kirim', tone: 'warning' }, SENT: { label: 'Terkirim', tone: 'success' }, EXPIRED: { label: 'Kedaluwarsa', tone: 'neutral' },
};

/** Support view of the WhatsApp outbox: what is queued, what went out, what failed and why. Message text is not shown or kept after delivery. */
export function renderAdminMessages(host: HTMLElement, _app: AppContext): void {
  let status: Message['status'] = 'FAILED';
  let cursor: string | null = null;
  let rows: Message[] = [];
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Status Pesan' });
  const list = h('div', { class: 'ce-stack' });
  const more = button('Muat Berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;
  let counts: Record<string, number> = {};
  const drawTabs = () => mount(tabs, (['FAILED', 'PENDING', 'SENT', 'EXPIRED'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); void load(false); } }, countLabel(STATUS[value]!.label, tabCount(counts, value)))));

  async function load(append: boolean): Promise<void> {
    if (!append) { rows = []; mount(list, skeleton(3)); }
    try {
      const { data, page } = await get<Message[]>('admin/notifications?status=' + status + '&limit=' + pageSize(20) + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      rows = append ? rows.concat(data) : data;
      if (page?.counts) { counts = page.counts; drawTabs(); }
      if (!rows.length) {
        mount(list, emptyState('bell', 'Tidak Ada Pesan', status === 'FAILED' ? 'Tidak Ada Pesan Gagal. Semua Terkirim Dengan Baik.' : 'Belum Ada Pesan Pada Status Ini.'));
      } else {
        mount(list, dataTable([{ label: 'Pesan', title: true }, { label: 'Penerima' }, { label: 'Dibuat' }, { label: 'Status' }, { label: 'Percobaan' }, { label: 'Aksi', action: true }],
          rows.map((row) => {
            const info = STATUS[row.status]!;
            return [
              h('div', null, h('strong', null, KIND_LABEL[row.kind] ?? row.kind), row.last_error ? h('small', { class: 'ce-hint ce-block' }, row.last_error) : null),
              row.recipient,
              dateTime(row.created_at),
              badge(info.label, info.tone),
              row.status === 'SENT' ? 'Terkirim ' + dateTime(row.sent_at) : row.attempts + 'x' + (row.next_attempt_at ? ' · Berikutnya ' + dateTime(row.next_attempt_at) : ''),
              row.can_retry ? button('Kirim Ulang', { size: 'sm', icon: 'refresh', onClick: (_event, target) => { void withBusy(target, async () => { await post('admin/notifications/' + row.id + '/retry', {}); toast('Pesan Dijadwalkan Ulang.', 'success'); await load(false); }); } }) : '—',
            ];
          })));
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); })); }
  }

  // Template pesan ke pelanggan (Owner only, 6 Okt 2026): the text the automatic messages use. Other roles get no template card.
  const templatesHost = h('div', { class: 'ce-stack' });
  function editTemplate(item: TemplateItem): void {
    const text = field({ name: 'body', label: 'Teks Pesan', multiline: true, required: true, maxlength: 1000, value: item.body, hint: 'Isi Dalam Kurung Kurawal Diganti Otomatis: ' + item.placeholders.map((key) => '{' + key + '}').join(' ') + '.' });
    const save = button('Simpan', { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({ title: 'Ubah · ' + item.label, variant: 'drawer', body: [text.root], footer: save });
    save.addEventListener('click', () => {
      void withBusy(save, async () => {
        try {
          await put('admin/message-templates/' + item.code, { body: text.value() });
          dialog.close();
          toast('Template Disimpan.', 'success');
          await loadTemplates();
        } catch (error) {
          toast(error instanceof Error ? error.message : 'Template Belum Tersimpan.', 'error');
        }
      });
    });
  }
  async function loadTemplates(): Promise<void> {
    try {
      const { data } = await get<TemplateItem[]>('admin/message-templates');
      templatesHost.replaceChildren(card('Template Pesan Ke Pelanggan', h('div', { class: 'ce-stack' },
        h('p', { class: 'ce-muted' }, 'Teks Ini Dipakai Saat Pesan Otomatis Dikirim Ke Pelanggan.'),
        ...data.map((item) => h('div', { class: 'ce-row-between' },
          h('div', null, h('strong', null, item.label), h('small', { class: 'ce-hint ce-block' }, item.body.length > 120 ? item.body.slice(0, 120) + '…' : item.body)),
          button('Ubah', { size: 'sm', icon: 'sliders', onClick: () => editTemplate(item) }))))));
    } catch {
      // Only the Owner can read the templates; for everyone else the card simply does not show.
      templatesHost.replaceChildren();
    }
  }

  mount(host, pageHead('Pesan WhatsApp', 'Invoice Pelanggan Dan Kabar Untuk Driver Dikirim Otomatis. Pesan Yang Gagal Dicoba Ulang Beberapa Kali; Jika Tetap Gagal, Periksa Apakah Perangkat WhatsApp Di Fonnte Masih Terhubung Lalu Kirim Ulang.'),
    templatesHost, h('div', { class: 'ce-toolbar' }, tabs), list, more);
  drawTabs();
  void load(false);
  void loadTemplates();
}
