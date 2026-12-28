import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import worker from './index.mjs';
import { places, searchUrl, treatsUrl } from './places.mjs';

const SITE = 'https://lights.example';
const CATEGORIES = 'catering.cafe,catering.ice_cream,commercial.food_and_drink.bakery,commercial.food_and_drink.confectionery,commercial.food_and_drink.chocolate';
const realFetch = globalThis.fetch;
const realError = console.error;
afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
});

const query = (text) => new URLSearchParams(text);
const asked = (url) => `${url.origin}${url.pathname} ${JSON.stringify(Object.fromEntries(url.searchParams))}`;

function limiter(success = true) {
  const keys = [];
  return { keys, limit: async (options) => (keys.push(options), { success }) };
}

/** Geoapify, answering every request the same way and recording it. */
function geoapify(answer = () => Response.json({ features: [{ id: 1 }] })) {
  const calls = [];
  globalThis.fetch = async (url, init) => (calls.push({ url: new URL(url), init }), answer());
  return calls;
}

const env = (extra = {}) => ({ GEOAPIFY_KEY: 'k1', PLACES_LIMIT: limiter(), ...extra });
const request = (path, headers = {}, method = 'GET') => new Request(`${SITE}${path}`, { method, headers });
const search = (path, e = env(), headers = {}, method = 'GET') => places(request(path, headers, method), e, SITE, searchUrl);

test('searchUrl asks Geoapify for US matches, ranked near the point when there is one', () => {
  assert.equal(asked(searchUrl(query('text=%20edina%20'))), `https://api.geoapify.com/v1/geocode/autocomplete ${JSON.stringify({ text: 'edina', limit: '5', lang: 'en', format: 'geojson', filter: 'countrycode:us' })}`);
  assert.equal(searchUrl(query('text=edina&lng=-93.2&lat=44.97')).searchParams.get('bias'), 'proximity:-93.2,44.97');
  assert.equal(searchUrl(query('text=edina&lng=-180&lat=90')).searchParams.get('bias'), 'proximity:-180,90');
  assert.equal(searchUrl(query('text=edina&lng=0&lat=0')).searchParams.get('bias'), 'proximity:0,0');
});

test('searchUrl refuses empty or very long text and a point that is not one', () => {
  assert.equal(searchUrl(query('')), null);
  assert.equal(searchUrl(query('text=%20%20')), null);
  assert.equal(searchUrl(query(`text=${'a'.repeat(201)}`)), null);
  assert.equal(searchUrl(query(`text=${'a'.repeat(200)}`)).searchParams.get('text').length, 200);
  for (const point of ['lng=-93.2', 'lat=44.97', 'lng=x&lat=44.97', 'lng=-93.2&lat=', 'lng=%20&lat=44.97', 'lng=-180.1&lat=44.97', 'lng=180.1&lat=44.97', 'lng=-93.2&lat=90.1', 'lng=-93.2&lat=-90.1', 'lng=Infinity&lat=44.97']) {
    assert.equal(searchUrl(query(`text=edina&${point}`)), null, point);
  }
});

test('treatsUrl asks for cafes and dessert places within a kilometre of the point, nearest first', () => {
  assert.equal(
    asked(treatsUrl(query('lng=-93.281&lat=44.95&categories=catering.bar&filter=rect:1,2,3,4'))),
    `https://api.geoapify.com/v2/places ${JSON.stringify({ categories: CATEGORIES, filter: 'circle:-93.281,44.95,1000', bias: 'proximity:-93.281,44.95', limit: '10', lang: 'en' })}`,
  );
  for (const point of ['', 'lng=-93.281', 'lat=44.95', 'lng=-93.281&lat=91']) assert.equal(treatsUrl(query(point)), null, point);
});

