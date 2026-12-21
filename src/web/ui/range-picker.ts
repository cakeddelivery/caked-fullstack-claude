import { button, openDialog } from './components.js';
import { h, mount } from './dom.js';
import { icon } from './icons.js';

/**
 * Pemilih tanggal satu kolom (Cak Ed, 21 Des 2026): satu tombol yang membuka kalender; klik tanggal awal lalu tanggal akhir,
 * dan rentang di antaranya tersorot. Menggantikan dua isian "Dari Tanggal" dan "Sampai Tanggal" yang memakan tempat di HP.
 * Tanggal berbentuk 'YYYY-MM-DD' (hari kalender WIB), sama dengan yang dikirim ke API.
 */
export type DateRange = { from: string; to: string };

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

const iso = (year: number, month: number, day: number): string => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
const partsOf = (value: string): { year: number; month: number; day: number } => ({ year: Number(value.slice(0, 4)), month: Number(value.slice(5, 7)) - 1, day: Number(value.slice(8, 10)) });
const wibToday = (): string => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

/** "21 Des 2026", atau "1 – 31 Des 2026" bila satu bulan, "28 Des 2026 – 3 Jan 2027" bila lintas bulan. */
export function rangeLabel(range: DateRange): string {
  const a = partsOf(range.from); const b = partsOf(range.to);
  if (range.from === range.to) return a.day + ' ' + SHORT_MONTHS[a.month] + ' ' + a.year;
  if (a.year === b.year && a.month === b.month) return a.day + ' – ' + b.day + ' ' + SHORT_MONTHS[b.month] + ' ' + b.year;
  return a.day + ' ' + SHORT_MONTHS[a.month] + (a.year === b.year ? '' : ' ' + a.year) + ' – ' + b.day + ' ' + SHORT_MONTHS[b.month] + ' ' + b.year;
}

type CalendarOptions = { title: string; mode: 'range' | 'single'; value: DateRange | null; clearable?: boolean; onApply: (range: DateRange | null) => void };

