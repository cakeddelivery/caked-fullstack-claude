import './ui/no-zoom.js';
import { credentials, get, post, restoreSession } from './ui/api.js';
import { openCustomerLogin } from './ui/customer-login.js';
import { runGame } from './game/engine.js';

// Game Balap Motor page (Cak Ed, 30 Nov 2026). The page itself only handles sign-in and the order being waited for; the engine draws the game
// and every number it shows (points, score, ranking, Garasi, vouchers) comes from the server through the calls below.
const gate = document.querySelector<HTMLElement>('#gate')!;
const body = document.querySelector<HTMLElement>('#gamebody')!;
const orderToken = new URLSearchParams(window.location.search).get('o') ?? '';
const validToken = /^[A-Za-z0-9_-]{43}$/.test(orderToken) ? orderToken : '';

type Ok<T> = Promise<T>;
const api = {
  state: (): Ok<unknown> => get('customer/game/state').then((r) => r.data),
  startRun: (): Ok<unknown> => post('customer/game/runs', {}).then((r) => r.data),
  finishRun: (id: string, payload: unknown): Ok<unknown> => post('customer/game/runs/' + id + '/finish', payload).then((r) => r.data),
  ranking: (month: string): Ok<unknown> => get('customer/game/ranking?month=' + encodeURIComponent(month)).then((r) => r.data),
  purchase: (items: unknown): Ok<unknown> => post('customer/game/purchase', { items }).then((r) => r.data),
  setSkin: (skin: string): Ok<unknown> => post('customer/game/skin', { skin }).then((r) => r.data),
  prizes: (): Ok<unknown> => get('customer/game/prizes').then((r) => r.data),
  claim: (): Ok<unknown> => post('customer/game/prizes/claim', {}).then((r) => r.data),
  orderLink: validToken ? '/portal/' + validToken : '',
  orderStatus: async (): Promise<{ status: string; driver_name: string | null } | null> => {
    if (!validToken) return null;
    const { data } = await get<{ status: string; driver: { name: string } | null }>('public/orders/' + encodeURIComponent(validToken), { anonymous: true });
    return { status: data.status, driver_name: data.driver?.name ?? null };
  },
};

let started = false;
function begin(): void {
  if (started) return;
  started = true;
  gate.classList.add('hid');
  body.classList.remove('hid');
  runGame(api);
}

function showGate(): void {
  gate.classList.remove('hid');
  gate.replaceChildren();
  const title = document.createElement('h2'); title.textContent = 'Masuk Untuk Bermain';
  const note = document.createElement('p'); note.className = 'muted'; note.textContent = 'Game Balap Motor untuk pelanggan Cak Ed. Masuk dengan WhatsApp supaya skor dan hadiahmu tersimpan.';
  const button = document.createElement('button'); button.className = 'btn p'; button.textContent = 'Masuk Dengan WhatsApp';
  button.addEventListener('click', () => openCustomerLogin({ title: 'Masuk Untuk Bermain', intro: 'Kami Kirim Kode 6 Digit Ke WhatsApp Anda.', onSignedIn: () => { void check(); } }));
  const back = document.createElement('a'); back.className = 'btn g lnk'; back.href = '/'; back.textContent = 'Kembali Ke Beranda';
  gate.append(title, note, button, back);
}

async function check(): Promise<void> {
  await restoreSession();
  if (!credentials.token) { showGate(); return; }
  try {
    const { data } = await get<{ customer_id: string | null; guest: boolean }>('auth/me');
    if (data.guest || !data.customer_id) { showGate(); return; }
    begin();
  } catch { showGate(); }
}
void check();
