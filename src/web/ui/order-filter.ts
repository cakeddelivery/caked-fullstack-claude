import { button, field } from './components.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { rangePicker, type DateRange } from './range-picker.js';

/**
 * Filter daftar order (Cak Ed, 22 Nov 2026, poin 11): tanggal, layanan and (admin, merchant) driver. The values stay for the session so
 * coming back from an order detail keeps the same filter; `query()` is the part to add to the list request.
 */
export type OrderFilterBar = { root: HTMLElement; query: () => string; key: () => string };
const SERVICES = [
  { value: 'ED_FOOD', label: 'Ed Food' }, { value: 'ED_SHOP', label: 'Ed Shop' }, { value: 'ED_SEND', label: 'Ed Send' }, { value: 'ED_BIKE', label: 'Ed Bike' }, { value: 'ED_CAR', label: 'Ed Car' },
];

/** Validasi Region (audit 22 Des 2026), admin only: mirrors REGION_FILTERS in src/modules/orders/list-filter.ts. */
const REGION_RESULTS = [
  { value: 'SESUAI', label: 'Semua Tempat Sesuai' }, { value: 'DIGANTI', label: 'Region Diganti Driver' }, { value: 'BERBEDA', label: 'Region Berbeda' }, { value: 'BELUM', label: 'Belum Lengkap' },
];

export function orderFilterBar(options: { name: string; driver: boolean; region?: boolean; onChange: () => void }): OrderFilterBar {
  const storeKey = 'ce:order-filter:' + options.name;
  let saved: Record<string, string> = {};
  try { saved = JSON.parse(sessionStorage.getItem(storeKey) ?? '{}') as Record<string, string>; } catch { saved = {}; }
  // Cak Ed, 22 Des 2026: one date-range button on the row; the arrow beside it opens Layanan (and Driver, Validasi Region).
  let range: DateRange | null = saved.date_from ? { from: saved.date_from, to: saved.date_to || saved.date_from } : null;
  const service = field({ name: 'service_code', label: 'Layanan', options: SERVICES, placeholder: 'Semua Layanan', value: saved.service_code ?? '' });
  const driver = options.driver ? field({ name: 'driver_q', label: 'Driver', placeholder: 'Nama Atau Kode Driver', value: saved.driver_q ?? '', maxlength: 60 }) : null;
  const region = options.region ? field({ name: 'region_check', label: 'Validasi Region', options: REGION_RESULTS, placeholder: 'Semua Hasil', value: saved.region_check ?? '' }) : null;
  const extra = [service, ...(driver ? [driver] : []), ...(region ? [region] : [])];
  const values = (): Record<string, string> => ({
    ...(range ? { date_from: range.from, date_to: range.to } : {}),
    ...Object.fromEntries(extra.map((item) => [item.name, item.value()]).filter(([, value]) => value)),
  });
  const save = () => { try { sessionStorage.setItem(storeKey, JSON.stringify(values())); } catch { /* not kept in private mode */ } };
  let timer: number | undefined;
  const changed = () => { save(); paintToggle(); options.onChange(); };
  service.input.addEventListener('change', changed);
  region?.input.addEventListener('change', changed);
  driver?.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(changed, 400); });
  const picker = rangePicker({ label: 'Tanggal', placeholder: 'Semua Tanggal', value: range, clearable: true, onChange: (next) => { range = next; changed(); } });
  const clear = button('Hapus Filter', { size: 'sm', variant: 'ghost', icon: 'x', onClick: () => { range = null; picker.set(null); for (const item of extra) item.input.value = ''; changed(); } });
  const query = () => Object.entries(values()).map(([key, value]) => '&' + key + '=' + encodeURIComponent(value)).join('');
  const panel = h('div', { class: 'ce-ofilter-panel', hidden: !(saved.service_code || saved.driver_q || saved.region_check) }, h('div', { class: 'ce-list-filters' }, extra.map((item) => item.root), clear));
  const toggle = h('button', { type: 'button', class: 'ce-icon-btn ce-ofilter-toggle', 'aria-controls': 'ce-ofilter-' + options.name }, icon('maximize', { size: 18 }));
  panel.id = 'ce-ofilter-' + options.name;
  function paintToggle(): void {
    const open = !panel.hidden;
    toggle.replaceChildren(icon(open ? 'minimize' : 'maximize', { size: 18 }));
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', (open ? 'Tutup' : 'Buka') + ' Filter Layanan' + (region ? ', Driver, Dan Validasi Region' : driver ? ' Dan Driver' : ''));
    toggle.classList.toggle('is-set', extra.some((item) => Boolean(item.value())));
  }
  toggle.addEventListener('click', () => { panel.hidden = !panel.hidden; paintToggle(); });
  paintToggle();
  const root = h('div', { class: 'ce-ofilter' }, h('div', { class: 'ce-ofilter-row' }, picker.root, toggle), panel);
  return { root, query, key: () => options.name + query() };
}
