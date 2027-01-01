import { siteHost } from './projects.mjs';

const TRIES = 12;
const WAIT_MS = 10_000;
const REQUEST_MS = 20_000;

/** What is wrong with the live site right now, as a list of plain lines; empty when all is well. */
export async function problems(target, env, fetch) {
  const site = `https://${siteHost(target, env.EXPO_PUBLIC_ROOT_DOMAIN)}`;
  const found = [];
  const get = (path, headers = {}) => fetch(`${site}${path}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(REQUEST_MS) });
  // DEV asks for its password before any page (worker/gate.mjs); PROD asks for none.
  const key = target === 'dev' ? { Authorization: `Basic ${btoa(`dev:${env.DEV_DOMAIN_PASSWORD}`)}` } : {};
  const home = await get('/', key);
  if (home.status !== 200) found.push(`${site}/ answered ${home.status}`);
  else if (home.headers.get('x-frame-options') !== 'DENY') found.push(`${site}/ came without its security headers`);
  if (target === 'dev') {
    const closed = await get('/');
    if (closed.status !== 401) found.push(`${site}/ answered ${closed.status} with no password, not 401`);
  }
  const search = await get('/api/places/search?text=Edina');
  if (search.status !== 200) found.push(`${site}/api/places/search answered ${search.status}`);
  else if (!Array.isArray((await search.json()).features)) found.push(`${site}/api/places/search did not answer with places`);
  return found;
}

/** Checks the live site until it is right, since a new Worker takes a few seconds to reach every Cloudflare location. */
export async function smoke(target, env, fetch, wait, tries = TRIES) {
  if (target !== 'dev' && target !== 'prod') throw new Error(`target must be dev or prod, not ${target}`);
  const absent = ['EXPO_PUBLIC_ROOT_DOMAIN', ...(target === 'dev' ? ['DEV_DOMAIN_PASSWORD'] : [])].filter((name) => !env[name]);
  if (absent.length) throw new Error(`smoke needs ${absent.join(' and ')}`);
  let found = [];
  for (let n = 1; n <= tries; n += 1) {
    // A dropped connection is one more thing to wait out, not the end of the check.
    found = await problems(target, env, fetch).catch((error) => [`${target} could not be reached: ${error.message}`]);
    if (found.length === 0) return n;
    if (n < tries) await wait(WAIT_MS);
  }
  throw new Error(found.join('; '));
}

if (import.meta.main) {
  const target = process.argv[2];
  const tries = await smoke(target, process.env, fetch, (ms) => new Promise((done) => setTimeout(done, ms)));
  console.log(`smoke: ${target} is live and answers as it should (try ${tries})`);
}
