import qrcode from '../vendor/qrcode-generator.cjs';
import { post, type ApiError } from './api.js';
import { button, withBusy } from './components.js';
import { h, mount } from './dom.js';
import { icon } from './icons.js';

export type WaSession = { session: { access_token: string; expires_at: string } };
export type WaChallenge = { registered: boolean; challenge_id: string; expires_at: string; text: string; receiver: string; whatsapp_url: string };
/** What the sign-in page may offer (GET auth/capabilities). `on`: people send us the code; `shown`: and that works right now. */
export type WaCapabilities = { whatsapp_otp?: boolean; whatsapp_login?: { on: boolean; shown: boolean } };
type Status = 'WAITING' | 'OTHER_NUMBER' | 'TEXT_CHANGED' | 'READY' | 'EXPIRED';
type Pending = { phone: string; challenge: WaChallenge };

const POLL_MS = 3_000;
const STORE_KEY = 'ce-wa-login';
const QR_CELL = 5;

/**
 * Phones sometimes drop the page while the person is in WhatsApp. What is kept here only lets it pick up where it was:
 * the right to sign in sits in an httpOnly cookie, and the code is worth nothing unless it is sent from the person's own number.
 */
const remember = (pending: Pending | null): void => {
  try { if (pending) localStorage.setItem(STORE_KEY, JSON.stringify(pending)); else localStorage.removeItem(STORE_KEY); } catch { /* private mode: no resume */ }
};
export function pendingWaLogin(): Pending | null {
  try {
    const pending = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as Pending | null;
    // The server gives a received message five more minutes, so an address just past its time may still be good; it has the last word.
    if (!pending || Date.parse(pending.challenge.expires_at) + 5 * 60_000 < Date.now()) { remember(null); return null; }
    return pending;
  } catch { return null; }
}

const deviceName = (): string => {
  const agent = navigator.userAgent;
  const browser = /Edg\//.test(agent) ? 'Edge' : /SamsungBrowser/.test(agent) ? 'Samsung Internet' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : 'Browser';
  const system = /Android/.test(agent) ? 'Android' : /iPhone|iPad/.test(agent) ? 'iPhone' : /Windows/.test(agent) ? 'Windows' : /Mac OS/.test(agent) ? 'Mac' : 'Web';
  return browser + ' ' + system;
};

function qrCanvas(value: string): HTMLCanvasElement {
  const code = qrcode(0, 'L');
  code.addData(value);
  code.make();
  const count = code.getModuleCount();
  const size = (count + 8) * QR_CELL;
  const canvas = h('canvas', { width: String(size), height: String(size), class: 'ce-wa-qr', role: 'img', 'aria-label': 'Kode QR Untuk Membuka WhatsApp Di HP' }) as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000000';
  for (let row = 0; row < count; row += 1) for (let column = 0; column < count; column += 1) if (code.isDark(row, column)) ctx.fillRect((column + 4) * QR_CELL, (row + 4) * QR_CELL, QR_CELL, QR_CELL);
  return canvas;
}

const readable = (phone: string): string => phone.replace(/^\+62/, '0').replace(/(\d{4})(?=\d)/g, '$1-');

/**
 * The screen after typing a number: open WhatsApp, send the message as it is, come back. The page notices by itself that the
 * message arrived (it asks every few seconds and when the person returns) and signs in without another tap.
 */
