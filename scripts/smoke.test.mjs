import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { problems, smoke } from './smoke.mjs';

const ENV = { EXPO_PUBLIC_ROOT_DOMAIN: 'example.org', DEV_DOMAIN_PASSWORD: 'open sesame' };
const KEY = `Basic ${btoa('dev:open sesame')}`;
const page = (status = 200, frame = 'DENY') => ({ status, headers: new Headers(frame ? { 'x-frame-options': frame } : {}) });
const places = (status = 200, body = { features: [] }) => ({ status, headers: new Headers(), json: async () => body });

/** The live site: `answers` maps "path|with or without the password" to a response, and every request is recorded. */
function site(answers = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    const path = new URL(url).pathname;
    const sent = init.headers.Authorization;
    calls.push({ url, sent, redirect: init.redirect });
    const usual = path === '/' ? (sent === KEY ? page() : page(401, null)) : places();
    return answers[`${path}|${sent ? 'key' : 'none'}`] ?? usual;
  };
  return { calls, fetch };
}

test('DEV is right when the home page opens with the password, stays shut without it, and the place search answers', async () => {
  const { calls, fetch } = site();
  assert.deepEqual(await problems('dev', ENV, fetch), []);
  assert.deepEqual(calls, [
    { url: 'https://dev.lit-and-found.example.org/', sent: KEY, redirect: 'manual' },
    { url: 'https://dev.lit-and-found.example.org/', sent: undefined, redirect: 'manual' },
    { url: 'https://dev.lit-and-found.example.org/api/places/search?text=Edina', sent: undefined, redirect: 'manual' },
  ]);
});

test('PROD is asked with no password and is never checked for a gate', async () => {
  const calls = [];
  const fetch = async (url, init) => (calls.push({ url, sent: init.headers.Authorization }), new URL(url).pathname === '/' ? page() : places());
  assert.deepEqual(await problems('prod', ENV, fetch), []);
  assert.deepEqual(calls, [
    { url: 'https://lit-and-found.example.org/', sent: undefined },
    { url: 'https://lit-and-found.example.org/api/places/search?text=Edina', sent: undefined },
  ]);
});

test('each thing that is wrong is named', async () => {
  const dev = 'https://dev.lit-and-found.example.org';
  const wrong = async (answers) => problems('dev', ENV, site(answers).fetch);
  assert.deepEqual(await wrong({ '/|key': page(302) }), [`${dev}/ answered 302`]);
  assert.deepEqual(await wrong({ '/|key': page(200, null) }), [`${dev}/ came without its security headers`]);
  assert.deepEqual(await wrong({ '/|key': page(200, 'SAMEORIGIN') }), [`${dev}/ came without its security headers`]);
  assert.deepEqual(await wrong({ '/|none': page(200) }), [`${dev}/ answered 200 with no password, not 401`]);
  assert.deepEqual(await wrong({ '/api/places/search|none': places(404) }), [`${dev}/api/places/search answered 404`]);
  assert.deepEqual(await wrong({ '/api/places/search|none': places(200, {}) }), [`${dev}/api/places/search did not answer with places`]);
  assert.deepEqual(await wrong({ '/api/places/search|none': places(200, { features: 'none' }) }), [`${dev}/api/places/search did not answer with places`]);
  assert.deepEqual(await wrong({ '/|key': page(503), '/|none': page(503), '/api/places/search|none': places(503) }), [
    `${dev}/ answered 503`, `${dev}/ answered 503 with no password, not 401`, `${dev}/api/places/search answered 503`,
  ]);
});

test('smoke keeps asking, 10 seconds apart, until the site is right, and says which try that was', async () => {
  let asked = 0;
  const waits = [];
  const fetch = async (url, init) => {
    asked += 1;
    const late = asked > 6;
    if (new URL(url).pathname !== '/') return places(late ? 200 : 404);
    return init.headers.Authorization === KEY ? page() : page(401, null);
  };
  assert.equal(await smoke('dev', ENV, fetch, async (ms) => waits.push(ms)), 3);
  assert.deepEqual(waits, [10000, 10000]);
});

test('a dropped connection is tried again, and named when it never comes back', async () => {
  let asked = 0;
  const { fetch } = site();
  const flaky = async (url, init) => {
    asked += 1;
    if (asked === 1) throw new TypeError('fetch failed');
    return fetch(url, init);
  };
  assert.equal(await smoke('dev', ENV, flaky, async () => {}), 2);
  await assert.rejects(smoke('dev', ENV, async () => { throw new TypeError('fetch failed'); }, async () => {}, 2), new Error('dev could not be reached: fetch failed'));
});

