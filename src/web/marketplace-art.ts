/** Small duotone illustrations for the Marketplace: the five service icons on Beranda and a picture per Food
 * category. Every shape uses `currentColor` — solid for the main body, a faint fill for the supporting parts — so
 * the tint of the tile behind it (set per service/category in ui.css) colours the whole picture. The strings are
 * static literals, never user input. */

const STROKE = 'fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"';
const SOFT = 'fill="currentColor" fill-opacity=".22"';
const SOLID = 'fill="currentColor"';

function svg(inner: string, size: number): SVGElement {
  const template = document.createElement('template');
  template.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="' + size + '" height="' + size + '" aria-hidden="true" focusable="false">' + inner + '</svg>';
  return template.content.firstElementChild as SVGElement;
}

const SERVICE_SHAPES: Record<string, string> = {
  FOOD: '<path d="M6 21h28a14 14 0 0 1-28 0z" ' + SOFT + '/><path d="M6 21h28a14 14 0 0 1-28 0z" ' + STROKE + '/><path d="M15 15c-2-2 2-3 0-6M21 15c-2-2 2-3 0-6M27 15c-2-2 2-3 0-6" ' + STROKE + ' stroke-opacity=".55"/>',
  BIKE: '<circle cx="10" cy="28" r="5.5" ' + STROKE + '/><circle cx="31" cy="28" r="5.5" ' + STROKE + '/><path d="M10 28l5-10h8l4 10M23 18l-3-5h-4M16 18h9" ' + STROKE + '/><path d="M15 18h9l3 10H10z" ' + SOFT + '/><circle cx="31" cy="28" r="2" ' + SOLID + '/><circle cx="10" cy="28" r="2" ' + SOLID + '/>',
  SEND: '<path d="M7 14l13-6 13 6v14L20 34 7 28z" ' + SOFT + '/><path d="M7 14l13-6 13 6v14L20 34 7 28zM7 14l13 6 13-6M20 20v14" ' + STROKE + '/><path d="M13.5 11l13 6" ' + STROKE + ' stroke-opacity=".55"/>',
  SHOP: '<path d="M9 14h22l-2 19H11z" ' + SOFT + '/><path d="M9 14h22l-2 19H11z" ' + STROKE + '/><path d="M14 14v-2a6 6 0 0 1 12 0v2" ' + STROKE + '/><path d="M15 23c1.5 2.5 3 3.5 5 3.5s3.5-1 5-3.5" ' + STROKE + '/>',
  CAR: '<path d="M5 26l3-9c.5-1.5 1.5-2 3-2h18c1.5 0 2.5.5 3 2l3 9v6H5z" ' + SOFT + '/><path d="M5 26l3-9c.5-1.5 1.5-2 3-2h18c1.5 0 2.5.5 3 2l3 9v6H5z" ' + STROKE + '/><path d="M5 26h30M12 19h16" ' + STROKE + '/><circle cx="12" cy="31" r="3" ' + SOLID + '/><circle cx="28" cy="31" r="3" ' + SOLID + '/>',
};

export function serviceArt(code: string, size = 34): SVGElement {
  return svg(SERVICE_SHAPES[code] ?? SERVICE_SHAPES.FOOD!, size);
}

