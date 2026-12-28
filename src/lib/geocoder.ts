import { roundPoint } from '@/lib/near';
import { outsideFetch } from '@/lib/outside';
import { meters } from '@/lib/router';

export type LngLat = { lng: number; lat: number };

export type Place = {
  kind: 'address' | 'place';
  label: string;
  detail: string;
  lng: number;
  lat: number;
  zoom: number;
  /** For a house: its town and 5-digit ZIP, kept apart so the add form never mixes them. */
  city?: string;
  zip?: string;
};

/** Forward search for addresses and places in the US; a paid provider can replace the free one. */
export type Geocoder = {
  search: (query: string, near: LngLat | null, signal?: AbortSignal) => Promise<Place[]>;
};

/** Geoapify's free plan asks for its name beside the results it gave; the About page links to it. */
export const GEOAPIFY_CREDIT = 'Powered by Geoapify';
export const GEOAPIFY_SITE = 'https://www.geoapify.com/';

type Feature = {
  geometry: { coordinates: [number, number] };
  properties: {
    result_type?: string;
    name?: string | null;
    housenumber?: string;
    street?: string;
    city?: string;
    district?: string;
    county?: string;
    state?: string;
    country?: string;
    country_code?: string;
    postcode?: string;
  };
};

const ZOOM: Record<string, number> = { building: 17, street: 16, district: 14, postcode: 14, city: 12, county: 10, state: 7, country: 5 };

/** Turns one Geoapify result into a list row: "123 Main St" over "Minneapolis, Minnesota". */
export function geoapifyPlace(f: Feature): Place | null {
  const p = f.properties;
  const [lng, lat] = f.geometry?.coordinates ?? [];
  if (typeof lng !== 'number' || typeof lat !== 'number') return null;
  const street = p.housenumber && p.street ? `${p.housenumber} ${p.street}` : null;
  const type = p.result_type ?? 'other';
  const label = street ?? p.name ?? p.street ?? (type === 'postcode' ? p.postcode : undefined);
  if (!label) return null;
  const town = p.city ?? p.district ?? p.county;
  const parts = [town !== label ? town : undefined, p.state !== label ? p.state : undefined, p.country === 'United States' || p.country === label ? undefined : p.country];
  const place: Place = { kind: 'place', label, detail: parts.filter(Boolean).join(', '), lng, lat, zoom: ZOOM[type] ?? 15 };
  // Only a numbered house is an address; a street name alone must never fill in one house on it.
  if (!street) return place;
  const zip = p.country_code?.toUpperCase() === 'US' ? p.postcode?.match(/^\d{5}/)?.[0] : undefined;
  return { ...place, kind: 'address', city: town ?? '', ...(zip ? { zip } : {}) };
}

type Fetcher = (url: string, init: { signal?: AbortSignal }) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

async function features(url: URL, fetcher: Fetcher, signal?: AbortSignal): Promise<Feature[]> {
  const res = await fetcher(url.toString(), { signal });
  // The address holds the key, so an error names only the status.
  if (!res.ok) throw new Error(`Place search failed (${res.status})`);
  return ((await res.json()) as { features?: Feature[] }).features ?? [];
}

/** Geoapify's free plan: 3,000 requests a day, and its name shown beside the results; callers debounce and cache. */
export function geoapifyGeocoder(base: string, key: string, fetcher: Fetcher = outsideFetch): Geocoder {
  return {
    async search(query, near, signal) {
      const url = new URL('/v1/geocode/autocomplete', base);
      url.searchParams.set('text', query);
      url.searchParams.set('limit', '5');
      url.searchParams.set('lang', 'en');
      url.searchParams.set('format', 'geojson');
      // A match in another country is never the house someone means here.
      url.searchParams.set('filter', 'countrycode:us');
      // About 1 km: enough to rank by, without telling an outside service which house the map opened on.
      if (near) url.searchParams.set('bias', `proximity:${near.lng.toFixed(2)},${near.lat.toFixed(2)}`);
      url.searchParams.set('apiKey', key);
      return (await features(url, fetcher, signal)).map(geoapifyPlace).filter((p): p is Place => p !== null);
    },
  };
}

/** Where a date-night walk can end: a cafe, bakery, ice cream or dessert place, with a link to check its hours. */
export type Treat = LngLat & { name: string; address: string; hoursUrl: string };

export const TREAT_METERS = 800;
const ASKED_METERS = 1000;
const TREAT_CATEGORIES = ['catering.cafe', 'catering.ice_cream', 'commercial.food_and_drink.bakery', 'commercial.food_and_drink.confectionery', 'commercial.food_and_drink.chocolate'];

/** The nearest treat within `TREAT_METERS` of the point, or null; a paid provider can replace the free one. */
export type TreatFinder = (at: LngLat, signal?: AbortSignal) => Promise<Treat | null>;

/** A named Geoapify place as a treat; it rarely has opening hours, so the link searches Google Maps for it. */
export function geoapifyTreat(f: Feature): Treat | null {
  const p = f.properties;
  const [lng, lat] = f.geometry?.coordinates ?? [];
  if (typeof lng !== 'number' || typeof lat !== 'number' || !p.name) return null;
  const street = p.housenumber && p.street ? `${p.housenumber} ${p.street}` : p.street;
  const address = [street, p.city ?? p.district].filter(Boolean).join(', ');
  const url = new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api', '1');
  url.searchParams.set('query', [p.name, address].filter(Boolean).join(', '));
  return { name: p.name, address, lng, lat, hoursUrl: url.toString() };
}

/** Geoapify's places search for treats, asked from about 100 m off the point, as the router is; the 800 m check uses the real point. */
export function geoapifyTreats(base: string, key: string, fetcher: Fetcher = outsideFetch): TreatFinder {
  return async (at, signal) => {
    const asked = roundPoint(at);
    const url = new URL('/v2/places', base);
    url.searchParams.set('categories', TREAT_CATEGORIES.join(','));
    url.searchParams.set('filter', `circle:${asked.lng},${asked.lat},${ASKED_METERS}`);
    url.searchParams.set('bias', `proximity:${asked.lng},${asked.lat}`);
    url.searchParams.set('limit', '10');
    url.searchParams.set('lang', 'en');
    url.searchParams.set('apiKey', key);
    const near = (await features(url, fetcher, signal))
      .map(geoapifyTreat)
      .filter((t): t is Treat => t !== null && meters(t, at) <= TREAT_METERS)
      .sort((a, b) => meters(a, at) - meters(b, at));
    return near[0] ?? null;
  };
}

const GEOCODER_URL = process.env.EXPO_PUBLIC_GEOCODER_URL ?? 'https://api.geoapify.com';
const GEOAPIFY_KEY = process.env.EXPO_PUBLIC_GEOAPIFY_KEY ?? '';
export const geocoder = geoapifyGeocoder(GEOCODER_URL, GEOAPIFY_KEY);
export const findTreat = geoapifyTreats(GEOCODER_URL, GEOAPIFY_KEY);
