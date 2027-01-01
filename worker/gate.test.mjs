import assert from 'node:assert/strict';
import { test } from 'node:test';

import { gate, givenPassword } from './gate.mjs';
import worker from './index.mjs';

const SITE = 'https://dev.lights.example';
const basic = (user, password) => `Basic ${btoa(`${user}:${password}`)}`;
const ask = (path, authorization, env = { DEV_DOMAIN_PASSWORD: 'open sesame' }) =>
  gate(new Request(`${SITE}${path}`, { headers: authorization ? { Authorization: authorization } : {} }), env);

test('givenPassword reads the password after the first colon, whatever the user name', () => {
  assert.equal(givenPassword(basic('dev', 'open sesame')), 'open sesame');
  assert.equal(givenPassword(basic('', 'a:b:c')), 'a:b:c');
  assert.equal(givenPassword(`basic ${btoa('x:pw')}`), 'pw');
  assert.equal(givenPassword(`BASIC ${btoa('x:')}`), '');
});

test('givenPassword is null for anything that is not a Basic header', () => {
  for (const header of [null, undefined, '', 'Basic', 'Basic ', `Bearer ${btoa('x:pw')}`, 'Basic not base64!', 'Basic %%%', `Basic ${btoa('no colon')}`, `Basic ${btoa('x:pw')} extra`, `Basicx ${btoa('x:pw')}`]) {
    assert.equal(givenPassword(header), null, String(header));
  }
});

test('the gate lets the right password on and nothing else', async () => {
  assert.equal(await ask('/', basic('dev', 'open sesame')), null);
  assert.equal(await ask('/', basic('anyone', 'open sesame')), null);
  for (const authorization of [undefined, basic('dev', ''), basic('dev', 'open sesamf'), basic('dev', 'ppen sesame'), basic('dev', 'open sesame '), basic('dev', 'Open sesame'), basic('open sesame', 'dev'), 'Bearer open sesame']) {
    const refused = await ask('/d/some-house', authorization);
    assert.equal(refused.status, 401, String(authorization));
    assert.equal(await refused.text(), 'This is the DEV site. Enter its password.');
    assert.deepEqual(Object.fromEntries(refused.headers), {
      'cache-control': 'no-store', 'content-type': 'text/plain;charset=UTF-8', 'www-authenticate': 'Basic realm="Lit & Found DEV", charset="UTF-8"',
    });
  }
});

test('no header is never taken for a password, even one that spells null', async () => {
  assert.equal((await ask('/', undefined, { DEV_DOMAIN_PASSWORD: 'null' })).status, 401);
  assert.equal(await ask('/', basic('dev', 'null'), { DEV_DOMAIN_PASSWORD: 'null' }), null);
});

test('a site with no password set never asks: that is PROD', async () => {
  for (const env of [{}, { DEV_DOMAIN_PASSWORD: '' }, { DEV_DOMAIN_PASSWORD: undefined }]) assert.equal(await ask('/', undefined, env), null);
});

test('the Worker asks before the page, the sitemap, robots.txt and a missing file, and never before the place search', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ features: [] });
  try {
    const env = {
      DEV_DOMAIN_PASSWORD: 'open sesame', GEOAPIFY_KEY: 'k1', PLACES_LIMIT: { limit: async () => ({ success: true }) },
      ASSETS: { fetch: async () => new Response('<!doctype html><html><head></head><body></body></html>') },
    };
    const get = (path, headers = {}) => worker.fetch(new Request(`${SITE}${path}`, { headers }), env);
    for (const path of ['/', '/about', '/d/some-house', '/sitemap.xml', '/robots.txt', '/index.html', '/api/other']) assert.equal((await get(path)).status, 401, path);
    assert.equal((await get('/api/places/search?text=edina')).status, 200);
    assert.equal((await get('/api/places/treats?lng=-93.2&lat=44.9')).status, 200);
    assert.equal((await get('/about', { Authorization: basic('dev', 'open sesame') })).status, 200);
    assert.equal((await get('/robots.txt', { Authorization: basic('dev', 'open sesame') })).status, 200);
    const index = await get('/index.html', { Authorization: basic('dev', 'open sesame') });
    assert.equal(index.status, 307);
    assert.equal(index.headers.get('location'), `${SITE}/`);
  } finally {
    globalThis.fetch = realFetch;
  }
});
