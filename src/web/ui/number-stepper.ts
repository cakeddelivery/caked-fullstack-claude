import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * Number boxes without the browser's tiny spinner arrows: one rounded pill with a round − on the left, the value in the
 * middle (still typeable) and a round + on the right (Cak Ed, 8 Des 2026). Money boxes step by Rp500, counts by 1.
 * Every number field in every portal goes through this (field() in components.ts does it automatically).
 */
export const MONEY_STEP = 500;

const MONEY_WORDS = /\bRp\b|nominal|harga|ongkir|charge|gaji|saldo|hadiah|pembayaran|pembelian|parkir|insentif|iuran|kuota gaji|diskon|potongan|tarif|belanja/i;
const NOT_MONEY = /%|\b(cm|kg|hari|menit|detik|meter|jumlah|qty|urutan|tahun|pengali|rasio|item ke)\b/i;

/** Money when the label says Rp or names an amount; counts, percentages, sizes and years are not. */
export function looksLikeMoney(label: string): boolean {
  if (/\bRp\b/i.test(label)) return true;
  return MONEY_WORDS.test(label) && !NOT_MONEY.test(label);
}

const decimals = (value: number): number => Math.round(value * 1e6) / 1e6;

type StepperOptions = { money?: boolean; step?: number; tab?: boolean };

/** Wraps a number input in the − / + pill and returns the pill; put the returned element in the page in place of the input. */
export function numberStepper(input: HTMLInputElement, options: StepperOptions = {}): HTMLElement {
  const step = options.step ?? (options.money ? MONEY_STEP : 1);
  // A step attribute the browser would check (e.g. 1000) must not reject the Rp500 values this box produces.
  if (options.money && input.getAttribute('step') && input.getAttribute('step') !== 'any') input.setAttribute('step', String(step));
  input.classList.remove('ce-tab', 'ce-tab-input');
  input.classList.add('ce-num-input');
  const bound = (name: 'min' | 'max'): number | null => { const raw = input.getAttribute(name); const value = raw === null || raw === '' ? NaN : Number(raw); return Number.isFinite(value) ? value : null; };
  const label = input.getAttribute('aria-label') ?? 'Angka';
  const minus = h('button', { type: 'button', class: 'ce-num-btn', 'aria-label': 'Kurangi ' + label, tabindex: '-1' }, icon('minus', { size: 16 })) as HTMLButtonElement;
  const plus = h('button', { type: 'button', class: 'ce-num-btn', 'aria-label': 'Tambah ' + label, tabindex: '-1' }, icon('plus', { size: 16 })) as HTMLButtonElement;
  const current = (): number => { const value = Number(input.value); return input.value.trim() !== '' && Number.isFinite(value) ? value : 0; };
  const clamp = (value: number): number => { const min = bound('min'); const max = bound('max'); let next = value; if (max !== null) next = Math.min(next, max); if (min !== null) next = Math.max(next, min); return next; };
  const paint = (): void => {
    const min = bound('min'); const max = bound('max');
    const disabled = input.disabled || input.readOnly;
    minus.disabled = disabled || (min !== null && input.value.trim() !== '' && current() <= min);
    plus.disabled = disabled || (max !== null && current() >= max);
  };
  const move = (direction: 1 | -1): void => {
    const value = current();
    // A value typed off the grid (e.g. 7.200) first snaps to the next Rp500 in that direction, like the native arrows.
    const snapped = direction > 0 ? Math.floor(value / step + 1e-9) * step + step : Math.ceil(value / step - 1e-9) * step - step;
    input.value = String(decimals(clamp(snapped)));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    paint();
  };
  minus.addEventListener('click', () => move(-1));
  plus.addEventListener('click', () => move(1));
  input.addEventListener('input', () => {
    // The starting 0 must not stay in front of what is typed ("055000"): strip leading zeros, keep a lone 0.
    if (/^0\d/.test(input.value)) input.value = input.value.replace(/^0+(?=\d)/, '');
    paint();
  });
  input.addEventListener('change', paint);
  input.addEventListener('focus', () => { if (input.value === '0') input.select(); });
  // Fields that are filled or disabled after the box is built (value set in code, "disabled" for read-only roles).
  new MutationObserver(paint).observe(input, { attributes: true, attributeFilter: ['disabled', 'readonly', 'min', 'max'] });
  queueMicrotask(paint);
  return h('div', { class: options.tab ? 'ce-tab ce-tab-input ce-num-pill ce-num-pill-tab' : 'ce-num-pill' }, minus, input, plus);
}
