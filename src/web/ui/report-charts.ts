const NS = 'http://www.w3.org/2000/svg';

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...children: (Node | string)[]): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  for (const child of children) node.append(child);
  return node;
}

/**
 * Grafik Laporan yang bisa diklik (Cak Ed, 13 Des 2026): sumbu angka, label nilai, dan area sentuh minimal 44 px per titik/batang.
 * Tiap titik adalah tombol (fokus keyboard, Enter/Spasi) yang memanggil `onSelect`, supaya klik hari/bulan/jam membuka data yang dituju.
 * Gambar memakai viewBox 360 lebar tetap sehingga teks tetap terbaca di HP.
 */
export type ChartPoint = { key: string; label: string; value: number; valueLabel: string; tip: string; partial?: boolean };
type ChartOptions = { ariaLabel: string; minHeight?: number; onSelect?: ((point: ChartPoint) => void) | undefined; selectedKey?: string | null | undefined; axisLabel?: (value: number) => string; highlightTop?: number };

/** Lebar gambar awal sebelum kotak grafik terukur; setelah itu gambar mengikuti lebar kartu (1 satuan gambar = 1 piksel layar). */
const FALLBACK_W = 360;
/** A "nice" ceiling for the axis so ticks read 0, 20, 40... instead of odd numbers. */
export function niceMax(value: number): number {
  if (value <= 0) return 4;
  const exponent = Math.pow(10, Math.floor(Math.log10(value)));
  for (const step of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (step * exponent >= value) return step * exponent;
  return 10 * exponent;
}

function makeHit(point: ChartPoint, x: number, width: number, height: number, options: ChartOptions): SVGRectElement {
  const hit = svg('rect', { x, y: 0, width, height, class: 'ce-chart-hit', tabindex: options.onSelect ? 0 : -1, role: options.onSelect ? 'button' : 'img', 'aria-label': point.tip }, svg('title', {}, point.tip));
  if (options.onSelect) {
    const choose = (): void => options.onSelect!(point);
    hit.addEventListener('click', choose);
    hit.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(); } });
  }
  return hit;
}

function drawLine(points: readonly ChartPoint[], options: ChartOptions, W: number): SVGSVGElement {
  const H = Math.round(Math.min(280, Math.max(options.minHeight ?? 190, W * 0.3))); const left = 44; const right = W - 12; const top = 22; const bottom = H - 40;
  const axis = niceMax(Math.max(0, ...points.map((point) => point.value)));
  const format = options.axisLabel ?? String;
  const chart = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'ce-chart ce-chart-click', role: 'group', 'aria-label': options.ariaLabel });
  for (let i = 0; i <= 4; i += 1) {
    const y = bottom - (i / 4) * (bottom - top);
    chart.append(svg('line', { x1: left, x2: right, y1: y, y2: y, class: 'ce-chart-grid' }), svg('text', { x: left - 6, y: y + 4, class: 'ce-chart-label', 'text-anchor': 'end' }, format((axis / 4) * i)));
  }
  const step = points.length > 1 ? (right - left - 16) / (points.length - 1) : 0;
  const xs = points.map((_, index) => left + 8 + index * step);
  const ys = points.map((point) => bottom - (point.value / axis) * (bottom - top));
  if (points.length) {
    const line = points.map((_, index) => (index ? 'L' : 'M') + xs[index]!.toFixed(1) + ' ' + ys[index]!.toFixed(1)).join(' ');
    chart.append(svg('path', { d: line + ' L' + xs[xs.length - 1]!.toFixed(1) + ' ' + bottom + ' L' + xs[0]!.toFixed(1) + ' ' + bottom + ' Z', class: 'ce-chart-area' }), svg('path', { d: line, class: 'ce-chart-line' }));
  }
  const labelEvery = Math.max(1, Math.ceil(points.length / 8));
  const showValues = points.length <= 10;
  points.forEach((point, index) => {
    const selected = options.selectedKey === point.key;
    chart.append(svg('circle', { cx: xs[index]!, cy: ys[index]!, r: selected ? 6.5 : 4.5, class: 'ce-chart-dot' + (point.partial ? ' is-partial' : '') + (selected ? ' is-selected' : '') }));
    if (showValues) chart.append(svg('text', { x: xs[index]!, y: Math.max(ys[index]! - 9, 12), class: 'ce-chart-value', 'text-anchor': 'middle' }, point.valueLabel));
    if (index % labelEvery === 0 || index === points.length - 1) chart.append(svg('text', { x: xs[index]!, y: H - 12, class: 'ce-chart-label', 'text-anchor': 'middle' }, point.label));
  });
  // Hit areas last so they sit on top; each spans the full height of its column (>= 44 px wide when there is room).
  const slot = points.length > 1 ? Math.max(step, 28) : 60;
  points.forEach((point, index) => chart.append(makeHit(point, xs[index]! - slot / 2, slot, H, options)));
  return chart;
}

