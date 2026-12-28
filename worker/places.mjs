// The place search behind the site's own address. The Geoapify key stays in the Worker, so the site and the apps
// carry no key; only the two requests the app makes are built here, and nothing else is passed on.
const GEOAPIFY = 'https://api.geoapify.com';
const TIMEOUT_MS = 8000;
const MAX_TEXT = 200;
const ASKED_METERS = 1000;
const TREAT_CATEGORIES = ['catering.cafe', 'catering.ice_cream', 'commercial.food_and_drink.bakery', 'commercial.food_and_drink.confectionery', 'commercial.food_and_drink.chocolate'];

function coordinate(value, limit) {
  const n = value?.trim() ? Number(value) : NaN;
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
}

function point(params) {
  const lng = coordinate(params.get('lng'), 180);
  const lat = coordinate(params.get('lat'), 90);
  return lng === null || lat === null ? null : { lng, lat };
}

/** Geoapify's address for a search-as-you-type question, or null for one the app would not ask. */
export function searchUrl(params) {
  const text = (params.get('text') ?? '').trim();
  if (!text || text.length > MAX_TEXT) return null;
  const near = point(params);
  if (!near && (params.has('lng') || params.has('lat'))) return null;
  const url = new URL('/v1/geocode/autocomplete', GEOAPIFY);
  url.searchParams.set('text', text);
  url.searchParams.set('limit', '5');
  url.searchParams.set('lang', 'en');
  url.searchParams.set('format', 'geojson');
  // A match in another country is never the house someone means here.
  url.searchParams.set('filter', 'countrycode:us');
  if (near) url.searchParams.set('bias', `proximity:${near.lng},${near.lat}`);
  return url;
}

/** Geoapify's address for the cafes and dessert places around a point, or null without a real point. */
export function treatsUrl(params) {
  const at = point(params);
  if (!at) return null;
  const url = new URL('/v2/places', GEOAPIFY);
  url.searchParams.set('categories', TREAT_CATEGORIES.join(','));
  url.searchParams.set('filter', `circle:${at.lng},${at.lat},${ASKED_METERS}`);
  url.searchParams.set('bias', `proximity:${at.lng},${at.lat}`);
  url.searchParams.set('limit', '10');
  url.searchParams.set('lang', 'en');
  return url;
}

/** Answers one place question: `build` is `searchUrl` or `treatsUrl`, and `site` is the only website allowed to ask. */
export async function places(request, env, site, build) {
  const origin = request.headers.get('Origin');
  // A browser always names the page that asks; the phone apps name none.
  if (origin && origin !== site && origin !== env.DEV_ORIGIN) return new Response('Not allowed', { status: 403 });
  const headers = { 'X-Content-Type-Options': 'nosniff', ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}) };
  const refuse = (words, status, more = {}) => new Response(words, { status, headers: { ...headers, ...more } });
  if (request.method !== 'GET') return refuse('Only GET is answered here', 405, { Allow: 'GET' });
  // Without the limit the key could be spent by anyone, so the search stays off until both are set.
  if (!env.GEOAPIFY_KEY || !env.PLACES_LIMIT) return refuse('Place search is not set up here.', 503);
  const url = build(new URL(request.url).searchParams);
  if (!url) return refuse('Not a place search the app makes', 400);
  // DEV and PROD share one config, so one counter: the site in the key keeps their counts apart.
  const { success } = await env.PLACES_LIMIT.limit({ key: `${site} ${request.headers.get('CF-Connecting-IP') ?? 'unknown'}` });
  if (!success) return refuse('Too many searches. Try again in a minute.', 429, { 'Retry-After': '60' });
  url.searchParams.set('apiKey', env.GEOAPIFY_KEY);
  try {
    const answer = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    // Geoapify's address holds the key, so the log names only the status.
    if (!answer.ok) throw new Error(`Geoapify answered ${answer.status}`);
    return new Response(answer.body, { headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
  } catch (error) {
    console.error(`place search: ${error.name === 'Error' ? error.message : error.name}`);
    return refuse('Place search is not available right now.', 502);
  }
}
