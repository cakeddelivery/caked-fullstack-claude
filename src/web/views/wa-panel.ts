import { cleanDraggedChat } from '../../shared/dragged-chat.js';
import { panelChatAlreadyIn, panelPhoneKey, panelPhoneOnly } from '../../shared/panel-order.js';
import { get } from '../ui/api.js';
import { badge, button, card, confirmDialog, emptyState, field, toast } from '../ui/components.js';
import { clearDraft, loadDraft } from '../ui/drafts.js';
import { h, mount } from '../ui/dom.js';
import type { AppContext } from '../session.js';
import { openAdminOrderDialog, type ManualOrderHandle } from './admin-order-create.js';
import { renderAdminLive } from './admin-live.js';
import { renderAdminOrders } from './admin-orders.js';

/**
 * The page shown inside the Chrome side panel next to WhatsApp Web (Cak Ed, 29 Des 2026). It never touches WhatsApp: text
 * reaches it only when the admin drags it here or pastes it, and a reply leaves it only when the admin drags or copies it.
 */
type Unsent = { code: string; name: string; message: string };
type Tab = 'order' | 'driver' | 'status' | 'replies' | 'map';
type DriverRow = { id: string; driver_code: string; full_name: string; whatsapp_number: string; bid_status: string; operational_state?: string; gacor?: boolean; rating_summary?: { average?: number; count?: number } | null; active_orders?: number };

const UNSENT_KEY = 'ce-panel-unsent';
const WAITING_KEY = 'ce-panel-waiting';
const REPLIES_KEY = 'ce-panel-replies';
const DEFAULT_REPLIES = [
  'Mohon kirim alamat lengkap beserta patokannya ya kak.',
  'Baik kak, mohon ditunggu. Driver sedang kami carikan.',
  'Outlet sedang ramai kak, pesanan agak lama. Mohon bersabar ya.',
  'Driver sudah menuju lokasi ya kak.',
  'Terima kasih sudah order di Cak Ed Delivery.',
];
const PHONE_INSIDE = /(?:\+?62|\b0)[\s-]?8(?:[\s-]?\d){7,11}/;
/** Customer chats and invoice links never linger on a shared PC: one day at most, newest few only. */
const PANEL_TTL_MS = 24 * 60 * 60 * 1000;
const PANEL_MAX_ITEMS = 20;
type Stored<T> = { at: number; items: T[] };
function loadList<T>(key: string): T[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(key) ?? 'null') as Stored<T> | T[] | null;
    if (!raw || Array.isArray(raw) || Date.now() - raw.at > PANEL_TTL_MS) { if (raw) window.localStorage.removeItem(key); return []; }
    return raw.items.slice(0, PANEL_MAX_ITEMS);
  } catch { return []; }
}
function saveList<T>(key: string, items: T[]): void {
  try { window.localStorage.setItem(key, JSON.stringify({ at: Date.now(), items: items.slice(0, PANEL_MAX_ITEMS) })); } catch { /* blocked: lasts until reload */ }
}
function load<T>(key: string, fallback: T): T {
  try { return (JSON.parse(window.localStorage.getItem(key) ?? 'null') as T | null) ?? fallback; } catch { return fallback; }
}
function save(key: string, value: unknown): void {
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage may be blocked: the list then lasts until reload */ }
}
async function copy(text: string, done: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast(done, 'success'); } catch { toast('Tidak Bisa Menyalin. Seret Teksnya Ke WhatsApp.', 'error'); }
}

/** Called on every logout, from any tab: no customer chat, draft, reply, or invoice link survives for the next person. */
export function clearPanelData(): void {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(UNSENT_KEY) || key.startsWith(WAITING_KEY) || key.startsWith(REPLIES_KEY) || key.startsWith('ce-draft:admin-order-create')) window.localStorage.removeItem(key);
    }
  } catch { /* storage blocked: nothing was saved */ }
  clearDraft('admin-order-create');
}

