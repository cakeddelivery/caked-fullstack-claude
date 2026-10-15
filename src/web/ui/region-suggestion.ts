export type RegionSuggestion = {
  status: 'match' | 'suggestion' | 'no-match' | 'error';
  value?: string;
  candidates: string[];
};

/** Whole master names only. Even a unique match needs the driver's explicit choice. */
export function matchRegionSuggestion(address: string, masterRegions: string[] | null): RegionSuggestion {
  if (!Array.isArray(masterRegions) || masterRegions.length === 0) return { status: 'error', candidates: [] };
  const input = address.trim().toLocaleLowerCase('id-ID');
  if (!input) return { status: 'no-match', candidates: [] };
  const unique = [...new Set(masterRegions)];
  const exact = unique.find((region) => region.trim().toLocaleLowerCase('id-ID') === input);
  if (exact) return { status: 'match', value: exact, candidates: [exact] };
  const candidates = unique.filter((region) => {
    const name = region.trim().toLocaleLowerCase('id-ID');
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return name && new RegExp('(?:^|[^\\p{L}\\p{N}])' + escaped + '(?=$|[^\\p{L}\\p{N}])', 'u').test(input);
  });
  return { status: candidates.length ? 'suggestion' : 'no-match', candidates };
}
