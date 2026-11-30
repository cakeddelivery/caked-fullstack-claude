/** Pure rules for the Marketplace product sheet and store page: which variant options can be picked, what each one costs,
 * what a line costs with add-ons, and how a store's products are searched and grouped. No DOM, so it is unit-tested. */

export type VariantSku = { key: string; label: string; price: number; status: 'ACTIVE' | 'INACTIVE' };
export type Variants = { groups: { name: string; options: string[] }[]; skus: VariantSku[] };

/** The sku key for a full set of picks (one option per group, in group order), or null while a group is still undecided. */
export function comboKey(variants: Variants, picks: readonly (string | undefined)[]): string | null {
  if (variants.groups.length === 0 || variants.groups.some((_group, index) => picks[index] === undefined)) return null;
  return variants.groups.map((_group, index) => picks[index]!).join('|');
}

/** Active combinations that contain `option` in group `groupIndex` and agree with every other group that is already picked. */
function matching(variants: Variants, picks: readonly (string | undefined)[], groupIndex: number, option: string): VariantSku[] {
  return variants.skus.filter((sku) => {
    const parts = sku.key.split('|');
    if (parts[groupIndex] !== option) return false;
    return parts.every((part, index) => index === groupIndex || picks[index] === undefined || picks[index] === part);
  });
}

/** State of one option button: sold out when no active combination is left with it, otherwise the lowest price among the
 * combinations still possible (the exact price once every other group is picked). */
export function optionState(variants: Variants, picks: readonly (string | undefined)[], groupIndex: number, option: string): { soldOut: boolean; price: number | null } {
  const active = matching(variants, picks, groupIndex, option).filter((sku) => sku.status === 'ACTIVE');
  if (!active.length) return { soldOut: true, price: null };
  return { soldOut: false, price: Math.min(...active.map((sku) => sku.price)) };
}

/** A price is worth printing on the option buttons of a group only when picking a different option changes it. */
export function optionsDifferInPrice(variants: Variants, picks: readonly (string | undefined)[], groupIndex: number): boolean {
  const prices = new Set<number>();
  for (const option of variants.groups[groupIndex]?.options ?? []) {
    const state = optionState(variants, picks, groupIndex, option);
    if (state.price !== null) prices.add(state.price);
  }
  return prices.size > 1;
}

/** Price range of a product for the store card: [lowest, highest] over the active combinations, or null when all are sold out. */
export function activePriceRange(variants: Variants): [number, number] | null {
  const prices = variants.skus.filter((sku) => sku.status === 'ACTIVE').map((sku) => sku.price);
  return prices.length ? [Math.min(...prices), Math.max(...prices)] : null;
}

/** One cart line: (variant price or product price + add-on prices) x quantity. */
export function linePrice(basePrice: number, addOnDeltas: readonly number[], quantity: number): { unit: number; total: number } {
  const unit = basePrice + addOnDeltas.reduce((sum, delta) => sum + delta, 0);
  return { unit, total: unit * quantity };
}

/** Quantity of one product across all of its cart lines (every variant and add-on combination counts). */
export function productQuantity(lines: Iterable<{ product: { id: string }; quantity: number }>, productId: string): number {
  let total = 0;
  for (const line of lines) if (line.product.id === productId) total += line.quantity;
  return total;
}

export type Searchable = { name: string; category: string | null; description: string | null };
const NO_CATEGORY = 'Lainnya';

/** Products matching the search term (name, description, or category, case-insensitive), grouped by category in the order
 * the categories first appear; products without a category go last under "Lainnya". */
export function groupProducts<T extends Searchable>(products: readonly T[], term: string): { category: string; items: T[] }[] {
  const needle = term.trim().toLowerCase();
  const found = needle ? products.filter((product) => [product.name, product.description ?? '', product.category ?? ''].some((text) => text.toLowerCase().includes(needle))) : [...products];
  const order: string[] = [];
  const groups = new Map<string, T[]>();
  for (const product of found) {
    const key = product.category?.trim() || NO_CATEGORY;
    if (!groups.has(key)) { groups.set(key, []); order.push(key); }
    groups.get(key)!.push(product);
  }
  const sorted = [...order.filter((key) => key !== NO_CATEGORY), ...order.filter((key) => key === NO_CATEGORY)];
  return sorted.map((category) => ({ category, items: groups.get(category)! }));
}

/** Short Rupiah for a button label, e.g. 129000 -> "Rp129.000". */
export function rupiahShort(value: number): string { return 'Rp' + Math.round(value).toLocaleString('id-ID'); }
