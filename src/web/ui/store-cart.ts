/** The rules of one store's cart. One product may be in it several times, once per request (Cak Ed, 22 Des 2026):
 * "Seblak tanpa mie" 1x and "Seblak kuah nyemek" 2x are two lines, each with its own quantity. */
type Line = { product: { id: string }; quantity: number };
export const MAX_QUANTITY = 99;

const tidy = (note: string): string => note.trim().replace(/\s+/g, ' ').toLowerCase();

/** Product + variant + the sorted choices + the note: the same request always lands on the same line. */
export const cartKey = (productId: string, choiceIds: string[], skuKey = '', note = ''): string =>
  productId + '|' + skuKey + '|' + [...choiceIds].sort().join(',') + '|' + tidy(note);

export const linesOfProduct = <T extends Line>(cart: Map<string, T>, productId: string): [string, T][] =>
  [...cart.entries()].filter(([, line]) => line.product.id === productId);

/** Zero or less takes the line out of the cart. */
export function setLineQuantity<T extends Line>(cart: Map<string, T>, key: string, next: number): void {
  const line = cart.get(key);
  if (!line) return;
  if (next <= 0) cart.delete(key);
  else line.quantity = Math.min(MAX_QUANTITY, next);
}
