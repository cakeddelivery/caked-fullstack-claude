const NS = 'http://www.w3.org/2000/svg';

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...children: (Node | string)[]): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  for (const child of children) node.append(child);
  return node;
}

/** A simple positive/negative bar chart for a monthly trend — no chart library, plain SVG like the live map. */
export function barChart(rows: readonly { label: string; value: number }[], options: { height?: number; formatValue?: (value: number) => string } = {}): SVGSVGElement {
  const height = options.height ?? 220;
  const width = Math.max(rows.length * 56, 280);
  const format = options.formatValue ?? String;
  const max = Math.max(1, ...rows.map((row) => Math.abs(row.value)));
  const zeroY = height / 2;
  const barMaxHalf = height / 2 - 28;
  const chart = svg('svg', { viewBox: '0 0 ' + width + ' ' + height, class: 'ce-chart', role: 'img', 'aria-label': 'Grafik Tren Bulanan' });
  chart.append(svg('line', { class: 'ce-chart-axis', x1: 0, y1: zeroY, x2: width, y2: zeroY }));
  rows.forEach((row, index) => {
    const barWidth = 28;
    const x = index * 56 + (56 - barWidth) / 2;
    const barHeight = (Math.abs(row.value) / max) * barMaxHalf;
    const y = row.value >= 0 ? zeroY - barHeight : zeroY;
    chart.append(
      svg('rect', { class: 'ce-chart-bar' + (row.value < 0 ? ' is-negative' : ''), x, y, width: barWidth, height: Math.max(barHeight, 1), rx: 3 }),
      svg('title', {}, row.label + ': ' + format(row.value)),
      svg('text', { class: 'ce-chart-label', x: x + barWidth / 2, y: height - 6, 'text-anchor': 'middle' }, row.label),
    );
  });
  return chart;
}