export function waLoginStep(root: HTMLElement, options: Pending & { onSession: (data: WaSession) => void | Promise<void>; onNewCode: () => Promise<void>; onChangeNumber: () => void }): void {
  const { challenge, phone } = options;
  remember({ challenge, phone });
  let finished = false;
  let asking = false;
  let opened = false;
  let failures = 0;

  const state = h('p', { class: 'ce-wa-state', role: 'status' });
  const say = (text: string, tone: 'wait' | 'warn' = 'wait') => { state.className = 'ce-wa-state' + (tone === 'warn' ? ' ce-wa-state-warn' : ''); mount(state, icon(tone === 'warn' ? 'alert' : 'history', { size: 16 }), h('span', null, text)); };
  const open = h('a', { class: 'ce-btn ce-btn-primary ce-btn-full ce-btn-lg', href: challenge.whatsapp_url, target: '_blank', rel: 'noopener', onClick: () => { opened = true; void ask(); } }, icon('whatsapp', { size: 20 }), h('span', null, 'Buka WhatsApp'));
  const fresh = button('Buat Kode Baru', { variant: 'ghost', full: true, onClick: (_event, self) => { void withBusy(self, async () => { stop(); await options.onNewCode(); }, (error) => { say(error.message, 'warn'); }); } });
  const change = button('Ganti Nomor', { variant: 'ghost', full: true, onClick: () => { stop(); remember(null); options.onChangeNumber(); } });
  const send = h('div', { class: 'ce-stack ce-wa-send' },
    h('p', { class: 'ce-muted ce-keep' }, 'Kirim Pesan Ini Dari WhatsApp Nomor ', h('strong', null, phone), '. Jangan Diubah. Setelah Terkirim, Kembali Ke Halaman Ini Dan Anda Langsung Masuk.'),
    h('div', { class: 'ce-wa-message' }, challenge.text),
    open,
    h('div', { class: 'ce-wa-scan' }, qrCanvas(challenge.whatsapp_url), h('p', { class: 'ce-muted' }, 'WhatsApp Anda Di HP? Pindai Kode Ini Dengan Kamera HP.')),
    h('p', { class: 'ce-hint ce-keep' }, 'Nomor Resmi Cak Ed: ' + readable(challenge.receiver) + '. Jangan Pernah Mengirim Kode Yang Diberikan Orang Lain.'));

  function stop(): void {
    finished = true;
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onReturn);
  }
  function expire(message: string): void {
    stop();
    remember(null);
    send.hidden = true;
    say(message, 'warn');
  }
  async function ask(): Promise<void> {
    if (finished || asking) return;
    asking = true;
    try {
      const { data } = await post<{ status: Status }>('auth/wa-login/check', { challenge_id: challenge.challenge_id, ...(opened ? { opened } : {}) }, { anonymous: true });
      failures = 0;
      if (finished) return;
      if (data.status === 'EXPIRED') expire('Kode Sudah Habis. Buat Kode Baru Untuk Melanjutkan.');
      else if (data.status === 'OTHER_NUMBER') say('Pesan Datang Dari Nomor Lain. Kirim Dari WhatsApp Nomor ' + phone + '.', 'warn');
      else if (data.status === 'TEXT_CHANGED') say('Isi Pesan Berubah. Ketuk Buka WhatsApp Lagi Lalu Kirim Tanpa Diubah.', 'warn');
      else if (data.status === 'READY') await enter();
    } catch {
      failures += 1;
      if (failures >= 3 && !finished) say('Koneksi Terputus. Kami Terus Mencoba.', 'warn');
    } finally { asking = false; }
  }
  async function enter(): Promise<void> {
    stop();
    send.hidden = true;
    say('Pesan Diterima. Sedang Masuk…');
    try {
      const { data } = await post<WaSession>('auth/wa-login/complete', { challenge_id: challenge.challenge_id, device: { name: deviceName(), platform: 'web' } }, { anonymous: true });
      remember(null);
      await options.onSession(data);
    } catch (error) { expire((error as ApiError).message); }
  }
  const onReturn = () => { if (!document.hidden) void ask(); };
  const timer = window.setInterval(() => {
    if (!root.isConnected || !state.isConnected) { stop(); return; }
    if (!document.hidden) void ask();
  }, POLL_MS);
  document.addEventListener('visibilitychange', onReturn);

  say('Menunggu Pesan Anda. Kode Berlaku 5 Menit.');
  mount(root, h('div', { class: 'ce-stack ce-wa-login' }, state, send, fresh, change));
}
