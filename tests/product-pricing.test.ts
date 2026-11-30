import { describe, expect, it } from 'vitest';
import { activePriceRange, comboKey, groupProducts, linePrice, optionState, optionsDifferInPrice, productQuantity, type Variants } from '../src/web/ui/product-pricing.js';

const variants: Variants = {
  groups: [{ name: 'Warna', options: ['Navy', 'Maroon'] }, { name: 'Ukuran', options: ['S', 'M', 'XL'] }],
  skus: [
    { key: 'Navy|S', label: 'Navy / S', price: 129000, status: 'ACTIVE' }, { key: 'Navy|M', label: 'Navy / M', price: 129000, status: 'ACTIVE' }, { key: 'Navy|XL', label: 'Navy / XL', price: 149000, status: 'INACTIVE' },
    { key: 'Maroon|S', label: 'Maroon / S', price: 135000, status: 'ACTIVE' }, { key: 'Maroon|M', label: 'Maroon / M', price: 135000, status: 'ACTIVE' }, { key: 'Maroon|XL', label: 'Maroon / XL', price: 155000, status: 'ACTIVE' },
  ],
};

describe('variant picking', () => {
  it('builds the sku key only when every group is picked', () => {
    expect(comboKey(variants, ['Navy', undefined])).toBeNull();
    expect(comboKey(variants, ['Navy', 'M'])).toBe('Navy|M');
    expect(comboKey({ groups: [], skus: [] }, [])).toBeNull();
  });
  it('shows the price of the exact combination once the other group is picked', () => {
    expect(optionState(variants, ['Maroon', undefined], 1, 'XL')).toEqual({ soldOut: false, price: 155000 });
    expect(optionState(variants, ['Navy', undefined], 1, 'XL')).toEqual({ soldOut: true, price: null });
  });
  it('uses the lowest possible price while the other group is undecided', () => {
    expect(optionState(variants, [undefined, undefined], 0, 'Maroon')).toEqual({ soldOut: false, price: 135000 });
    expect(optionState(variants, [undefined, undefined], 1, 'XL')).toEqual({ soldOut: false, price: 155000 });
  });
  it('prints option prices only when they differ', () => {
    expect(optionsDifferInPrice(variants, [undefined, undefined], 1)).toBe(true);
    expect(optionsDifferInPrice(variants, ['Navy', undefined], 1)).toBe(false);
    const same: Variants = { groups: [{ name: 'Warna', options: ['A', 'B'] }], skus: [{ key: 'A', label: 'A', price: 5000, status: 'ACTIVE' }, { key: 'B', label: 'B', price: 5000, status: 'ACTIVE' }] };
    expect(optionsDifferInPrice(same, [undefined], 0)).toBe(false);
  });
  it('gives the active price range and null when everything is sold out', () => {
    expect(activePriceRange(variants)).toEqual([129000, 155000]);
    expect(activePriceRange({ groups: variants.groups, skus: variants.skus.map((sku) => ({ ...sku, status: 'INACTIVE' as const })) })).toBeNull();
  });
});

describe('line price and cart quantity', () => {
  it('adds add-ons to the variant price before multiplying by quantity', () => {
    expect(linePrice(22000, [4000, 3000], 2)).toEqual({ unit: 29000, total: 58000 });
    expect(linePrice(17000, [], 1)).toEqual({ unit: 17000, total: 17000 });
  });
  it('sums every cart line of one product', () => {
    const lines = [{ product: { id: 'a' }, quantity: 2 }, { product: { id: 'b' }, quantity: 1 }, { product: { id: 'a' }, quantity: 3 }];
    expect(productQuantity(lines, 'a')).toBe(5);
    expect(productQuantity(lines, 'zzz')).toBe(0);
  });
});

describe('store product search and grouping', () => {
  const products = [
    { name: 'Es Teh Manis', category: 'Minuman', description: null }, { name: 'Ayam Geprek', category: 'Paket Hemat', description: 'Sambal level 1 sampai 5' },
    { name: 'Nasi Putih', category: null, description: null }, { name: 'Es Jeruk', category: 'Minuman', description: 'Segar' }, { name: 'Paket Komplit', category: 'Paket Hemat', description: null },
  ];
  it('groups by category in first-seen order with uncategorised products last', () => {
    expect(groupProducts(products, '').map((group) => group.category)).toEqual(['Minuman', 'Paket Hemat', 'Lainnya']);
    expect(groupProducts(products, '')[0]!.items.map((item) => item.name)).toEqual(['Es Teh Manis', 'Es Jeruk']);
  });
  it('searches name, description, and category without case', () => {
    expect(groupProducts(products, 'ES ').flatMap((group) => group.items.map((item) => item.name))).toEqual(['Es Teh Manis', 'Es Jeruk']);
    expect(groupProducts(products, 'sambal').flatMap((group) => group.items.map((item) => item.name))).toEqual(['Ayam Geprek']);
    expect(groupProducts(products, 'paket').flatMap((group) => group.items.length)).toEqual([2]);
    expect(groupProducts(products, 'tidak ada')).toEqual([]);
  });
});
