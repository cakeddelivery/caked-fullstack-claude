/**
 * Catalog page geometry. The page is always ONE A4 sheet (Owner, 30 Nov 2026): the more products, the more columns and
 * the smaller the cards; when even the densest layout does not fit, the last products are left out and the caller says so.
 * All sizes are in "sheet units": the sheet is 1000 units wide and 1414 units tall (A4).
 */
export const SHEET = { width: 1000, height: 1414 } as const;
export const HEADER_HEIGHT = 190;
export const FOOTER_HEIGHT = 84;
export const BODY_TOP = 30;
export const SIDE = 50;
export const GAP = 16;
export const CATEGORY_HEIGHT = 34;
export const CATEGORY_GAP = 14;
export const SECTION_GAP = 22;

export type Tier = { cols: number; scale: number };
/** One fixed card size for every store: five columns, same photo and text blocks, whatever the number of products. */
export const TIERS: readonly Tier[] = [{ cols: 5, scale: 1 }];

export type CatalogItem = { name: string; category: string };
export type CatalogPlan<T extends CatalogItem> = { tier: Tier; groups: { category: string; items: T[] }[]; shown: number; cut: number };

export const itemWidth = (tier: Tier): number => (SHEET.width - SIDE * 2 - GAP * (tier.cols - 1)) / tier.cols;
export const photoHeight = (tier: Tier): number => itemWidth(tier) * 0.6;
export const nameFont = (tier: Tier): number => 16 * tier.scale;
export const nameBlockHeight = (tier: Tier): number => 84 * tier.scale;
export const rowHeight = (tier: Tier): number => photoHeight(tier) + nameBlockHeight(tier);

const AVAILABLE = SHEET.height - HEADER_HEIGHT - FOOTER_HEIGHT - BODY_TOP - 16;

function group<T extends CatalogItem>(items: T[]): { category: string; items: T[] }[] {
  const groups: { category: string; items: T[] }[] = [];
  for (const item of items) {
    const found = groups.find((entry) => entry.category === item.category);
    if (found) found.items.push(item); else groups.push({ category: item.category, items: [item] });
  }
  return groups;
}

/** Height the grouped items need at a tier: a heading per category and as many rows as the columns require. */
export function contentHeight(groups: { items: unknown[] }[], tier: Tier): number {
  const rows = groups.reduce((total, entry) => total + CATEGORY_HEIGHT + CATEGORY_GAP + Math.ceil(entry.items.length / tier.cols) * rowHeight(tier) + (Math.ceil(entry.items.length / tier.cols) - 1) * GAP, 0);
  return rows + Math.max(0, groups.length - 1) * SECTION_GAP;
}

export function planCatalog<T extends CatalogItem>(items: T[]): CatalogPlan<T> {
  const groups = group(items);
  for (const tier of TIERS) if (contentHeight(groups, tier) <= AVAILABLE) return { tier, groups, shown: items.length, cut: 0 };
  const densest = TIERS[TIERS.length - 1]!;
  // Cut from the end of the grouped order (what the page shows), so a late product of an early category is never the one dropped while its category is on the page.
  const keep = groups.flatMap((entry) => entry.items);
  while (keep.length > 0 && contentHeight(group(keep), densest) > AVAILABLE) keep.pop();
  return { tier: densest, groups: group(keep), shown: keep.length, cut: items.length - keep.length };
}

export type CatalogTheme = 'putih' | 'abu' | 'lavender' | 'titik' | 'blok' | 'klasik' | 'ungu' | 'gelombang' | 'gelombang-ungu' | 'pita' | 'mitra';
/** The style every catalog uses unless another one is asked for. */
export const DEFAULT_THEME: CatalogTheme = 'mitra';
const LIGHT_FOOTER: readonly CatalogTheme[] = ['putih', 'abu', 'lavender', 'titik', 'klasik'];
export const LOGO_WHITE_URL = '/brand/logo-cak-ed-putih.png';
export const LOGO_PURPLE_URL = '/brand/logo-cak-ed-ungu.png';
/** White lettering on a dark footer, purple lettering on a light one (Cak Ed, 22 Des 2026). */
export const catalogLogo = (theme: CatalogTheme = DEFAULT_THEME): string => (LIGHT_FOOTER.includes(theme) ? LOGO_PURPLE_URL : LOGO_WHITE_URL);
