/**
 * Outlet yang ditulis pelanggan dicocokkan dengan Daftar Outlet (Cak Ed, 1 Jan 2027). Hanya kecocokan yang jelas yang mengisi alamat dan region sendiri:
 * region menentukan ongkir, jadi nama yang mirip, punya beberapa cabang, atau jalannya berbeda harus dipilih orangnya.
 */
export type OutletCandidate = { id: string; name: string; address: string; region_name: string | null };
export type OutletMatch<T> = { kind: 'found'; outlet: T } | { kind: 'choose'; options: T[] } | { kind: 'new' };

const words = (value: string): string[] => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const STREET = new Set(['jl', 'jln', 'jalan', 'no', 'gang', 'gg', 'rt', 'rw']);

export function matchOutlet<T extends OutletCandidate>(name: string, address: string, rows: readonly T[]): OutletMatch<T> {
  const typed = words(name).join(' ');
  if (!typed) return { kind: 'new' };
  // "Alfamart" juga mengenai "Alfamart Made" (cabang), dan sebaliknya; per kata utuh supaya "Joy" tidak mengenai "Joya".
  const near = rows.filter((row) => { const other = ' ' + words(row.name).join(' ') + ' '; return other.includes(' ' + typed + ' ') || (' ' + typed + ' ').includes(other); });
  const [only] = near;
  if (!only) return { kind: 'new' };
  const street = words(address).filter((word) => !STREET.has(word));
  const here = new Set(words(only.address));
  const clear = near.length === 1 && words(only.name).join(' ') === typed && (!street.length || street.every((word) => here.has(word)));
  return clear ? { kind: 'found', outlet: only } : { kind: 'choose', options: near.slice(0, 6) };
}
