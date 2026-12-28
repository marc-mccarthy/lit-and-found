import { geoapifyGeocoder, geoapifyPlace, geoapifyTreat, geoapifyTreats } from './geocoder';
import * as router from './router';

const feature = (type: string, props: Record<string, string>, coordinates: [number, number] = [-93.27, 44.98]) => ({
  geometry: { coordinates },
  properties: { result_type: type, ...props },
});

describe('geoapifyPlace', () => {
  it('writes a house as number and street over its town and state', () => {
    expect(geoapifyPlace(feature('building', { housenumber: '123', street: 'Maple Street', city: 'Minneapolis', state: 'Minnesota', country: 'United States' }))).toEqual({
      kind: 'address', label: '123 Maple Street', detail: 'Minneapolis, Minnesota', lng: -93.27, lat: 44.98, zoom: 17, city: 'Minneapolis',
    });
  });

  it('keeps a US house\'s town and 5-digit ZIP apart', () => {
    expect(geoapifyPlace(feature('building', { housenumber: '9', street: 'Elm St', city: 'Edina', postcode: '55424-1234', country_code: 'us' }))).toMatchObject({
      kind: 'address', city: 'Edina', zip: '55424',
    });
    expect(geoapifyPlace(feature('building', { housenumber: '9', street: 'Hauptstr', city: 'Berlin', postcode: '10115', country_code: 'DE' }))).not.toHaveProperty('zip');
  });

  it('takes a ZIP only from the start of a US postcode, and leaves the town empty when there is none', () => {
    expect(geoapifyPlace(feature('building', { housenumber: '9', street: 'Elm St', postcode: 'A55424', country_code: 'US' }))).toEqual({
      kind: 'address', label: '9 Elm St', detail: '', lng: -93.27, lat: 44.98, zoom: 17, city: '',
    });
    expect(geoapifyPlace(feature('building', { housenumber: '9', street: 'Elm St', city: 'Edina', country_code: 'US' }))).not.toHaveProperty('zip');
  });

  it('treats a street with no house number as a place, never one house on it', () => {
    expect(geoapifyPlace(feature('street', { name: 'Maple Street', city: 'Minneapolis' }))).toEqual({
      kind: 'place', label: 'Maple Street', detail: 'Minneapolis', lng: -93.27, lat: 44.98, zoom: 16,
    });
    expect(geoapifyPlace(feature('building', { name: 'Como Pavilion', city: 'St Paul' }))?.kind).toBe('place');
    expect(geoapifyPlace(feature('street', { street: 'Maple Street', city: 'Minneapolis' }))).toEqual({
      kind: 'place', label: 'Maple Street', detail: 'Minneapolis', lng: -93.27, lat: 44.98, zoom: 16,
    });
  });

  it('leaves out a state or country that is the place itself', () => {
    expect(geoapifyPlace(feature('state', { name: 'Minnesota', state: 'Minnesota', country: 'United States' }))?.detail).toBe('');
    expect(geoapifyPlace(feature('country', { name: 'Canada', country: 'Canada' }))).toMatchObject({ detail: '', zoom: 5 });
  });

  it('names a city by itself and keeps a foreign country', () => {
    expect(geoapifyPlace(feature('city', { name: 'Winnipeg', city: 'Winnipeg', state: 'Manitoba', country: 'Canada' }))).toMatchObject({
      kind: 'place', label: 'Winnipeg', detail: 'Manitoba, Canada', zoom: 12,
    });
  });

  it('zooms by how big the place is', () => {
    expect(geoapifyPlace(feature('street', { name: 'Summit Avenue', city: 'St Paul' }))?.zoom).toBe(16);
    expect(geoapifyPlace(feature('state', { name: 'Minnesota', state: 'Minnesota' }))?.zoom).toBe(7);
    expect(geoapifyPlace(feature('district', { name: 'Linden Hills' }))?.zoom).toBe(14);
    expect(geoapifyPlace(feature('postcode', { postcode: '55408' }))?.zoom).toBe(14);
    expect(geoapifyPlace(feature('city', { name: 'Edina' }))?.zoom).toBe(12);
    expect(geoapifyPlace(feature('county', { name: 'Hennepin County' }))?.zoom).toBe(10);
    expect(geoapifyPlace(feature('amenity', { name: 'Como Zoo' }))?.zoom).toBe(15);
    expect(geoapifyPlace({ geometry: { coordinates: [-93, 45] }, properties: { name: 'Como Zoo' } })?.zoom).toBe(15);
  });

  it('names a ZIP code result by its ZIP, and no other result', () => {
    expect(geoapifyPlace(feature('postcode', { postcode: '55408', city: 'Minneapolis', state: 'Minnesota' }))).toEqual({
      kind: 'place', label: '55408', detail: 'Minneapolis, Minnesota', lng: -93.27, lat: 44.98, zoom: 14,
    });
    expect(geoapifyPlace(feature('amenity', { postcode: '55408' }))).toBeNull();
  });

  it('takes a null name as no name', () => {
    expect(geoapifyPlace({ geometry: { coordinates: [-93, 45] }, properties: { result_type: 'building', name: null, housenumber: '3424', street: 'Colfax Avenue South' } })?.label).toBe('3424 Colfax Avenue South');
  });

  it('skips results without a name or a position', () => {
    expect(geoapifyPlace(feature('building', {}))).toBeNull();
    expect(geoapifyPlace({ geometry: { coordinates: [] as unknown as [number, number] }, properties: { name: 'x' } })).toBeNull();
    expect(geoapifyPlace({ geometry: { coordinates: [-93] as unknown as [number, number] }, properties: { name: 'x' } })).toBeNull();
    expect(geoapifyPlace({ geometry: { coordinates: [undefined, 44] as unknown as [number, number] }, properties: { name: 'x' } })).toBeNull();
    expect(geoapifyPlace({ properties: { name: 'x' } } as unknown as Parameters<typeof geoapifyPlace>[0])).toBeNull();
  });
});

