const NS = 'http://www.w3.org/2000/svg';

export type ServiceIconCode = 'FOOD' | 'SHOP' | 'BIKE' | 'SEND' | 'CAR' | 'RANDOM' | 'CASH';

/**
 * Two-tone service pictures for the marketplace home (48x48 grid). Each shape carries a role class that ui.css colours from
 * the service's own palette: `f` soft fill, `f2`/`f3` deeper fills, `l` dark outline, `a` accent stroke, `a2` accent dot,
 * `w` window glass, `hl` highlight; `thin` lightens a line.
 */
const SHAPES: Record<ServiceIconCode, { cls: string; d?: string; c?: [number, number, number] }[]> = {
  FOOD: [
    { cls: 'f', d: 'M6 22h36c0 10.5-7.5 18-18 18S6 32.5 6 22z' },
    { cls: 'a thin', d: 'M9 28.5c3-3.2 5.2 3 8.4 0s5.2 3 8.4 0 5.2 3 8.4 0 3.4 1.2 4.8 0' },
    { cls: 'l', d: 'M6 22h36c0 10.5-7.5 18-18 18S6 32.5 6 22z' },
    { cls: 'l', d: 'M4.5 22h39' }, { cls: 'l', d: 'M17 43h14' },
    { cls: 'l thin', d: 'M16 7.5c-2.2 2.2 2.2 4.2 0 6.8' }, { cls: 'l thin', d: 'M24 5c-2.2 2.2 2.2 4.2 0 6.8' }, { cls: 'l thin', d: 'M32 7.5c-2.2 2.2 2.2 4.2 0 6.8' },
    { cls: 'hl', d: 'M12 26.5c.5 4 2.6 7 5.5 8.8' },
  ],
  SHOP: [
    { cls: 'f', d: 'M10 17h28l2.2 21.4a3 3 0 0 1-3 3.3H10.8a3 3 0 0 1-3-3.3z' },
    { cls: 'l', d: 'M10 17h28l2.2 21.4a3 3 0 0 1-3 3.3H10.8a3 3 0 0 1-3-3.3z' },
    { cls: 'l', d: 'M17 17v-3.5a7 7 0 0 1 14 0V17' },
    { cls: 'a', d: 'M17 27.5a7 7 0 0 0 14 0' },
    { cls: 'hl', d: 'M13.5 22v9' },
  ],
  BIKE: [
    { cls: 'f', c: [10.5, 33, 6.2] }, { cls: 'f', c: [37.5, 33, 6.2] },
    { cls: 'f', d: 'M14 31c1-5 4-8 9-8h8l5 8z' },
    { cls: 'l', c: [10.5, 33, 6.2] }, { cls: 'l', c: [37.5, 33, 6.2] },
    { cls: 'l', d: 'M10.5 33 17 24h12l8.5 9' },
    { cls: 'l', d: 'M32 22l-2.5-9H36' }, { cls: 'l thin', d: 'M32 22l5.5 11' },
    { cls: 'a', d: 'M15.5 21.5h9' },
    { cls: 'a2', c: [10.5, 33, 1.8] }, { cls: 'a2', c: [37.5, 33, 1.8] },
  ],
  SEND: [
    { cls: 'f2', d: 'M24 5.5 40 14v19L24 42.5 8 33V14z' },
    { cls: 'f', d: 'M24 5.5 40 14 24 22.5 8 14z' },
    { cls: 'f3', d: 'M40 14v19L24 42.5V22.5z' },
    { cls: 'l', d: 'M24 5.5 40 14v19L24 42.5 8 33V14z' },
    { cls: 'l', d: 'M8 14l16 8.5L40 14' }, { cls: 'l', d: 'M24 22.5v20' },
    { cls: 'a', d: 'M16 9.8l16 8.5' },
    { cls: 'hl', d: 'M12 24.5v4.5' },
  ],
  CAR: [
    { cls: 'f', d: 'M6.5 25 11 12.8a4 4 0 0 1 3.8-2.6h18.4a4 4 0 0 1 3.8 2.6L41.5 25v13a2 2 0 0 1-2 2H35a2 2 0 0 1-2-2v-2.5H15V38a2 2 0 0 1-2 2H8.5a2 2 0 0 1-2-2z' },
    { cls: 'w', d: 'M11.5 25 14.6 15.5h18.8L36.5 25z' },
    { cls: 'l', d: 'M6.5 25 11 12.8a4 4 0 0 1 3.8-2.6h18.4a4 4 0 0 1 3.8 2.6L41.5 25v13a2 2 0 0 1-2 2H35a2 2 0 0 1-2-2v-2.5H15V38a2 2 0 0 1-2 2H8.5a2 2 0 0 1-2-2z' },
    { cls: 'l thin', d: 'M11.5 25 14.6 15.5h18.8L36.5 25z' }, { cls: 'l', d: 'M6.5 25h35' },
    { cls: 'a2', c: [13.5, 30, 2.6] }, { cls: 'a2', c: [34.5, 30, 2.6] },
    { cls: 'l', d: 'M20 31h8' }, { cls: 'l', d: 'M4 22h3' }, { cls: 'l', d: 'M41 22h3' },
  ],
  CASH: [
    { cls: 'f2', d: 'M8 17h33a2 2 0 0 1 2 2v17a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V19a2 2 0 0 1 2-2z' },
    { cls: 'f', d: 'M5 11h33a2 2 0 0 1 2 2v17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V13a2 2 0 0 1 2-2z' },
    { cls: 'l', d: 'M5 11h33a2 2 0 0 1 2 2v17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V13a2 2 0 0 1 2-2z' },
    { cls: 'l', c: [21.5, 21.5, 5.6] }, { cls: 'a2', c: [9, 21.5, 1.8] }, { cls: 'a2', c: [34, 21.5, 1.8] },
    { cls: 'l thin', d: 'M43 19v17a2 2 0 0 1-2 2H11' },
    { cls: 'hl', d: 'M7.5 14.5h7' },
    { cls: 'a', d: 'M13 43h22M31 39l4 4-4 4' },
  ],
  RANDOM: [
    { cls: 'f2', d: 'M12 15.5 30 12.8a4 4 0 0 1 4.6 3.3L38 36a4 4 0 0 1-3.3 4.6L16.8 43.3a4 4 0 0 1-4.6-3.3L8.8 20.1a4 4 0 0 1 3.2-4.6z' },
    { cls: 'f', d: 'M9.5 13 27.5 10.3a4 4 0 0 1 4.6 3.3L35.5 33.5a4 4 0 0 1-3.3 4.6L14.3 40.8a4 4 0 0 1-4.6-3.3L6.3 17.6A4 4 0 0 1 9.5 13z' },
    { cls: 'l', d: 'M9.5 13 27.5 10.3a4 4 0 0 1 4.6 3.3L35.5 33.5a4 4 0 0 1-3.3 4.6L14.3 40.8a4 4 0 0 1-4.6-3.3L6.3 17.6A4 4 0 0 1 9.5 13z' },
    { cls: 'a2', c: [13.6, 18.6, 2.2] }, { cls: 'a2', c: [28.2, 16.4, 2.2] }, { cls: 'a2', c: [20.9, 25.7, 2.2] }, { cls: 'a2', c: [13.6, 33.4, 2.2] }, { cls: 'a2', c: [28.2, 31.2, 2.2] },
    { cls: 'hl', d: 'M12 22.5l.8 5' },
    { cls: 'a', d: 'M40 3.5v8M36 7.5h8' }, { cls: 'a thin', d: 'M43 17v4M41 19h4' },
  ],
};

export function serviceIcon(code: ServiceIconCode, size = 40): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'ce-icon ce-service-art');
  for (const shape of SHAPES[code]) {
    const el = document.createElementNS(NS, shape.c ? 'circle' : 'path');
    el.setAttribute('class', shape.cls);
    if (shape.c) { el.setAttribute('cx', String(shape.c[0])); el.setAttribute('cy', String(shape.c[1])); el.setAttribute('r', String(shape.c[2])); } else el.setAttribute('d', shape.d!);
    svg.append(el);
  }
  return svg;
}