function drawColumns(points: readonly ChartPoint[], options: ChartOptions & { signed?: boolean }, W: number): SVGSVGElement {
  const H = Math.round(Math.min(280, Math.max(options.minHeight ?? (options.signed ? 190 : 170), W * 0.28))); const left = 10; const right = W - 10;
  const max = Math.max(1, ...points.map((point) => Math.abs(point.value)));
  const zeroY = options.signed ? Math.round(H * 0.5) : H - 32;
  const half = options.signed ? Math.round(H * 0.5) - 32 : H - 32 - 26;
  const chart = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'ce-chart ce-chart-click', role: 'group', 'aria-label': options.ariaLabel });
  chart.append(svg('line', { class: 'ce-chart-axis', x1: left, y1: zeroY, x2: right, y2: zeroY }));
  const slot = (right - left) / Math.max(points.length, 1);
  const barWidth = Math.min(slot * 0.62, 56);
  const ranked = [...points].sort((a, b) => b.value - a.value).slice(0, options.highlightTop ?? 0).map((point) => point.key);
  const labelEvery = Math.max(1, Math.ceil(points.length * 26 / (right - left)));
  points.forEach((point, index) => {
    const x = left + index * slot + (slot - barWidth) / 2;
    const barHeight = point.value === 0 ? 0 : Math.max((Math.abs(point.value) / max) * half, 2);
    const negative = point.value < 0;
    const y = negative ? zeroY : zeroY - barHeight;
    const selected = options.selectedKey === point.key;
    chart.append(svg('rect', { x, y, width: barWidth, height: barHeight, rx: 3, class: 'ce-chart-bar' + (negative ? ' is-negative' : '') + (ranked.includes(point.key) || selected ? ' is-peak' : '') }));
    if (points.length <= 14 && point.value !== 0) chart.append(svg('text', { x: x + barWidth / 2, y: negative ? y + barHeight + 12 : y - 4, class: 'ce-chart-value is-small' + (negative ? ' is-negative' : ''), 'text-anchor': 'middle' }, point.valueLabel));
    if (index % labelEvery === 0) chart.append(svg('text', { x: x + barWidth / 2, y: options.signed ? (negative ? zeroY - 6 : zeroY + 14) : H - 14, class: 'ce-chart-label', 'text-anchor': 'middle' }, point.label));
  });
  points.forEach((point, index) => chart.append(makeHit(point, left + index * slot, slot, H, options)));
  return chart;
}

/**
 * Kotak grafik yang mengikuti lebar kartunya (Cak Ed, 21 Des 2026: grafik kecil di tengah dan huruf raksasa di kartu lebar).
 * Gambar dibuat ulang saat lebar berubah, jadi ukuran huruf tetap wajar dan batang atau titik mengisi kartu.
 */
function responsive(draw: (width: number) => SVGSVGElement): HTMLElement {
  const box = document.createElement('div');
  box.className = 'ce-chart-box';
  let width = 0;
  const paint = (next: number): void => { width = next; box.replaceChildren(draw(next)); };
  paint(FALLBACK_W);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      const next = Math.floor(box.clientWidth);
      if (next >= 200 && Math.abs(next - width) >= 8) paint(next);
    }).observe(box);
  }
  return box;
}

export const lineChart = (points: readonly ChartPoint[], options: ChartOptions): HTMLElement => responsive((width) => drawLine(points, options, width));
/** Vertical bars; `signed` draws negative values below a zero line (laba/rugi). */
export const columnChart = (points: readonly ChartPoint[], options: ChartOptions & { signed?: boolean }): HTMLElement => responsive((width) => drawColumns(points, options, width));