describe('geoapifyGeocoder', () => {
  it('asks near the given point, rounded to about 1 km, and returns places', async () => {
    const fetcher = jest.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => ({ features: [feature('city', { name: 'Edina', state: 'Minnesota' })] }) }));
    const places = await geoapifyGeocoder('http://geo.test', 'k1', fetcher).search('edina', { lng: -93.2049, lat: 44.9712 });
    const url = new URL(fetcher.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('http://geo.test/v1/geocode/autocomplete');
    expect(Object.fromEntries(url.searchParams)).toEqual({ text: 'edina', limit: '5', lang: 'en', format: 'geojson', filter: 'countrycode:us', bias: 'proximity:-93.20,44.97', apiKey: 'k1' });
    expect(places.map((p) => p.label)).toEqual(['Edina']);
  });

  it('passes the abort signal on, and skips results it cannot show', async () => {
    const signal = new AbortController().signal;
    const fetcher = jest.fn(async (_url: string, _init: { signal?: AbortSignal }) => ({ ok: true, status: 200, json: async () => ({ features: [feature('building', {}), feature('city', { name: 'Edina' })] }) }));
    const places = await geoapifyGeocoder('http://geo.test', 'k1', fetcher).search('edina', null, signal);
    expect(fetcher.mock.calls[0][1]).toEqual({ signal });
    expect(places.map((p) => p.label)).toEqual(['Edina']);
  });

  it('finds nothing when the answer has no results', async () => {
    const fetcher = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    expect(await geoapifyGeocoder('http://geo.test', 'k1', fetcher).search('edina', null)).toEqual([]);
  });

  it('asks for US matches only, with no point to rank by when there is none', async () => {
    const fetcher = jest.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => ({ features: [] }) }));
    await geoapifyGeocoder('http://geo.test', 'k1', fetcher).search('1 maple st', null);
    expect(Object.fromEntries(new URL(fetcher.mock.calls[0][0]).searchParams)).toEqual({ text: '1 maple st', limit: '5', lang: 'en', format: 'geojson', filter: 'countrycode:us', apiKey: 'k1' });
  });

  it('fails loudly when the service answers with an error', async () => {
    const fetcher = jest.fn(async () => ({ ok: false, status: 429, json: async () => ({}) }));
    await expect(geoapifyGeocoder('http://geo.test', 'k1', fetcher).search('edina', null)).rejects.toThrow('Place search failed (429)');
  });
});

describe('the app\'s geocoder', () => {
  const asked = async (env: Record<string, string | undefined>) => {
    const fetched = jest.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => ({ features: [] }) }));
    const saved = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]));
    const set = (values: Record<string, string | undefined>) => {
      for (const [name, value] of Object.entries(values)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    };
    set(env);
    try {
      await jest.isolateModulesAsync(async () => {
        jest.doMock('@/lib/outside', () => ({ outsideFetch: fetched }));
        const { geocoder, findTreat } = jest.requireActual<typeof import('./geocoder')>('./geocoder');
        await geocoder.search('edina', null);
        await findTreat({ lng: -93, lat: 45 });
      });
    } finally {
      set(saved);
    }
    return fetched.mock.calls.map(([url]) => `${new URL(url).origin} ${new URL(url).searchParams.get('apiKey')}`);
  };

  it('asks Geoapify with the build\'s key unless the build names another address', async () => {
    expect(await asked({ EXPO_PUBLIC_GEOCODER_URL: undefined, EXPO_PUBLIC_GEOAPIFY_KEY: 'k2' })).toEqual(['https://api.geoapify.com k2', 'https://api.geoapify.com k2']);
    expect(await asked({ EXPO_PUBLIC_GEOCODER_URL: 'http://geo.test', EXPO_PUBLIC_GEOAPIFY_KEY: undefined })).toEqual(['http://geo.test ', 'http://geo.test ']);
  });
});