const CATEGORY_SHAPES: Array<{ keywords: string[]; shape: string }> = [
  { keywords: ['ayam', 'bebek', 'geprek', 'goreng'], shape: '<path d="M26 8c5 0 8 4 7 9-1 4-5 6-9 6l-9 9a4 4 0 1 1-5-5l9-9c0-5 2-10 7-10z" ' + SOFT + '/><path d="M26 8c5 0 8 4 7 9-1 4-5 6-9 6l-9 9a4 4 0 1 1-5-5l9-9c0-5 2-10 7-10z" ' + STROKE + '/><circle cx="12" cy="31" r="1.8" ' + SOLID + '/>' },
  { keywords: ['bakso', 'mie', 'mi ', 'soto', 'sup', 'ramen'], shape: '<path d="M6 20h28a14 14 0 0 1-28 0z" ' + SOFT + '/><path d="M6 20h28a14 14 0 0 1-28 0z" ' + STROKE + '/><circle cx="15" cy="16" r="3.5" ' + SOLID + '/><circle cx="23" cy="15" r="3.5" ' + SOLID + '/><path d="M10 14c3-2 5 2 8 0s5 2 8 0 4 1 5 0" ' + STROKE + ' stroke-opacity=".6"/><path d="M28 6l-6 10" ' + STROKE + '/>' },
  { keywords: ['seafood', 'ikan', 'udang', 'laut'], shape: '<path d="M5 20c5-8 14-10 21-4l9-5v18l-9-5c-7 6-16 4-21-4z" ' + SOFT + '/><path d="M5 20c5-8 14-10 21-4l9-5v18l-9-5c-7 6-16 4-21-4z" ' + STROKE + '/><circle cx="13" cy="18" r="1.8" ' + SOLID + '/>' },
  { keywords: ['snack', 'camilan', 'gorengan', 'keripik', 'cemilan'], shape: '<path d="M11 18h18l-2 16H13z" ' + SOFT + '/><path d="M11 18h18l-2 16H13z" ' + STROKE + '/><path d="M13 18l-2-9M18 18l-1-11M23 18l1-10M28 18l2-8" ' + STROKE + '/><path d="M12 26h16" ' + STROKE + ' stroke-opacity=".55"/>' },
  { keywords: ['kopi', 'teh', 'coffee', 'tea'], shape: '<path d="M8 17h20v8a8 8 0 0 1-8 8h-4a8 8 0 0 1-8-8z" ' + SOFT + '/><path d="M8 17h20v8a8 8 0 0 1-8 8h-4a8 8 0 0 1-8-8zM28 20h2.5a3.5 3.5 0 0 1 0 7H27" ' + STROKE + '/><path d="M14 13c-2-2 2-3 0-6M20 13c-2-2 2-3 0-6" ' + STROKE + ' stroke-opacity=".55"/>' },
  { keywords: ['minum', 'jus', 'es ', 'drink', 'boba'], shape: '<path d="M11 14h18l-2.5 20h-13z" ' + SOFT + '/><path d="M11 14h18l-2.5 20h-13zM9 14h22M22 14l4-9" ' + STROKE + '/><path d="M13.5 24h13" ' + STROKE + ' stroke-opacity=".55"/><circle cx="18" cy="29" r="1.5" ' + SOLID + '/><circle cx="23" cy="28" r="1.5" ' + SOLID + '/>' },
  { keywords: ['dessert', 'kue', 'roti', 'cake', 'manis', 'bakery'], shape: '<path d="M8 22h24v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2z" ' + SOFT + '/><path d="M8 22h24v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2zM10 22c0-4 4-6 10-6s10 2 10 6M20 16v-4" ' + STROKE + '/><circle cx="20" cy="9.5" r="2.2" ' + SOLID + '/><path d="M8 28h24" ' + STROKE + ' stroke-opacity=".55"/>' },
  { keywords: ['makanan', 'nasi', 'berat', 'rice', 'lauk'], shape: '<circle cx="20" cy="23" r="13" ' + SOFT + '/><circle cx="20" cy="23" r="13" ' + STROKE + '/><path d="M12 24c0-5 3.5-8 8-8s8 3 8 8z" ' + SOLID + ' fill-opacity=".85"/><circle cx="26" cy="27" r="2.5" ' + SOLID + '/><path d="M8 7v9M5.5 7v5a2.5 2.5 0 0 0 5 0V7M34 7c-2 2-3 5-3 9h3z" ' + STROKE + '/>' },
];

const ALL_SHAPE = '<rect x="7" y="7" width="11" height="11" rx="3" ' + SOFT + '/><rect x="22" y="7" width="11" height="11" rx="3" ' + SOLID + ' fill-opacity=".85"/><rect x="7" y="22" width="11" height="11" rx="3" ' + SOLID + ' fill-opacity=".85"/><rect x="22" y="22" width="11" height="11" rx="3" ' + SOFT + '/>';

/** The picture for a Food category, matched on keywords in its Admin-given name; null when nothing fits so the
 * caller can fall back to the plain initial. `null` name means the "Semua" tile. */
export function categoryArt(name: string | null, size = 48): SVGElement | null {
  if (name === null) return svg(ALL_SHAPE, size);
  const lower = name.toLowerCase() + ' ';
  const hit = CATEGORY_SHAPES.find((entry) => entry.keywords.some((keyword) => lower.includes(keyword)));
  return hit ? svg(hit.shape, size) : null;
}

/** Picture for a merchant card when it has no photo yet (Admin and Merchant replace it with a real photo later):
 * a Food category picture matched on the outlet name, otherwise the plain Ed Food / Ed Shop service picture. */
export function merchantArt(name: string, type: 'FOOD' | 'SHOP', size = 56): SVGElement {
  return (type === 'FOOD' ? categoryArt(name, size) : null) ?? serviceArt(type, size);
}
