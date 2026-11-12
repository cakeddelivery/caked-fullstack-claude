/**
 * Small, light motion helpers (Owner, 12 Nov 2026). Kept dependency-free and cheap for phones with 2 GB RAM: only transform and
 * opacity are animated, work is capped, and prefers-reduced-motion turns every helper into an instant change.
 */
const reduced = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const lastValue = new Map<string, number>();

/** Shows `value` in `el`; when it differs from the value last shown under `key`, counts from the old to the new number
 * (about 800 ms) and flashes the element. The first time a key is shown nothing animates. */
export function countUp(el: HTMLElement, key: string, value: number, format: (n: number) => string): void {
  const from = lastValue.get(key);
  lastValue.set(key, value);
  el.textContent = format(value);
  if (from === undefined || from === value || reduced()) return;
  el.classList.remove('ce-flash');
  void el.offsetWidth;
  el.classList.add('ce-flash');
  const start = performance.now();
  const step = (now: number): void => {
    const p = Math.min(1, (now - start) / 800);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = format(Math.round(from + (value - from) * eased));
    if (p < 1 && el.isConnected) requestAnimationFrame(step); else el.textContent = format(value);
  };
  requestAnimationFrame(step);
}

const COLORS = ['#6834a6', '#f59b46', '#247052', '#b18ae6'];
/** A short confetti burst (24 pieces, about 1.1 s, removed afterwards). Pieces are plain elements moved with transform and opacity only. */
export function celebrate(): void {
  if (reduced() || !document.body) return;
  const layer = document.createElement('div');
  layer.className = 'ce-confetti';
  layer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 24; i += 1) {
    const piece = document.createElement('i');
    const angle = (Math.PI * 2 * i) / 24 + Math.random() * 0.4;
    const distance = 90 + Math.random() * 120;
    piece.style.cssText = 'background:' + COLORS[i % COLORS.length] + ';--x:' + Math.round(Math.cos(angle) * distance) + 'px;--y:' + Math.round(Math.sin(angle) * distance - 40) + 'px;--r:' + Math.round(Math.random() * 540 - 270) + 'deg;animation-delay:' + Math.round(Math.random() * 80) + 'ms';
    layer.appendChild(piece);
  }
  document.body.appendChild(layer);
  window.setTimeout(() => layer.remove(), 1500);
}

/** Celebrates a reward entry once per device: the first time ever only remembers the entry, so opening the wallet for the first
 * time does not replay an old reward. Returns true when it celebrated. */
export function celebrateNewReward(entryId: string): boolean {
  const key = 'ce-last-reward-seen';
  try {
    const seen = localStorage.getItem(key);
    localStorage.setItem(key, entryId);
    if (seen === null || seen === entryId) return false;
  } catch { return false; }
  celebrate();
  return true;
}
