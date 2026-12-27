import { h, type Child } from '../ui/dom.js';
import { clock, dateTime } from '../ui/format.js';
import { icon, type IconName } from '../ui/icons.js';
import { familyOf, shortStatusLabel, statusLabel, stepsOfFamily, stopWord, type Family } from './order-meta.js';

/**
 * Progress of an order, one look for every role that sees it (Cak Ed, 22 Des 2026): a horizontal row of at most five steps with an icon,
 * a general name and the hour, and an arrow that turns it into the full vertical list with the outlet names, dates and notes.
 */
export type ProgressState = 'done' | 'current' | 'idle' | 'stopped';
export type ProgressStep = { status: string; short: string; full: string; at: string | null; state: ProgressState; icon: IconName; note?: string | null; extra?: Child };
export type ProgressInput = {
  status: string; service_code?: string | null | undefined; service_family?: Family | null | undefined;
  /** Only the events that moved the order (see isProgressEvent), oldest first. */
  events: { status: string | null; at: string; note?: string | null | undefined }[];
  stops?: { total: number; picked: number; names?: (string | null)[] } | null | undefined;
  /** Full names in the reader's own words, e.g. the customer's words of an Ed-Random order. */
  words?: Record<string, string>;
};

export const PROGRESS_WINDOW = 5;

/** The steps that fit the horizontal row: the running step stays third, unless the row starts or ends there. */
export function progressWindow<T extends { state: ProgressState }>(steps: T[], size = PROGRESS_WINDOW): { items: T[]; before: number; after: number } {
  const running = steps.findIndex((step) => step.state === 'current' || step.state === 'stopped');
  const nextIdle = steps.findIndex((step) => step.state === 'idle');
  const active = running >= 0 ? running : nextIdle >= 0 ? nextIdle : steps.length - 1;
  const start = Math.max(0, Math.min(active - Math.floor(size / 2), steps.length - size));
  const items = steps.slice(start, start + size);
  return { items, before: start, after: steps.length - start - items.length };
}

function stepIcon(status: string, code: string | null | undefined, family: Family | null): IconName {
  const vehicle: IconName = code === 'ED_CAR' ? 'car' : 'bike';
  switch (status) {
    case 'WAITING_ADMIN': case 'WAITING_DRIVER': return 'search';
    case 'ASSIGNED': return 'l-receipt-text';
    case 'GOING_TO_PICKUP': case 'GOING_TO_CUSTOMER': return vehicle;
    case 'ARRIVED_PICKUP': return code === 'ED_FOOD' || code === 'ED_SHOP' ? 'shop' : 'pin';
    case 'PICKED_UP': return family === 'TASK' ? 'l-wrench' : 'package';
    case 'ARRIVED_CUSTOMER': return 'pin';
    case 'COMPLETED': return family === 'RIDE' || family === 'TASK' ? 'l-check' : 'home';
    default: return 'cross';
  }
}

type Item = { status: string; outlet?: number };

