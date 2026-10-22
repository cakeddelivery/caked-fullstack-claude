import { AppError } from '../../shared/errors.js';

/**
 * Address suggestions through a self-hosted Photon (OpenStreetMap based, free). The browser never talks to Photon
 * directly: this proxy keeps the Photon address private, limits results to Kabupaten Lamongan (Kecamatan Lamongan first), and does not log the query text
 * (customer addresses are personal data, AGENTS.md §8.4).
 */

/** Bounding box of Kabupaten Lamongan (minLon, minLat, maxLon, maxLat); Cak Ed Delivery only serves this area. */
export const LAMONGAN_BBOX = '112.0,-7.4,112.6,-6.8';
/** Centre of Kecamatan Lamongan: results are biased towards it when the caller sends no position. */
const KECAMATAN_LAMONGAN = { lat: -7.1167, lon: 112.4167 };
const TIMEOUT_MS = 4000;
const UNAVAILABLE = 'Saran alamat sedang tidak tersedia. Ketik alamat secara manual.';

export type PhotonProperties = Record<string, string | undefined>;
export type Place = { label: string; latitude: number; longitude: number };

/** One readable line per place: name, street, district, city, province, postcode — empty parts are skipped. */
export function placeLabel(properties: PhotonProperties): string {
  const street = [properties.street, properties.housenumber].filter(Boolean).join(' ');
  const parts = [
    properties.name && properties.name !== street ? properties.name : null,
    street || null,
    properties.district ?? properties.locality ?? null,
    properties.city ?? properties.county ?? null,
    properties.state ?? null,
    properties.postcode ?? null,
  ];
  return parts.filter((part): part is string => Boolean(part)).join(', ');
}

export function createPlacesService(photonUrl: string | undefined, fetcher: typeof fetch = fetch) {
  return {
    async search(q: string, lat: number | undefined, lon: number | undefined, limit: number): Promise<Place[]> {
      if (!photonUrl) throw new AppError(503, 'PLACES_UNAVAILABLE', UNAVAILABLE);
      const url = new URL('/api', photonUrl);
      url.search = new URLSearchParams({
        q, limit: String(limit), lang: 'default', bbox: LAMONGAN_BBOX,
        lat: String(lat ?? KECAMATAN_LAMONGAN.lat), lon: String(lon ?? KECAMATAN_LAMONGAN.lon),
      }).toString();
      let response: Response;
      try {
        response = await fetcher(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      } catch {
        throw new AppError(503, 'PLACES_UNAVAILABLE', UNAVAILABLE);
      }
      if (!response.ok) throw new AppError(503, 'PLACES_UNAVAILABLE', UNAVAILABLE);
      const body = (await response.json()) as { features?: { geometry: { coordinates: [number, number] }; properties: PhotonProperties }[] };
      // Photon's bbox is a rectangle that also catches Gresik/Bojonegoro/Tuban edges: keep Lamongan only, Kecamatan Lamongan first.
      const inLamongan = (properties: PhotonProperties) => [properties.county, properties.city].some((area) => area && /lamongan/i.test(area));
      const features = (body.features ?? []).filter((feature) => inLamongan(feature.properties) || (!feature.properties.county && !feature.properties.city));
      const rank = (properties: PhotonProperties) => (/^lamongan$/i.test(properties.district ?? '') ? 0 : 1);
      return features
        .map((feature, index) => ({ feature, index }))
        .sort((a, b) => rank(a.feature.properties) - rank(b.feature.properties) || a.index - b.index)
        .map(({ feature }) => ({ label: placeLabel(feature.properties), latitude: feature.geometry.coordinates[1], longitude: feature.geometry.coordinates[0] }))
        .filter((place) => place.label.length > 0);
    },
  };
}
