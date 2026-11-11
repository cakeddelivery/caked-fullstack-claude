/**
 * The customer's invoice page: the server signals a change of this one order (status, driver, chat) and the page reloads.
 * EventSource reconnects by itself; every (re)connect also fires `onChange` once so nothing is missed in between.
 * Without the stream (blocked, offline) the page's own slower timers keep working.
 */
export type OrderStream = { live: () => boolean; close: () => void };

export function watchOrder(token: string, onChange: () => void): OrderStream {
  if (typeof EventSource === 'undefined') return { live: () => false, close: () => undefined };
  const source = new EventSource('/api/v1/public/orders/' + encodeURIComponent(token) + '/stream');
  let up = false;
  let timer = 0;
  const fire = (): void => { window.clearTimeout(timer); timer = window.setTimeout(onChange, 150); };
  source.addEventListener('ready', () => { up = true; fire(); });
  source.addEventListener('change', fire);
  source.addEventListener('error', () => { up = false; });
  return { live: () => up, close: () => { window.clearTimeout(timer); source.close(); } };
}
