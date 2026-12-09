/**
 * Photo for a merchant card that has no uploaded product photo yet: a realistic stock picture (Unsplash licence, free to use)
 * chosen from the merchant's name and category, so a new store never shows an empty grey box. Replaced automatically as soon
 * as the merchant uploads a product photo.
 */
const RULES: [RegExp, string][] = [
  [/pizza|italia|pasta|spageti|spaghetti/i, 'pizza'],
  [/burger|western|steak|fried|kfc|hot ?dog/i, 'burger'],
  [/ayam|geprek|bebek|sate|bakar|penyet|grill|bbq|daging/i, 'bakar'],
  [/mie|bakso|soto|sup|kuah|ramen|rawon|seafood|ikan|laut/i, 'mie'],
  [/kopi|coffee|teh|minum|jus|es\b|boba|cafe|kafe|susu/i, 'kopi'],
  [/kue|dessert|manis|donat|roti|bakery|cake|brownies/i, 'kue'],
  [/sehat|salad|sayur|vegan|buah|healthy/i, 'sehat'],
  [/sarapan|bubur|pancake|waffle|breakfast/i, 'sarapan'],
  [/sembako|grosir|kelontong|mart|minimarket|sayur mayur|kebutuhan/i, 'sembako'],
  [/fashion|pakaian|baju|butik|gamis|hijab|kemeja|celana|sepatu|sandal/i, 'fashion'],
  [/kaos|distro|konveksi|tekstil/i, 'kaos'],
  [/elektronik|gadget|hp\b|ponsel|komputer|laptop|aksesori/i, 'elektronik'],
  [/rumah|dekor|perabot|furnitur|mebel/i, 'rumah'],
];

export function genericPhoto(name: string, category: string | null | undefined, type: 'FOOD' | 'SHOP'): string {
  const haystack = name + ' ' + (category ?? '');
  const hit = RULES.find(([pattern]) => pattern.test(haystack));
  return '/brand/generik/' + (hit ? hit[1] : type === 'FOOD' ? 'makanan' : 'toko') + '.jpg';
}