export function mountWaPanel(root: HTMLElement, app: AppContext): () => void {
  const can = (permission: string): boolean => app.identity.permissions.includes(permission);
  const canOrder = can('orders.correct');
  let tab: Tab = 'order';
  let order: ManualOrderHandle | null = null;
  // Per account, and removed on logout: these hold customer names, chats and invoice links.
  const account = app.identity.id ?? '';
  const unsentKey = UNSENT_KEY + ':' + account;
  const waitingKey = WAITING_KEY + ':' + account;
  const repliesKey = REPLIES_KEY + ':' + account;
  const draftKey = 'admin-order-create:' + account;
  let unsent = loadList<Unsent>(unsentKey);
  let waiting = loadList<string>(waitingKey);
  let noDriver = 0;
  let ownDragUntil = 0;
  const nav = h('div', { class: 'ce-tabs ce-seg ce-wa-nav', role: 'group', 'aria-label': 'Menu Panel' });
  const body = h('div', { class: 'ce-wa-body' });

  const keepUnsent = (next: Unsent[]): void => { unsent = next.slice(0, PANEL_MAX_ITEMS); saveList(unsentKey, unsent); redraw(); };
  const keepWaiting = (next: string[]): void => { waiting = next.slice(0, PANEL_MAX_ITEMS); saveList(waitingKey, waiting); redraw(); };
  const navigate = (path: string): void => { window.history.replaceState(null, '', '#' + path); show('status'); };

  function openOrder(): ManualOrderHandle {
    if (order?.isOpen()) return order;
    order = openAdminOrderDialog(navigate, () => { void count(); }, {
      panel: true,
      draftKey,
      again: () => { openOrder(); },
      onDone: (created) => {
        keepUnsent([...unsent.filter((item) => item.code !== created.order_code), { code: created.order_code, name: created.customer_name, message: created.portal_message }]);
        const box = h('input', { type: 'checkbox' });
        box.addEventListener('change', () => { if (box.checked) keepUnsent(unsent.filter((item) => item.code !== created.order_code)); });
        return h('label', { class: 'ce-wa-check' }, box, h('span', null, 'Invoice Sudah Dikirim'));
      },
    });
    return order;
  }

  /** Every way text comes in (drag, Ctrl+V, the paste button) ends here. */
  async function addChat(raw: string): Promise<void> {
    const text = cleanDraggedChat(raw);
    if (!text) return;
    if (!canOrder) { toast('Akun Ini Tidak Boleh Membuat Order.', 'error'); return; }
    const phone = panelPhoneOnly(text);
    if (phone) { openOrder().setWhatsapp(phone); toast('Nomor Pelanggan Diisi.', 'success'); return; }
    const current = openOrder();
    if (panelChatAlreadyIn(current.chatText(), text) || waiting.includes(text)) { toast('Chat Ini Sudah Masuk. Tidak Digandakan.', 'info'); return; }
    const other = PHONE_INSIDE.exec(text)?.[0];
    if (other && current.whatsapp() && panelPhoneKey(other) !== panelPhoneKey(current.whatsapp())) {
      const merge = await confirmDialog('Nomornya Beda', 'Teks ini memuat nomor ' + other.trim() + '. Gabungkan ke order yang sedang diisi? Bila tidak, teks disimpan untuk order berikutnya.', 'Gabungkan');
      if (!merge) { keepWaiting([...waiting, text]); toast('Disimpan Untuk Order Berikutnya.', 'info'); return; }
    }
    if (current.chatLength() + text.length > 4000) { toast('Chat Terlalu Panjang. Selesaikan Order Ini Dulu.', 'error'); return; }
    current.addChat(text);
  }

  async function pasteFromClipboard(): Promise<void> {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) await addChat(text); else toast('Belum Ada Teks Yang Disalin.', 'info');
    } catch { toast('Tekan Ctrl+V Untuk Menempel.', 'info'); }
  }

  const isChatField = (node: EventTarget | null): boolean => node instanceof HTMLTextAreaElement && node.name === 'chat';
  /** Another field keeps normal drag/paste; only the Order tab (or its open dialog) receives chat text. */
  const isOtherField = (node: EventTarget | null): boolean =>
    ((node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement) && !isChatField(node))
    || (node instanceof HTMLElement && node.isContentEditable);
  const acceptsChat = (): boolean => tab === 'order' || Boolean(order?.isOpen());
  const hasFiles = (event: DragEvent): boolean => Boolean(event.dataTransfer?.types.includes('Files'));
  const ownDrag = (): boolean => Date.now() < ownDragUntil;
  const onDragStart = (): void => { ownDragUntil = Date.now() + 30_000; };
  const onDragEnd = (): void => { ownDragUntil = 0; document.body.classList.remove('ce-wa-dragging'); };
  const onDragOver = (event: DragEvent): void => {
    if (ownDrag() || isOtherField(event.target) || hasFiles(event) || !acceptsChat()) return;
    event.preventDefault();
    document.body.classList.add('ce-wa-dragging');
  };
  const onDragLeave = (event: DragEvent): void => { if (!event.relatedTarget) document.body.classList.remove('ce-wa-dragging'); };
  const onDrop = (event: DragEvent): void => {
    document.body.classList.remove('ce-wa-dragging');
    // Files (transfer proof, photos) and drops on other tabs/fields keep their normal behaviour.
    if (ownDrag() || isOtherField(event.target) || hasFiles(event) || !acceptsChat()) return;
    event.preventDefault();
    void addChat(event.dataTransfer?.getData('text/plain') ?? '');
  };
  const onPaste = (event: ClipboardEvent): void => {
    if (isOtherField(event.target) || !acceptsChat()) return;
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (!text.trim()) return;
    event.preventDefault();
    void addChat(text);
  };
  const listeners = [['dragstart', onDragStart], ['dragend', onDragEnd], ['dragover', onDragOver], ['dragleave', onDragLeave], ['drop', onDrop], ['paste', onPaste]] as const;
  for (const [name, listener] of listeners) document.addEventListener(name, listener as EventListener);

  function orderTab(): HTMLElement {
    const drop = h('div', { class: 'ce-wa-drop' },
      h('strong', null, 'Seret Chat Ke Sini'),
      h('p', { class: 'ce-muted' }, 'Sorot teks di WhatsApp Web resmi lalu seret, atau salin lalu tekan Ctrl+V. Panel tidak membaca WhatsApp; admin yang memindahkan dan mengirim semua pesan.'),
      button('Tempel Chat', { variant: 'primary', icon: 'file', onClick: () => { void pasteFromClipboard(); } }),
      button('Convert Chat Jadi Order', { icon: 'plus', onClick: () => { openOrder(); } }));
    if (!canOrder) return emptyState('shield', 'Tidak Bisa Membuat Order', 'Akun ini tidak punya izin membuat order.');
    const draft = loadDraft(draftKey);
    return h('div', { class: 'ce-stack' }, drop,
      draft?.chat ? card('Draf Belum Diproses', h('p', { class: 'ce-muted ce-wa-clip' }, draft.chat), { footer: button('Lanjutkan Draf', { variant: 'primary', onClick: () => { openOrder(); } }) }) : null,
      waiting.map((text, index) => card('Chat Menunggu Jadi Order', h('p', { class: 'ce-muted ce-wa-clip' }, text), {
        footer: h('div', { class: 'ce-wa-row' },
          button('Jadikan Order', { variant: 'primary', onClick: () => {
            if (order?.isOpen() || loadDraft(draftKey)?.chat) { toast('Selesaikan Draf Yang Ada Dulu.', 'info'); return; }
            keepWaiting(waiting.filter((_, at) => at !== index));
            openOrder().addChat(text);
          } }),
          button('Hapus', { variant: 'ghost', onClick: () => { keepWaiting(waiting.filter((_, at) => at !== index)); } })),
      })),
      unsent.map((item) => {
        const node = card('Invoice Belum Dikirim', h('p', { class: 'ce-keep' }, item.code + ' · ' + item.name + ' — seret kartu ini ke WhatsApp, atau salin pesannya.'), {
          footer: h('div', { class: 'ce-wa-row' },
            button('Salin Pesan Invoice', { variant: 'primary', onClick: () => { void copy(item.message, 'Disalin. Tempel Di WhatsApp Lalu Kirim.'); } }),
            button('Sudah Dikirim', { icon: 'check', onClick: () => { keepUnsent(unsent.filter((other) => other.code !== item.code)); } })),
        });
        node.draggable = true;
        node.addEventListener('dragstart', (event) => { event.dataTransfer?.setData('text/plain', item.message); });
        return node;
      }));
  }


  /**
   * Ruang Driver: who the auction reaches first, plus a ready format to copy/drag by hand. The admin opens the
   * driver's chat in the official WhatsApp Web themselves and presses send; the panel never fills or sends.
   */
  function driverTab(): HTMLElement {
    const host = h('div', { class: 'ce-stack' }, h('p', { class: 'ce-muted ce-keep' }, 'Memuat Driver ON BID…'));
    const format = field({ name: 'driver_format', label: 'Format Order Untuk Driver (Salin Atau Seret Manual)', multiline: true, maxlength: 2000,
      placeholder: 'Contoh:\nOrder CED-…\nAmbil: …\nAntar: …\nPelanggan: …\nOngkir: Rp…' });
    const pinKey = REPLIES_KEY + ':driver-pin:' + account;
    const pinned = load<{ name: string; whatsapp: string } | null>(pinKey, null);
    const pinName = field({ name: 'driver_pin_name', label: 'Nama Driver Terpin', value: pinned?.name ?? '', maxlength: 120 });
    const pinWa = field({ name: 'driver_pin_wa', label: 'WhatsApp Driver Terpin', type: 'tel', inputmode: 'tel', value: pinned?.whatsapp ?? '', placeholder: 'Contoh: 081234567890' });
    const formatCard = card('Siapkan Pesan Driver', h('div', { class: 'ce-stack' }, format.root,
      h('div', { class: 'ce-wa-row' },
        button('Salin Format', { variant: 'primary', onClick: () => { void copy(format.value(), 'Disalin. Tempel Di Chat Driver Lalu Kirim.'); } }),
        button('Simpan Pin Driver', { onClick: () => { save(pinKey, { name: pinName.value(), whatsapp: pinWa.value() }); toast('Driver Terpin Disimpan Di Komputer Ini.', 'success'); } })),
      pinName.root, pinWa.root,
      h('p', { class: 'ce-hint ce-keep' }, 'Buka chat driver sendiri di WhatsApp Web resmi, tempel, lalu tekan kirim. Panel tidak mengisi atau mengirim pesan.')));
    format.root.draggable = true;
    format.root.addEventListener('dragstart', (event) => { event.dataTransfer?.setData('text/plain', format.value()); });
    void get<DriverRow[]>('admin/drivers?status=ACTIVE&limit=100').then(({ data }) => {
      const onBid = data.filter((row) => row.bid_status === 'ON_BID')
        .sort((a, b) => Number(b.gacor ?? false) - Number(a.gacor ?? false)
          || Number(b.operational_state === 'STAY') - Number(a.operational_state === 'STAY')
          || (b.rating_summary?.average ?? 0) - (a.rating_summary?.average ?? 0));
      mount(host, h('div', { class: 'ce-stack' },
        h('p', { class: 'ce-muted ce-keep' }, 'Urutan lelang: Gacor dulu, lalu antrean STAY, lalu rating 4,5 ke atas.'),
        onBid.length ? onBid.map((row) => card(
          h('span', null, row.driver_code + ' — ' + row.full_name),
          h('div', { class: 'ce-wa-row' },
            row.gacor ? badge('GACOR', 'warning', 'star') : row.operational_state === 'STAY' ? badge('STAY', 'success') : badge('Sedang Jalan', 'info'),
            row.rating_summary?.average ? badge('★ ' + Number(row.rating_summary.average).toFixed(1).replace('.', ','), 'neutral') : null,
            typeof row.active_orders === 'number' ? badge(row.active_orders + ' Order Jalan', 'neutral') : null),
          { footer: h('div', { class: 'ce-wa-row' },
            button('Salin Nomor', { size: 'sm', onClick: () => { void copy(row.whatsapp_number, 'Nomor Driver Disalin.'); } }),
            button('Pin Driver Ini', { size: 'sm', onClick: () => {
              pinName.input.value = row.full_name; pinWa.input.value = row.whatsapp_number;
              save(pinKey, { name: row.full_name, whatsapp: row.whatsapp_number });
              toast('Driver Terpin: ' + row.full_name, 'success');
            } })) },
        )) : emptyState('user', 'Tidak Ada Driver ON BID', 'Belum ada driver yang siap menerima order.'),
        formatCard));
    }, () => mount(host, h('div', { class: 'ce-stack' }, emptyState('alert', 'Driver Tidak Terbaca', 'Periksa koneksi lalu buka lagi tab Driver.'), formatCard)));
    return host;
  }

  function repliesTab(): HTMLElement {
    let replies = load<string[]>(repliesKey, DEFAULT_REPLIES);
    const search = field({ name: 'reply_search', label: 'Cari Balasan', type: 'search', placeholder: 'Ketik Satu Kata, Misalnya Alamat' });
    const added = field({ name: 'reply_new', label: 'Balasan Baru', multiline: true, maxlength: 500 });
    const list = h('div', { class: 'ce-stack' });
    const keep = (next: string[]): void => { replies = next; save(repliesKey, next); draw(); };
    const draw = (): void => {
      const query = search.value().toLowerCase();
      const hits = replies.filter((text) => text.toLowerCase().includes(query));
      mount(list, hits.length ? hits.map((text) => {
        const node = h('div', { class: 'ce-card ce-wa-reply', draggable: 'true' }, h('p', { class: 'ce-keep' }, text), h('div', { class: 'ce-wa-row' },
          button('Salin', { size: 'sm', variant: 'primary', onClick: () => { void copy(text, 'Disalin. Tempel Di WhatsApp Lalu Kirim.'); } }),
          button('Hapus', { size: 'sm', variant: 'ghost', onClick: () => { keep(replies.filter((other) => other !== text)); } })));
        node.addEventListener('dragstart', (event) => { event.dataTransfer?.setData('text/plain', text); });
        return node;
      }) : h('p', { class: 'ce-muted' }, 'Tidak Ada Balasan Yang Cocok.'));
    };
    search.input.addEventListener('input', draw);
    draw();
    return h('div', { class: 'ce-stack' }, search.root, list, added.root, button('Simpan Balasan', { icon: 'plus', onClick: () => {
      const text = added.value().trim();
      if (!text) return;
      added.input.value = '';
      keep([...replies.filter((other) => other !== text), text]);
    } }));
  }

  function drawNav(): void {
    const todo = waiting.length + unsent.length;
    const items: [Tab, string, number][] = [['order', 'Order', todo], ['driver', 'Driver', 0], ['status', 'Status', noDriver], ['replies', 'Balas', 0]];
    if (can('operations.read')) items.push(['map', 'Peta', 0]);
    mount(nav, items.map(([id, label, amount]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === id), onClick: () => { if (id === 'status') window.history.replaceState(null, '', '#/order'); show(id); } },
      label, amount ? h('span', { class: 'ce-wa-count' }, String(amount)) : null)));
  }

  function show(next: Tab): void {
    tab = next;
    const host = h('div');
    mount(body, host);
    if (tab === 'status') { if (can('orders.read.all')) renderAdminOrders(host, app, { panelToday: true }); else mount(host, emptyState('shield', 'Tidak Bisa Melihat Order', 'Akun ini tidak punya izin melihat order.')); }
    else if (tab === 'map') renderAdminLive(host, app);
    else mount(host, tab === 'replies' ? repliesTab() : tab === 'driver' ? driverTab() : orderTab());
    drawNav();
  }
  /** Lists change under the admin's hands; only the home tab is redrawn so a search or the map is never reset. */
  function redraw(): void { if (tab === 'order') show('order'); else drawNav(); }

  async function count(): Promise<void> {
    if (!can('orders.read.all')) return;
    try {
      const { page } = await get<{ status: string }[]>('admin/orders?scope=PANEL_TODAY&status=WAITING_ADMIN&limit=1');
      noDriver = page?.counts?.WAITING_ADMIN ?? 0;
      drawNav();
    } catch { /* offline for a moment: the last number stays */ }
  }
  const timer = window.setInterval(() => { if (!document.hidden) void count(); }, 20_000);

  mount(root, h('main', { class: 'ce-wa', id: 'main' }, h('header', { class: 'ce-wa-head' }, nav), body));
  show('order');
  void count();

  return () => {
    window.clearInterval(timer);
    for (const [name, listener] of listeners) document.removeEventListener(name, listener as EventListener);
    document.body.classList.remove('ce-wa-dragging');
  };
}
