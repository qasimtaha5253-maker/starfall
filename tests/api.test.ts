import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifyPlace,
  handlePlaces,
  normalisePlace,
  normaliseSuggestions,
  rateLimited,
} from '../api/places';
import { friendlyNames, handleSbdb, normaliseSbdb } from '../api/sbdb';

afterEach(() => vi.unstubAllGlobals());

describe('/api/places', () => {
  it('classifies Google place types', () => {
    expect(classifyPlace(['country', 'political'])).toBe('country');
    expect(classifyPlace(['locality', 'political'])).toBe('city');
    expect(classifyPlace(['neighborhood', 'political'])).toBe('neighbourhood');
    expect(classifyPlace(['route'])).toBe('street');
    expect(classifyPlace(['street_address'])).toBe('address');
    expect(classifyPlace(['premise', 'street_address'])).toBe('address');
    expect(classifyPlace(['tourist_attraction', 'point_of_interest', 'establishment'])).toBe('landmark');
    expect(classifyPlace(['restaurant', 'food', 'establishment'])).toBe('business');
    expect(classifyPlace(['natural_feature'])).toBe('natural');
  });

  it('normalises details and suggestions', () => {
    const p = normalisePlace({
      id: 'abc',
      displayName: { text: 'CN Tower' },
      formattedAddress: '290 Bremner Blvd, Toronto',
      location: { latitude: 43.6426, longitude: -79.3871 },
      viewport: {
        low: { latitude: 43.641, longitude: -79.389 },
        high: { latitude: 43.644, longitude: -79.385 },
      },
      types: ['tourist_attraction', 'establishment'],
    })!;
    expect(p).toMatchObject({ name: 'CN Tower', kind: 'landmark', typeLabel: 'Landmark', lat: 43.6426 });
    expect(p.viewport).toEqual({ south: 43.641, west: -79.389, north: 43.644, east: -79.385 });
    expect(normalisePlace({ id: 'x' })).toBeNull();
    const s = normaliseSuggestions({
      suggestions: [
        {
          placePrediction: {
            placeId: 'p1',
            text: { text: 'Milton, ON, Canada' },
            structuredFormat: { mainText: { text: 'Milton' }, secondaryText: { text: 'ON, Canada' } },
            types: ['locality', 'political'],
          },
        },
        {},
      ],
    });
    expect(s).toEqual([
      { placeId: 'p1', main: 'Milton', secondary: 'ON, Canada', kind: 'city', typeLabel: 'City' },
    ]);
  });

  it('answers 501 without a key and proxies autocomplete with the key in a header', async () => {
    const none = await handlePlaces(new Request('https://x.app/api/places?q=milton'), undefined);
    expect(none.status).toBe(501);
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({ suggestions: [{ placePrediction: { placeId: 'p1', text: { text: 'Milton' } } }] }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const res = await handlePlaces(
      new Request('https://x.app/api/places?q=milton&lat=43.5&lng=-79.9&session=abc-123'),
      'TEST_KEY',
    );
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://places.googleapis.com/v1/places:autocomplete');
    expect((init!.headers as Record<string, string>)['X-Goog-Api-Key']).toBe('TEST_KEY');
    const body = JSON.parse(init!.body as string);
    expect(body).toMatchObject({ input: 'milton', sessionToken: 'abc-123' });
    expect(body.locationBias.circle.center).toEqual({ latitude: 43.5, longitude: -79.9 });
    expect(((await res.json()) as { suggestions: unknown[] }).suggestions).toHaveLength(1);
    expect(res.headers.get('cache-control')).toContain('private');
  });

  it('requests details with a field mask', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({
        id: 'p1',
        displayName: { text: 'Milton' },
        location: { latitude: 43.5, longitude: -79.9 },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const res = await handlePlaces(new Request('https://x.app/api/places?id=p1&session=s1'), 'K');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/v1/places/p1?');
    expect(url).toContain('sessionToken=s1');
    expect((init!.headers as Record<string, string>)['X-Goog-FieldMask']).toContain('viewport');
    expect(((await res.json()) as { place: { name: string } }).place.name).toBe('Milton');
  });

  it('rate-limits per IP', () => {
    const t = 1_000_000;
    let limited = false;
    for (let i = 0; i < 125; i++) limited = rateLimited('1.2.3.4', t);
    expect(limited).toBe(true);
    expect(rateLimited('5.6.7.8', t)).toBe(false);
    expect(rateLimited('1.2.3.4', t + 61_000)).toBe(false);
  });
});

describe('/api/sbdb', () => {
  it('builds friendly names', () => {
    expect(friendlyNames('     1 Ceres (A801 AA)', 'asteroid')).toEqual({
      display: 'Ceres',
      wiki: '1 Ceres',
    });
    expect(friendlyNames('99942 Apophis (2004 MN4)', 'asteroid').display).toBe('Apophis');
    expect(friendlyNames('(2024 YR4)', 'asteroid').display).toBe('2024 YR4');
    expect(friendlyNames('1P/Halley', 'comet')).toEqual({ display: '1P/Halley', wiki: '1P/Halley' });
    expect(friendlyNames('C/1995 O1 (Hale-Bopp)', 'comet')).toEqual({
      display: 'Hale-Bopp (C/1995 O1)',
      wiki: 'C/1995 O1',
    });
  });

  it('normalises objects and ambiguous lists', () => {
    const obj = normaliseSbdb({
      object: {
        des: '1',
        fullname: '1 Ceres (A801 AA)',
        kind: 'an',
        orbit_class: { name: 'Main-belt Asteroid' },
      },
      orbit: {
        epoch: '2461200.5',
        elements: [
          { name: 'e', value: '.0797' },
          { name: 'a', value: '2.7656' },
          { name: 'q', value: '2.5452' },
          { name: 'i', value: '10.588' },
          { name: 'om', value: '80.249' },
          { name: 'w', value: '73.294' },
          { name: 'ma', value: '274.42' },
          { name: 'tp', value: '2461599.84' },
        ],
      },
      phys_par: [{ name: 'diameter', value: '939.4' }],
    });
    expect(obj.type).toBe('object');
    if (obj.type === 'object') {
      expect(obj.body.displayName).toBe('Ceres');
      expect(obj.body.elements.e).toBeCloseTo(0.0797, 6);
      expect(obj.body.diameterKm).toBe(939.4);
      expect(obj.body.kind).toBe('asteroid');
    }
    const list = normaliseSbdb({
      code: '300',
      list: [
        { name: '2688 Halley (1982 HG1)', pdes: '2688' },
        { name: '1P/Halley', pdes: '1P' },
      ],
    });
    expect(list).toEqual({
      type: 'list',
      list: [
        { name: '2688 Halley (1982 HG1)', pdes: '2688' },
        { name: '1P/Halley', pdes: '1P' },
      ],
    });
    expect(normaliseSbdb({ code: '200' })).toEqual({ type: 'none' });
  });

  it('asks JPL for full precision and caches publicly', async () => {
    const fetchMock = vi.fn(async (_url: string) => Response.json({ code: '200' }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await handleSbdb(new Request('https://x.app/api/sbdb?sstr=Ceres'));
    expect(fetchMock.mock.calls[0][0]).toContain('full-prec=1');
    expect(res.headers.get('cache-control')).toContain('s-maxage');
  });
});
