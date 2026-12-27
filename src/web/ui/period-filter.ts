import { h, mount } from './dom.js';
import { rangePicker, type DateRange } from './range-picker.js';

export type { DateRange };
export type PeriodPreset = 'all' | 'today' | 'week' | 'month';

const wibNow = (): Date => new Date(Date.now() + 7 * 3_600_000);
const isoOf = (date: Date): string => date.toISOString().slice(0, 10);
const LABEL: Record<PeriodPreset, string> = { all: 'Semua', today: 'Hari Ini', week: '7 Hari', month: 'Bulan Ini' };

/** Rentang tanggal WIB sebuah pilihan cepat; `all` berarti tanpa batas. */
export function presetRange(preset: PeriodPreset): DateRange | null {
  const now = wibNow();
  const to = isoOf(now);
  if (preset === 'all') return null;
  if (preset === 'today') return { from: to, to };
  if (preset === 'week') return { from: isoOf(new Date(now.getTime() - 6 * 86_400_000)), to };
  return { from: to.slice(0, 8) + '01', to: isoOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))) };
}

/** Filter periode (Cak Ed, 23 Des 2026): tombol cepat ditambah rentang tanggal bebas, satu bentuk di semua daftar Keuangan. */
export function periodFilter(presets: readonly PeriodPreset[], initial: PeriodPreset, onChange: (range: DateRange | null) => void): HTMLElement {
  let preset: PeriodPreset | null = initial;
  let custom: DateRange | null = null;
  const root = h('div', { class: 'ce-periodbar' });
  const draw = (): void => {
    const picker = rangePicker({ label: 'Rentang Tanggal', value: custom ? { ...custom } : null, placeholder: 'Rentang Tanggal', clearable: true, onChange: (range) => {
      custom = range; preset = range ? null : initial; draw(); onChange(range ?? presetRange(initial));
    } });
    mount(root, h('div', { class: 'ce-pqs' + (presets.length === 3 ? ' ce-pqs-three' : ''), role: 'group', 'aria-label': 'Periode' }, presets.map((value) =>
      h('button', { type: 'button', class: 'ce-pq', 'aria-pressed': String(preset === value), onClick: () => { preset = value; custom = null; draw(); onChange(presetRange(value)); } }, LABEL[value]))), picker.root);
  };
  draw();
  return root;
}
