/**
 * How alike two names are, 0 to 1 (Cak Ed, 22 Nov 2026, poin 24): 1 minus the edit distance over the longer name, after case, spaces and
 * punctuation are set aside. "Geprek Sai" and "Geprek Say" are 0,9 alike; 0,8 or more asks the driver whether it is the same outlet.
 */
export const SIMILAR_NAME_RATIO = 0.8;

const plain = (value: string): string => value.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export function nameSimilarity(left: string, right: string): number {
  const a = plain(left);
  const b = plain(right);
  if (!a.length || !b.length) return 0;
  if (a === b) return 1;
  let previous = Array.from({ length: b.length + 1 }, (_value, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = current;
  }
  return 1 - previous[b.length]! / Math.max(a.length, b.length);
}