describe('geoapifyTreat', () => {
  it('writes the address it has and links a search for it', () => {
    expect(geoapifyTreat({ geometry: { coordinates: [-93, 45] }, properties: { name: 'Cocoa', street: 'Main St', city: 'Edina' } })).toEqual({
      name: 'Cocoa', address: 'Main St, Edina', lng: -93, lat: 45, hoursUrl: 'https://www.google.com/maps/search/?api=1&query=Cocoa%2C+Main+St%2C+Edina',
    });
    expect(geoapifyTreat({ geometry: { coordinates: [-93, 45] }, properties: { name: 'Cocoa', district: 'Linden Hills' } })?.address).toBe('Linden Hills');
    expect(geoapifyTreat({ geometry: { coordinates: [-93, 45] }, properties: { name: 'Cocoa' } })).toMatchObject({
      address: '', hoursUrl: 'https://www.google.com/maps/search/?api=1&query=Cocoa',
    });
  });

  it('skips a place without a name or a full position', () => {
    const at = (coordinates: unknown, name = 'Cocoa') => geoapifyTreat({ geometry: { coordinates }, properties: { name } } as Parameters<typeof geoapifyTreat>[0]);
    expect(at([-93, 45], '')).toBeNull();
    expect(at([-93])).toBeNull();
    expect(at([undefined, 45])).toBeNull();
    expect(geoapifyTreat({ properties: { name: 'Cocoa' } } as unknown as Parameters<typeof geoapifyTreat>[0])).toBeNull();
  });
});

describe('geoapifyTreats', () => {
  const cafe = (name: string, coordinates: [number, number], props: Record<string, string> = {}) => ({ geometry: { coordinates }, properties: { name, ...props } });
  const at = { lng: -93.2812345, lat: 44.9498765 };

  it('asks near the point, rounded to about 100 m, for cafes, ice cream and dessert places', async () => {
    const fetcher = jest.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => ({ features: [] }) }));
    expect(await geoapifyTreats('http://geo.test', 'k1', fetcher)(at)).toBeNull();
    const url = new URL(fetcher.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('http://geo.test/v2/places');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      categories: 'catering.cafe,catering.ice_cream,commercial.food_and_drink.bakery,commercial.food_and_drink.confectionery,commercial.food_and_drink.chocolate',
      filter: 'circle:-93.281,44.95,1000', bias: 'proximity:-93.281,44.95', limit: '10', lang: 'en', apiKey: 'k1',
    });
  });

  it('passes the abort signal on, and finds nothing when the answer has no results', async () => {
    const signal = new AbortController().signal;
    const fetcher = jest.fn(async (_url: string, _init: { signal?: AbortSignal }) => ({ ok: true, status: 200, json: async () => ({}) }));
    expect(await geoapifyTreats('http://geo.test', 'k1', fetcher)(at, signal)).toBeNull();
    expect(fetcher.mock.calls[0][1]).toEqual({ signal });
  });

  it('still picks a treat exactly 800 m away', async () => {
    const distance = jest.spyOn(router, 'meters').mockReturnValue(800);
    try {
      const fetcher = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ features: [cafe('Edge Cafe', [at.lng, at.lat])] }) }));
      expect(await geoapifyTreats('http://geo.test', 'k1', fetcher)(at)).toMatchObject({ name: 'Edge Cafe' });
    } finally {
      distance.mockRestore();
    }
  });

  it('picks the nearest within 800 m of the real point, with a link to check its hours', async () => {
    // 0.001 degrees of latitude is about 111 m.
    const features = [cafe('Far Cafe', [at.lng, at.lat + 0.009]), cafe('Second', [at.lng, at.lat + 0.004]), cafe('Cocoa Corner', [at.lng, at.lat + 0.002], { housenumber: '12', street: 'Main St', city: 'Edina' }), { geometry: { coordinates: [at.lng, at.lat] }, properties: {} }];
    const fetcher = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ features }) }));
    const treat = await geoapifyTreats('http://geo.test', 'k1', fetcher)(at);
    expect(treat).toMatchObject({ name: 'Cocoa Corner', address: '12 Main St, Edina', lng: at.lng, lat: at.lat + 0.002 });
    expect(new URL(treat!.hoursUrl).searchParams.get('query')).toBe('Cocoa Corner, 12 Main St, Edina');
    const far = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ features: [features[0]] }) }));
    expect(await geoapifyTreats('http://geo.test', 'k1', far)(at)).toBeNull();
  });

  it('fails loudly when the service answers with an error', async () => {
    const fetcher = jest.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }));
    await expect(geoapifyTreats('http://geo.test', 'k1', fetcher)(at)).rejects.toThrow('Place search failed (503)');
  });
});
