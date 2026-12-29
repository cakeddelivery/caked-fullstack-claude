import { cleanDraggedChat } from '../../shared/dragged-chat.js';
import { get } from '../ui/api.js';
import { button, card, confirmDialog, emptyState, field, toast } from '../ui/components.js';
import { loadDraft } from '../ui/drafts.js';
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
type Tab = 'order' | 'status' | 'replies' | 'map';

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
const PHONE_ONLY = /^\+?[\d\s()-]{9,20}$/;
const PHONE_INSIDE = /(?:\+?62|\b0)[\s-]?8(?:[\s-]?\d){7,11}/;
const phoneKey = (value: string): string => value.replace(/\D/g, '').replace(/^0/, '62');

function load<T>(key: string, fallback: T): T {
  try { return (JSON.parse(window.localStorage.getItem(key) ?? 'null') as T | null) ?? fallback; } catch { return fallback; }
}
function save(key: string, value: unknown): void {
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage may be blocked: the list then lasts until reload */ }
}
async function copy(text: string, done: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast(done, 'success'); } catch { toast('Tidak Bisa Menyalin. Seret Teksnya Ke WhatsApp.', 'error'); }
}

/** Called on logout, so the next person on this computer does not see them. */
export function clearPanelData(): void {
  try {
    for (const key of Object.keys(window.localStorage)) if (key.startsWith(UNSENT_KEY) || key.startsWith(WAITING_KEY)) window.localStorage.removeItem(key);
  } catch { /* storage blocked: nothing was saved */ }
}

