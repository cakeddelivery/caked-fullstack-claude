export type RegionSuggestion = {
  status: 'match' | 'suggestion' | 'no-match' | 'error';
  value?: string;
  candidates: string[];
};

const WORD_CHAR = /[\p{L}\p{N}]/u;
// Lower-cased master names, kept between keystrokes: this runs on every letter typed in an address (Owner, 2 Nov 2026: typing lag).
const lowered = new Map<string, string>();
const lower = (value: string): string => {
  let cached = lowered.get(value);
  if (cached === undefined) {
    cached = value.trim().toLocaleLowerCase('id-ID');
    if (lowered.size > 5000) lowered.clear();
    lowered.set(value, cached);
  }
  return cached;
};

/** True when `name` appears in `text` as whole words (not inside a longer word). */
function containsWhole(text: string, name: string): boolean {
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    const before = at === 0 ? '' : text[at - 1]!;
    const after = text[at + name.length] ?? '';
    if ((!before || !WORD_CHAR.test(before)) && (!after || !WORD_CHAR.test(after))) return true;
  }
  return false;
}

/** Whole master names only. Even a unique match needs the driver's explicit choice. */
export function matchRegionSuggestion(address: string, masterRegions: readonly string[] | null): RegionSuggestion {
  if (!Array.isArray(masterRegions) || masterRegions.length === 0) return { status: 'error', candidates: [] };
  const input = address.trim().toLocaleLowerCase('id-ID');
  if (!input) return { status: 'no-match', candidates: [] };
  const unique = [...new Set(masterRegions)];
  const exact = unique.find((region) => lower(region) === input);
  if (exact) return { status: 'match', value: exact, candidates: [exact] };
  const candidates = unique.filter((region) => {
    const name = lower(region);
    return Boolean(name) && containsWhole(input, name);
  });
  return { status: candidates.length ? 'suggestion' : 'no-match', candidates };
}
