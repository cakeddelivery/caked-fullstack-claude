import { button, field } from './components.js';
import { h } from './dom.js';

/**
 * Filter daftar order (Cak Ed, 22 Nov 2026, poin 11): tanggal, layanan and (admin, merchant) driver. The values stay for the session so
 * coming back from an order detail keeps the same filter; `query()` is the part to add to the list request.
 */
export type OrderFilterBar = { root: HTMLElement; query: () => string; key: () => string };
const SERVICES = [
  { value: 'ED_FOOD', label: 'Ed Food' }, { value: 'ED_SHOP', label: 'Ed Shop' }, { value: 'ED_SEND', label: 'Ed Send' }, { value: 'ED_BIKE', label: 'Ed Bike' }, { value: 'ED_CAR', label: 'Ed Car' },
];

export function orderFilterBar(options: { name: string; driver: boolean; onChange: () => void }): OrderFilterBar {
  const storeKey = 'ce:order-filter:' + options.name;
  let saved: Record<string, string> = {};
  try { saved = JSON.parse(sessionStorage.getItem(storeKey) ?? '{}') as Record<string, string>; } catch { saved = {}; }
  const from = field({ name: 'date_from', label: 'Dari Tanggal', type: 'date', value: saved.date_from ?? '' });
  const to = field({ name: 'date_to', label: 'Sampai Tanggal', type: 'date', value: saved.date_to ?? '' });
  const service = field({ name: 'service_code', label: 'Layanan', options: SERVICES, placeholder: 'Semua Layanan', value: saved.service_code ?? '' });
  const driver = options.driver ? field({ name: 'driver_q', label: 'Driver', placeholder: 'Nama Atau Kode Driver', value: saved.driver_q ?? '', maxlength: 60 }) : null;
  const fields = [from, to, service, ...(driver ? [driver] : [])];
  const values = (): Record<string, string> => Object.fromEntries(fields.map((item) => [item.name, item.value()]).filter(([, value]) => value));
  const save = () => { try { sessionStorage.setItem(storeKey, JSON.stringify(values())); } catch { /* not kept in private mode */ } };
  let timer: number | undefined;
  const changed = () => { save(); options.onChange(); };
  for (const item of [from, to, service]) item.input.addEventListener('change', changed);
  driver?.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(changed, 400); });
  const clear = button('Hapus Filter', { size: 'sm', variant: 'ghost', icon: 'x', onClick: () => { for (const item of fields) item.input.value = ''; changed(); } });
  const query = () => Object.entries(values()).map(([key, value]) => '&' + key + '=' + encodeURIComponent(value)).join('');
  const active = Object.keys(saved).length > 0;
  const root = h('details', { class: 'ce-fold ce-list-filter', open: active }, h('summary', null, 'Filter Tanggal, Layanan' + (driver ? ', Driver' : '')),
    h('div', { class: 'ce-list-filters' }, fields.map((item) => item.root), clear));
  return { root, query, key: () => options.name + query() };
}
