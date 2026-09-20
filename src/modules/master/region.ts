/**
 * Region names are compared by a normalised key (case, accents and punctuation ignored, trailing
 * "- Lamkot" / "(No Lamkot)" labels removed), mirroring how the legacy tariff lookup matched names.
 */
export function regionKey(value: string): string {
  const withoutLabel = value.trim().replace(/\s*-\s*(?:no\s+)?lamkot\s*$/i, '').replace(/\s*\((?:no\s+)?lamkot\)\s*$/i, '');
  return withoutLabel.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}