test('no request waits longer than 20 seconds', async (t) => {
  const limits = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => (limits.push(ms), `limit ${ms}`));
  const signals = [];
  const { fetch } = site();
  await problems('dev', ENV, async (url, init) => (signals.push(init.signal), fetch(url, init)));
  assert.deepEqual(limits, [20000, 20000, 20000]);
  assert.deepEqual(signals, ['limit 20000', 'limit 20000', 'limit 20000']);
});

test('smoke gives up after its tries with what is still wrong, and does not wait after the last', async () => {
  const waits = [];
  const open = site({ '/|none': page(200) });
  const fetch = open.fetch;
  await assert.rejects(smoke('dev', ENV, fetch, async (ms) => waits.push(ms), 3), new Error('https://dev.lit-and-found.example.org/ answered 200 with no password, not 401'));
  assert.equal(waits.length, 2);
  assert.equal(open.calls.length, 9);
  const two = site({ '/|none': page(200), '/api/places/search|none': places(404) }).fetch;
  await assert.rejects(smoke('dev', ENV, two, async () => {}, 1), new Error('https://dev.lit-and-found.example.org/ answered 200 with no password, not 401; https://dev.lit-and-found.example.org/api/places/search answered 404'));
  const twelve = [];
  await assert.rejects(smoke('dev', ENV, fetch, async (ms) => twelve.push(ms)));
  assert.equal(twelve.length, 11);
});

test('smoke refuses any other target and names the settings it lacks', async () => {
  const never = async () => assert.fail('no request should be made');
  await assert.rejects(smoke('staging', ENV, never, never), new Error('target must be dev or prod, not staging'));
  await assert.rejects(smoke('dev', {}, never, never), new Error('smoke needs EXPO_PUBLIC_ROOT_DOMAIN and DEV_DOMAIN_PASSWORD'));
  await assert.rejects(smoke('dev', { EXPO_PUBLIC_ROOT_DOMAIN: 'example.org' }, never, never), new Error('smoke needs DEV_DOMAIN_PASSWORD'));
  await assert.rejects(smoke('prod', {}, never, never), new Error('smoke needs EXPO_PUBLIC_ROOT_DOMAIN'));
  assert.equal(await smoke('prod', { EXPO_PUBLIC_ROOT_DOMAIN: 'example.org' }, async (url) => (new URL(url).pathname === '/' ? page() : places()), never), 1);
});

test('run as a command, it reports the try that passed, or fails with what is wrong', () => {
  const script = fileURLToPath(new URL('./smoke.mjs', import.meta.url));
  const run = (homeStatus, target = 'prod') => {
    const fake = `globalThis.fetch = async (url) => new URL(url).pathname === '/' ? { status: ${homeStatus}, headers: new Headers({ 'x-frame-options': 'DENY' }) } : { status: 200, headers: new Headers(), json: async () => ({ features: [] }) }; globalThis.setTimeout = (done, ms) => { console.error("wait " + ms); done(); };`;
    return spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(fake)}`, script, target], { env: { ...process.env, ...ENV }, encoding: 'utf8' });
  };
  const ok = run(200);
  assert.equal(ok.stderr, '');
  assert.equal(ok.stdout, 'smoke: prod is live and answers as it should (try 1)\n');
  assert.equal(ok.status, 0);
  const bad = run(500);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /https:\/\/lit-and-found\.example\.org\/ answered 500/);
  assert.equal(bad.stderr.match(/^wait 10000$/gm).length, 11);
});

test('a redeploy of an earlier commit is checked too, and DEV never goes back to a commit with no password', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  const step = (name) => workflow.split(/^ {6}- /m).find((s) => s.startsWith(`name: ${name}\n`));
  assert.doesNotMatch(step('Check the live site'), /\bif:/);
  assert.match(step('Take the live check from the newest commit'), /if: inputs\.ref != ''\n +run: git checkout "\$GITHUB_SHA" -- scripts\/smoke\.mjs scripts\/projects\.mjs app\.dev\.env app\.prod\.env\n/);
  assert.ok(workflow.indexOf('Take the live check') > workflow.indexOf('node scripts/deploy.mjs'));
  assert.match(step('Only a commit of this branch is deployed'), /if \[ "\$TARGET" = dev \] && \[ ! -f worker\/gate\.mjs \]; then .+exit 1; fi/);
});

test('the deploy runs this check with the env file and none of the deploy secrets', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  assert.match(workflow, /^ +run: op run --env-file=app\.\$TARGET\.env -- env -u OP_SERVICE_ACCOUNT_TOKEN -u SUPABASE_DB_URL -u SUPABASE_ACCESS_TOKEN -u CLOUDFLARE_API_TOKEN -u CLOUDFLARE_ACCOUNT_ID -u GEOAPIFY_KEY node scripts\/smoke\.mjs \$TARGET$/m);
});