test('a search adds the key, counts the visitor and hands back what Geoapify said', async () => {
  const calls = geoapify();
  const e = env();
  const response = await search('/api/places/search?text=edina&apiKey=theirs', e, { 'CF-Connecting-IP': '203.0.113.9' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { features: [{ id: 1 }] });
  assert.deepEqual(Object.fromEntries(response.headers), { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff' });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].url.searchParams.getAll('apiKey'), ['k1']);
  assert.equal(calls[0].url.pathname, '/v1/geocode/autocomplete');
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.deepEqual(e.PLACES_LIMIT.keys, [{ key: 'https://lights.example 203.0.113.9' }]);
});

test('a visitor with no address shares one count', async () => {
  geoapify();
  const e = env();
  await search('/api/places/search?text=edina', e);
  assert.deepEqual(e.PLACES_LIMIT.keys, [{ key: 'https://lights.example unknown' }]);
});

test('a visitor over the limit is told to wait, and Geoapify is not asked', async () => {
  const calls = geoapify();
  const response = await search('/api/places/search?text=edina', env({ PLACES_LIMIT: limiter(false) }));
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '60');
  assert.equal(await response.text(), 'Too many searches. Try again in a minute.');
  assert.equal(calls.length, 0);
});

test('a question the app would not ask is refused before it counts or reaches Geoapify', async () => {
  const calls = geoapify();
  const e = env();
  const response = await search('/api/places/search?text=', e);
  assert.equal(response.status, 400);
  assert.equal(await response.text(), 'Not a place search the app makes');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(calls.length, 0);
  assert.deepEqual(e.PLACES_LIMIT.keys, []);
});

test('the search is off without the key or without the limit', async () => {
  const calls = geoapify();
  for (const e of [env({ GEOAPIFY_KEY: '' }), env({ PLACES_LIMIT: undefined })]) {
    const response = await search('/api/places/search?text=edina', e);
    assert.equal(response.status, 503);
    assert.equal(await response.text(), 'Place search is not set up here.');
  }
  assert.equal(calls.length, 0);
});

test('only GET is answered', async () => {
  const calls = geoapify();
  const response = await search('/api/places/search?text=edina', env(), {}, 'POST');
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('Allow'), 'GET');
  assert.equal(await response.text(), 'Only GET is answered here');
  assert.equal(calls.length, 0);
});

test('another website is refused, and the site and the DEV origin are answered by name', async () => {
  const calls = geoapify();
  const e = env({ DEV_ORIGIN: 'http://localhost:8081' });
  const other = await search('/api/places/search?text=edina', e, { Origin: 'https://evil.example' });
  assert.equal(other.status, 403);
  assert.equal(await other.text(), 'Not allowed');
  assert.equal(other.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(calls.length, 0);
  assert.deepEqual(e.PLACES_LIMIT.keys, []);
  for (const origin of [SITE, 'http://localhost:8081']) {
    const response = await search('/api/places/search?text=edina', e, { Origin: origin });
    assert.equal(response.status, 200, origin);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(response.headers.get('Vary'), 'Origin');
  }
  assert.equal((await search('/api/places/search?text=edina', env(), { Origin: 'http://localhost:8081' })).status, 403);
  const refused = await search('/api/places/search?text=', e, { Origin: SITE });
  assert.equal(refused.headers.get('Access-Control-Allow-Origin'), SITE);
  assert.equal(refused.headers.get('Vary'), 'Origin');
});

test('a Geoapify error or a failed call is a 502 that never shows or logs the key', async () => {
  const logged = [];
  console.error = (line) => logged.push(line);
  geoapify(() => new Response('{"message":"Not allowed"}', { status: 401 }));
  const refused = await search('/api/places/search?text=edina', env({ GEOAPIFY_KEY: 'secret-key' }));
  assert.equal(refused.status, 502);
  assert.equal(await refused.text(), 'Place search is not available right now.');
  geoapify(() => {
    throw new TypeError('fetch failed for https://api.geoapify.com/?apiKey=secret-key');
  });
  assert.equal((await search('/api/places/search?text=edina', env({ GEOAPIFY_KEY: 'secret-key' }))).status, 502);
  assert.deepEqual(logged, ['place search: Geoapify answered 401', 'place search: TypeError']);
});

test('the Worker answers both place routes under the site\'s own origin', async () => {
  const calls = geoapify();
  const e = env({ SITE_ORIGIN: 'https://litandfound.example/' });
  const get = (path, headers = {}) => worker.fetch(new Request(`${SITE}${path}`, { headers }), e);
  assert.equal((await get('/api/places/search?text=edina')).status, 200);
  assert.equal((await get('/api/places/treats?lng=-93.281&lat=44.95')).status, 200);
  assert.deepEqual(calls.map((call) => call.url.pathname), ['/v1/geocode/autocomplete', '/v2/places']);
  assert.equal((await get('/api/places/search?text=edina', { Origin: 'https://litandfound.example' })).status, 200);
  assert.equal((await get('/api/places/search?text=edina', { Origin: SITE })).status, 403);
  assert.equal((await get('/api/places/treats?text=edina')).status, 400);
});