/** Kalender dalam dialog: navigasi bulan, klik awal lalu akhir (mode 'single': satu klik langsung berlaku). */
export function openCalendar(options: CalendarOptions): void {
  const today = wibToday();
  const start = options.value?.from ?? today;
  let view = { year: partsOf(start).year, month: partsOf(start).month };
  let from: string | null = options.value?.from ?? null;
  let to: string | null = options.value?.to ?? null;
  const head = h('div', { class: 'ce-cal-head' });
  const grid = h('div', { class: 'ce-cal-grid', role: 'grid' });
  const summary = h('p', { class: 'ce-cal-summary', 'aria-live': 'polite' });
  const body = h('div', { class: 'ce-cal' }, head, h('div', { class: 'ce-cal-week' }, WEEKDAYS.map((name) => h('span', null, name))), grid, summary);
  let applyButton: HTMLButtonElement | null = null;

  const shift = (delta: number): void => { const next = new Date(Date.UTC(view.year, view.month + delta, 1)); view = { year: next.getUTCFullYear(), month: next.getUTCMonth() }; paint(); };
  const choose = (day: string): void => {
    if (options.mode === 'single') { handle.close(); options.onApply({ from: day, to: day }); return; }
    if (!from || to) { from = day; to = null; } else if (day < from) { to = from; from = day; } else to = day;
    paint();
  };
  function paint(): void {
    mount(head,
      h('button', { type: 'button', class: 'ce-cal-nav', 'aria-label': 'Bulan Sebelumnya', onClick: () => shift(-1) }, icon('chevron', { size: 18 })),
      h('strong', null, MONTHS[view.month] + ' ' + view.year),
      h('button', { type: 'button', class: 'ce-cal-nav', 'aria-label': 'Bulan Berikutnya', onClick: () => shift(1) }, icon('chevron', { size: 18 })));
    head.firstElementChild?.classList.add('is-prev');
    const first = new Date(Date.UTC(view.year, view.month, 1));
    const lead = (first.getUTCDay() + 6) % 7; // Senin = 0
    const total = new Date(Date.UTC(view.year, view.month + 1, 0)).getUTCDate();
    const end = to ?? from;
    const cells: (HTMLElement)[] = [];
    for (let i = 0; i < lead; i += 1) cells.push(h('span', { class: 'ce-cal-blank' }));
    for (let day = 1; day <= total; day += 1) {
      const value = iso(view.year, view.month, day);
      const isStart = value === from; const isEnd = value === end && to !== null;
      const inside = from !== null && end !== null && value > from && value < end;
      const label = day + ' ' + MONTHS[view.month] + ' ' + view.year;
      cells.push(h('button', { type: 'button', role: 'gridcell', class: 'ce-cal-day' + (isStart || (options.mode === 'single' && from === value) ? ' is-start' : '') + (isEnd ? ' is-end' : '') + (inside ? ' is-in' : '') + (value === today ? ' is-today' : '') + (from !== null && to !== null && to !== from && isStart ? ' has-range' : ''), 'aria-label': label, 'aria-pressed': String(isStart || isEnd || inside), onClick: () => choose(value) }, String(day)));
    }
    mount(grid, cells);
    if (options.mode === 'range') {
      const days = from && (to ?? from) ? Math.round((Date.parse((to ?? from)! + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86_400_000) + 1 : 0;
      summary.textContent = !from ? 'Pilih Tanggal Awal.' : !to ? 'Awal ' + rangeLabel({ from, to: from }) + '. Pilih Tanggal Akhir, Atau Tekan Terapkan Untuk Satu Hari.' : rangeLabel({ from, to }) + ' · ' + days + ' Hari';
    } else summary.textContent = 'Pilih Satu Tanggal.';
    if (applyButton) applyButton.disabled = !from;
  }
  const footer = options.mode === 'range'
    ? h('div', { class: 'ce-row' },
      options.clearable ? button('Hapus', { variant: 'ghost', onClick: () => { handle.close(); options.onApply(null); } }) : null,
      applyButton = button('Terapkan', { variant: 'primary', icon: 'check', onClick: () => { if (!from) return; handle.close(); options.onApply({ from, to: to ?? from }); } }))
    : null;
  const handle = openDialog({ title: options.title, variant: 'modal', body: body, ...(footer ? { footer } : {}) });
  paint();
}

/** Tombol satu baris berisi rentang terpilih; menekannya membuka kalender. `set` mengganti tanpa memicu `onChange`. */
export function rangePicker(options: { label?: string; value?: DateRange | null; placeholder?: string; clearable?: boolean; mode?: 'range' | 'single'; onChange: (range: DateRange | null) => void }): { root: HTMLElement; value: () => DateRange | null; set: (range: DateRange | null) => void } {
  let current: DateRange | null = options.value ?? null;
  const text = h('span', { class: 'ce-range-text' });
  const trigger = h('button', { type: 'button', class: 'ce-range', 'aria-haspopup': 'dialog', onClick: () => openCalendar({ title: options.label ?? 'Pilih Tanggal', mode: options.mode ?? 'range', value: current, ...(options.clearable !== undefined ? { clearable: options.clearable } : {}), onApply: (range) => { set(range); options.onChange(range); } }) },
    icon('calendar', { size: 18 }), text);
  function set(range: DateRange | null): void {
    current = range;
    text.textContent = range ? ((options.mode ?? 'range') === 'single' ? rangeLabel({ from: range.from, to: range.from }) : rangeLabel(range)) : (options.placeholder ?? 'Pilih Tanggal');
    trigger.classList.toggle('is-set', range !== null);
    trigger.setAttribute('aria-label', (options.label ?? 'Pilih Tanggal') + ': ' + text.textContent);
    trigger.title = (options.label ?? 'Pilih Tanggal') + ': ' + text.textContent;
  }
  set(current);
  return { root: trigger, value: () => current, set };
}