export function mountWaPanel(root: HTMLElement, app: AppContext): () => void {
  const can = (permission: string): boolean => app.identity.permissions.includes(permission);
  const canOrder = can('orders.correct');
  let tab: Tab = 'order';
  let order: ManualOrderHandle | null = null;
  // Per account, and removed on logout: these hold customer names, chats and invoice links.
  const unsentKey = UNSENT_KEY + ':' + (app.identity.id ?? '');
  const waitingKey = WAITING_KEY + ':' + (app.identity.id ?? '');
  let unsent = load<Unsent[]>(unsentKey, []);
  let waiting = load<string[]>(waitingKey, []);
  let noDriver = 0;
  let ownDrag = false;
  const nav = h('div', { class: 'ce-tabs ce-seg ce-wa-nav', role: 'group', 'aria-label': 'Menu Panel' });
  const body = h('div', { class: 'ce-wa-body' });

  const keepUnsent = (next: Unsent[]): void => { unsent = next; save(unsentKey, next); redraw(); };
  const keepWaiting = (next: string[]): void => { waiting = next; save(waitingKey, next); redraw(); };
  const navigate = (path: string): void => { window.history.replaceState(null, '', '#' + path); show('status'); };

  function openOrder(): ManualOrderHandle {
    if (order?.isOpen()) return order;
    order = openAdminOrderDialog(navigate, () => { void count(); }, {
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
    if (PHONE_ONLY.test(text)) { openOrder().setWhatsapp(text.replace(/[^\d+]/g, '')); toast('Nomor Pelanggan Diisi.', 'success'); return; }
    const current = openOrder();
    const other = PHONE_INSIDE.exec(text)?.[0];
    if (other && current.whatsapp() && phoneKey(other) !== phoneKey(current.whatsapp())) {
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
  /** Another field (the number, an address) keeps the normal drag and paste; the chat field and the rest of the panel feed the order. */
  const isOtherField = (node: EventTarget | null): boolean => (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) && !isChatField(node);
  const onDragStart = (): void => { ownDrag = true; };
  const onDragEnd = (): void => { ownDrag = false; document.body.classList.remove('ce-wa-dragging'); };
  const onDragOver = (event: DragEvent): void => {
    if (ownDrag || isOtherField(event.target)) return;
    event.preventDefault();
    document.body.classList.add('ce-wa-dragging');
  };
  const onDragLeave = (event: DragEvent): void => { if (!event.relatedTarget) document.body.classList.remove('ce-wa-dragging'); };
  const onDrop = (event: DragEvent): void => {
    document.body.classList.remove('ce-wa-dragging');
    if (ownDrag || isOtherField(event.target)) return;
    event.preventDefault();
    void addChat(event.dataTransfer?.getData('text/plain') ?? '');
  };
  const onPaste = (event: ClipboardEvent): void => {
    // A stray Ctrl+V on another tab must not be read as an order.
    if (isOtherField(event.target) || (tab !== 'order' && !order?.isOpen())) return;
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
      h('p', { class: 'ce-muted' }, 'Sorot teks di WhatsApp Web lalu seret, atau salin lalu tekan Ctrl+V. Jam dan nama pengirim dibuang otomatis.'),
      button('Tempel Chat', { variant: 'primary', icon: 'file', onClick: () => { void pasteFromClipboard(); } }),
      button('Isi Order Manual', { icon: 'plus', onClick: () => { openOrder(); } }));
    if (!canOrder) return emptyState('shield', 'Tidak Bisa Membuat Order', 'Akun ini tidak punya izin membuat order.');
    const draft = loadDraft('admin-order-create');
    return h('div', { class: 'ce-stack' }, drop,
      draft?.chat ? card('Draf Belum Diproses', h('p', { class: 'ce-muted ce-wa-clip' }, draft.chat), { footer: button('Lanjutkan Draf', { variant: 'primary', onClick: () => { openOrder(); } }) }) : null,
      waiting.map((text, index) => card('Chat Menunggu Jadi Order', h('p', { class: 'ce-muted ce-wa-clip' }, text), {
        footer: h('div', { class: 'ce-wa-row' },
          button('Jadikan Order', { variant: 'primary', onClick: () => {
            if (order?.isOpen() || loadDraft('admin-order-create')?.chat) { toast('Selesaikan Draf Yang Ada Dulu.', 'info'); return; }
            keepWaiting(waiting.filter((_, at) => at !== index));
            openOrder().addChat(text);
          } }),
          button('Hapus', { variant: 'ghost', onClick: () => { keepWaiting(waiting.filter((_, at) => at !== index)); } })),
      })),
      unsent.map((item) => card('Invoice Belum Dikirim', h('p', { class: 'ce-keep' }, item.code + ' · ' + item.name), {
        footer: h('div', { class: 'ce-wa-row' },
          button('Salin Pesan Invoice', { variant: 'primary', onClick: () => { void copy(item.message, 'Disalin. Tempel Di WhatsApp Lalu Kirim.'); } }),
          button('Sudah Dikirim', { icon: 'check', onClick: () => { keepUnsent(unsent.filter((other) => other.code !== item.code)); } })),
      })));
  }

  function repliesTab(): HTMLElement {
    let replies = load<string[]>(REPLIES_KEY, DEFAULT_REPLIES);
    const search = field({ name: 'reply_search', label: 'Cari Balasan', type: 'search', placeholder: 'Ketik Satu Kata, Misalnya Alamat' });
    const added = field({ name: 'reply_new', label: 'Balasan Baru', multiline: true, maxlength: 500 });
    const list = h('div', { class: 'ce-stack' });
    const keep = (next: string[]): void => { replies = next; save(REPLIES_KEY, next); draw(); };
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
    const items: [Tab, string, number][] = [['order', 'Order', todo], ['status', 'Status', noDriver], ['replies', 'Balas', 0]];
    if (can('operations.read')) items.push(['map', 'Peta', 0]);
    mount(nav, items.map(([id, label, amount]) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === id), onClick: () => { if (id === 'status') window.history.replaceState(null, '', '#/order'); show(id); } },
      label, amount ? h('span', { class: 'ce-wa-count' }, String(amount)) : null)));
  }

  function show(next: Tab): void {
    tab = next;
    const host = h('div');
    mount(body, host);
    if (tab === 'status') { if (can('orders.read.all')) renderAdminOrders(host, app); else mount(host, emptyState('shield', 'Tidak Bisa Melihat Order', 'Akun ini tidak punya izin melihat order.')); }
    else if (tab === 'map') renderAdminLive(host, app);
    else mount(host, tab === 'replies' ? repliesTab() : orderTab());
    drawNav();
  }
  /** Lists change under the admin's hands; only the home tab is redrawn so a search or the map is never reset. */
  function redraw(): void { if (tab === 'order') show('order'); else drawNav(); }

  async function count(): Promise<void> {
    if (!can('orders.read.all')) return;
    try {
      const { data } = await get<{ status: string }[]>('admin/orders?status=ACTIVE&limit=100');
      noDriver = data.filter((row) => row.status === 'WAITING_ADMIN').length;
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
