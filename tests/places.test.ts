import { describe, expect, it } from 'vitest';
import { createPlacesService, INDONESIA_BBOX, placeLabel } from '../src/modules/places/service.js';

const photonBody = {
  features: [
    { geometry: { coordinates: [112.4226948, -7.1148719] }, properties: { name: 'Lamongan Plaza', street: 'Jalan Basuki Rahmat', housenumber: '12', district: 'Lamongan', city: 'Lamongan', state: 'Jawa Timur', postcode: '62211' } },
    { geometry: { coordinates: [112.1, -7.2] }, properties: {} },
  ],
};

describe('Address suggestions (Photon proxy)', () => {
  it('builds one readable line per place and skips empty parts', () => {
    expect(placeLabel({ name: 'Lamongan Plaza', street: 'Jalan Basuki Rahmat', housenumber: '12', district: 'Lamongan', city: 'Lamongan', state: 'Jawa Timur', postcode: '62211' }))
      .toBe('Lamongan Plaza, Jalan Basuki Rahmat 12, Lamongan, Lamongan, Jawa Timur, 62211');
    expect(placeLabel({ street: 'Jalan Raya', city: undefined, locality: 'Desa Contoh' })).toBe('Jalan Raya, Desa Contoh');
    expect(placeLabel({})).toBe('');
  });

  it('asks Photon for Indonesia only, with the location bias when given, and returns lat/lon in order', async () => {
    const seen: URL[] = [];
    const fetcher = (async (input: URL | RequestInfo) => { seen.push(new URL(String(input))); return new Response(JSON.stringify(photonBody), { status: 200 }); }) as typeof fetch;
    const places = await createPlacesService('http://photon:2322', fetcher).search('Lamongan', -7.1, 112.4, 6);
    expect(seen[0]!.pathname).toBe('/api');
    expect(seen[0]!.searchParams.get('bbox')).toBe(INDONESIA_BBOX);
    expect(seen[0]!.searchParams.get('lat')).toBe('-7.1');
    expect(seen[0]!.searchParams.get('lon')).toBe('112.4');
    expect(places[0]).toEqual({ label: 'Lamongan Plaza, Jalan Basuki Rahmat 12, Lamongan, Lamongan, Jawa Timur, 62211', latitude: -7.1148719, longitude: 112.4226948 });
    expect(places).toHaveLength(1);
  });

  it('is unavailable when Photon is not configured, and when it fails or times out', async () => {
    await expect(createPlacesService(undefined).search('Lamongan', undefined, undefined, 6)).rejects.toMatchObject({ statusCode: 503, code: 'PLACES_UNAVAILABLE' });
    const failing = (async () => new Response('down', { status: 500 })) as typeof fetch;
    await expect(createPlacesService('http://photon:2322', failing).search('Lamongan', undefined, undefined, 6)).rejects.toMatchObject({ statusCode: 503 });
    const broken = (async () => { throw new Error('connection refused'); }) as typeof fetch;
    await expect(createPlacesService('http://photon:2322', broken).search('Lamongan', undefined, undefined, 6)).rejects.toMatchObject({ statusCode: 503 });
  });
});
