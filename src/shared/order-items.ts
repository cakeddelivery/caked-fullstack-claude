/** What a customer ordered from a store, read per product: one product can come with several requests (Cak Ed, 22 Des 2026), and the
 * Merchant has to see how many portions of which request to make. */
export type OrderItemRow = { name: string; product_name?: string | undefined; requests?: string[] | undefined; note?: string | null | undefined; quantity: number; unit_price: number; subtotal: number };
export type OrderItemGroup = { name: string; quantity: number; subtotal: number; rows: { quantity: number; request: string; note: string; unit_price: number; subtotal: number }[] };

/** Products in the order they were bought; the requests of one product stay together under it. */
export function groupOrderItems(items: OrderItemRow[]): OrderItemGroup[] {
  const groups = new Map<string, OrderItemGroup>();
  for (const item of items) {
    const name = item.product_name ?? item.name;
    const group = groups.get(name) ?? { name, quantity: 0, subtotal: 0, rows: [] };
    group.quantity += item.quantity;
    group.subtotal += item.subtotal;
    group.rows.push({ quantity: item.quantity, request: (item.requests ?? []).join(' + '), note: item.note ?? '', unit_price: item.unit_price, subtotal: item.subtotal });
    groups.set(name, group);
  }
  return [...groups.values()];
}

/** What was asked for, with the portions of each when there is more than one: "1 Tanpa Mie · 2 Kuah Nyemek". Empty without any request. */
export function requestLine(group: OrderItemGroup): string {
  const wishes = group.rows.map((row) => ({ quantity: row.quantity, text: [row.request, row.note].filter(Boolean).join(', ') }));
  if (wishes.length === 1) return wishes[0]!.text;
  return wishes.map((wish) => wish.quantity + ' ' + (wish.text || 'Tanpa Request')).join(' · ');
}