/** An order with several pickup places repeats the pickup steps for each place, so every stop is recorded (Owner, 6 Okt 2026). */
function itemsOf(family: Family | null, total: number): Item[] {
  const steps = stepsOfFamily(family).map((status): Item => ({ status }));
  if (total <= 1 || family === 'RIDE' || family === 'TASK') return steps;
  const pickup = Array.from({ length: total }, (_, index) => ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP'].map((status): Item => ({ status, outlet: index + 1 }))).flat();
  return [{ status: 'ASSIGNED' }, ...pickup, { status: 'GOING_TO_CUSTOMER' }, { status: 'ARRIVED_CUSTOMER' }, { status: 'COMPLETED' }];
}

function currentIndex(items: Item[], status: string, picked: number): number {
  if (status === 'COMPLETED') return items.length;
  const step = status === 'ACCEPTED' ? 'ASSIGNED' : status;
  // On the way to or at an outlet: the first one not picked up yet; just picked up: the last one that is.
  const outlet = step === 'PICKED_UP' ? Math.max(1, picked) : picked + 1;
  return items.findIndex((item) => item.status === step && (item.outlet === undefined || item.outlet === outlet));
}

export function progressSteps(input: ProgressInput): ProgressStep[] {
  const code = input.service_code ?? null;
  const family = input.service_family ?? familyOf(code);
  const items = itemsOf(family, input.stops?.total ?? 1);
  const byStatus = new Map<string, ProgressInput['events']>();
  for (const event of input.events) if (event.status) byStatus.set(event.status, [...(byStatus.get(event.status) ?? []), event]);
  const lastOf = (status: string): ProgressInput['events'][number] | undefined => byStatus.get(status)?.at(-1);
  // The 2nd GOING_TO_PICKUP is the 2nd outlet's step; a step that happens once shows its latest press.
  const eventOf = (item: Item): ProgressInput['events'][number] | undefined => (item.outlet ? byStatus.get(item.status)?.[item.outlet - 1] : lastOf(item.status));
  const make = (item: Item, state: ProgressState, event: ProgressInput['events'][number] | undefined): ProgressStep => {
    // The outlet is named by its own name (KFC, Geprek Sai); "Outlet 2" only when it has none (Owner, 6 Okt 2026).
    const place = item.outlet ? input.stops?.names?.[item.outlet - 1] ?? stopWord(code) + ' ' + item.outlet : null;
    const full = place ? (item.status === 'PICKED_UP' ? 'Pesanan Diambil · ' : item.status === 'ARRIVED_PICKUP' ? 'Tiba Di Alamat ' : 'Menuju Alamat ') + place : input.words?.[item.status] ?? statusLabel(item.status, family, code);
    return { status: item.status, short: shortStatusLabel(item.status, code, family), full, at: event?.at ?? null, note: event?.note ?? null, state, icon: stepIcon(item.status, code, family) };
  };

  const waiting: Item = { status: 'WAITING_ADMIN' };
  if (input.status === 'CANCELLED' || input.status === 'FAILED') {
    const happened = items.filter((item) => eventOf(item));
    return [...(happened.length ? happened : [waiting]).map((item) => make(item, 'done', eventOf(item))), make({ status: input.status }, 'stopped', lastOf(input.status))];
  }
  const searching = input.status === 'WAITING_ADMIN' || input.status === 'WAITING_DRIVER';
  const current = searching ? -1 : currentIndex(items, input.status, input.stops?.picked ?? 0);
  const steps = items.map((item, index) => {
    const state: ProgressState = index < current ? 'done' : index === current ? 'current' : 'idle';
    // A step still ahead shows no hour, also when the driver was there before a place was added.
    return make(item, state, state === 'idle' ? undefined : eventOf(item));
  });
  return searching ? [make(waiting, 'current', lastOf(input.status)), ...steps] : steps;
}

/** General names of the Mitra steps, by how the configured label starts. */
const PARTNER_WORDS: [string, string, IconName][] = [['ambil barang', 'Ambil Barang', 'package'], ['serahkan barang', 'Serahkan', 'l-check'], ['ambil', 'Ambil Sampel', 'package'], ['tiba di', 'Tiba Di Tujuan', 'pin'], ['otw', 'Menuju Mitra', 'bike'], ['berangkat', 'Berangkat', 'bike'], ['kembali', 'Kembali', 'bike'], ['selesai', 'Selesai', 'l-check']];

/** The places of an Order Mitra. The horizontal row keeps the general name; the hospital or doctor is named in the full list. */
export function partnerSteps(stops: { label: string; result?: 'ADA' | 'KOSONG' | null; reported_at: string | null; extra?: Child }[], cancelled = false): ProgressStep[] {
  const next = stops.findIndex((stop) => stop.reported_at === null);
  const steps = stops.map((stop, index): ProgressStep => {
    const label = stop.label.toLowerCase();
    const [, short, symbol] = PARTNER_WORDS.find(([start]) => label.startsWith(start)) ?? ['', 'Tempat ' + (index + 1), 'pin' as const];
    const result = stop.result === 'ADA' ? ' · Ada' : stop.result === 'KOSONG' ? ' · Kosong' : '';
    return { status: 'STOP_' + (index + 1), short, full: stop.label + result, at: stop.reported_at, state: stop.reported_at ? 'done' : index === next ? 'current' : 'idle', icon: symbol, extra: stop.extra };
  });
  if (!cancelled) return steps;
  return [...steps.filter((step) => step.state === 'done'), { status: 'CANCELLED', short: 'Dibatalkan', full: 'Dibatalkan', at: null, state: 'stopped', icon: 'cross' }];
}

/** Orders the reader opened to the full list; kept while the page redraws itself. */
const expanded = new Set<string>();

function dot(step: ProgressStep): HTMLElement {
  return h('span', { class: 'ce-op-dot', 'aria-hidden': 'true' }, icon(step.state === 'done' ? 'l-check' : step.icon, { size: 18 }));
}

export function orderProgress(steps: ProgressStep[], options: { key: string; title?: string; hint?: string | null }): HTMLElement {
  const { items, before, after } = progressWindow(steps);
  const attrs = (step: ProgressStep): Record<string, unknown> => ({ class: 'ce-op-step is-' + step.state, 'aria-current': step.state === 'current' ? 'step' : undefined });
  const row = h('ol', { class: 'ce-op-row' + (before ? ' has-before' : '') + (after ? ' has-after' : ''), 'aria-label': 'Progress Order' },
    items.map((step) => h('li', attrs(step), dot(step), h('strong', null, step.short), h('small', null, step.at ? clock(step.at) : ''))));
  // Set on the element, not as a style attribute: the page's CSP refuses inline styles.
  row.style.setProperty('--ce-op-count', String(items.length));
  const list = h('ol', { class: 'ce-op-list', 'aria-label': 'Rincian Progress Order' },
    steps.map((step) => h('li', attrs(step), dot(step), h('div', null, h('strong', null, step.full), step.at ? h('small', null, dateTime(step.at) + (step.note ? ' · ' + step.note : '')) : null, step.extra ?? null))));
  const toggle = h('button', { type: 'button', class: 'ce-op-toggle' }, icon('chevronDown', { size: 20 }));
  const draw = (): void => {
    const open = expanded.has(options.key);
    row.hidden = open; list.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Ringkas Progress' : 'Tampilkan Progress Lengkap');
  };
  const head = h('div', { class: 'ce-op-head' }, h('strong', null, options.title ?? 'Progress'), options.hint ? h('small', null, options.hint) : null, toggle);
  // The whole heading is the target, so a thumb does not have to hit the arrow itself.
  head.addEventListener('click', () => { if (!expanded.delete(options.key)) expanded.add(options.key); draw(); });
  draw();
  return h('div', { class: 'ce-op' }, head, row, list);
}

export const orderProgressCard = (steps: ProgressStep[], options: { key: string; title?: string; hint?: string | null }): HTMLElement =>
  h('section', { class: 'ce-card ce-op-card' }, orderProgress(steps, options));
